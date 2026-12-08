export type GatewayOutcome =
  | { ok: true; paymentStatus: string; transactionId: string | null }
  | { ok: false; message: string };

export type DalipayCollectionResult = { ok: true; uuid: string } | { ok: false; message: string };

const DALIPAY_COLLECTIONS_URL = 'https://app.dalipay.co.tz/api/v1/collections';
const SPLASHPAY_CHECK_STATUS_URL = 'https://api.splashpay.co.tz/api/v1/payments/check-status';

const DALIPAY_STATUS_MAP: Record<string, string> = {
  processing: 'PENDING',
  success: 'SUCCESS',
  failed: 'FAILED',
};

const DALIPAY_OPERATOR_BY_PREFIX: Record<string, string> = {
  '074': 'VODACOM',
  '075': 'VODACOM',
  '076': 'VODACOM',
  '065': 'TIGO',
  '067': 'TIGO',
  '071': 'TIGO',
  '068': 'AIRTEL',
  '069': 'AIRTEL',
  '078': 'AIRTEL',
  '061': 'HALOTEL',
  '062': 'HALOTEL',
};

function dalipayAuthHeaders(): Record<string, string> | null {
  const publicKey = process.env['DALIPAY_PUBLIC_KEY'];
  const secretKey = process.env['DALIPAY_SECRET_KEY'];
  if (!publicKey || !secretKey) return null;
  return { Accept: 'application/json', 'X-Public-Key': publicKey, 'X-Secret-Key': secretKey };
}

export async function createDalipayCollection({
  phone,
  amount,
  externalId,
}: {
  phone: string;
  amount: number;
  externalId: string;
}): Promise<DalipayCollectionResult> {
  const authHeaders = dalipayAuthHeaders();
  if (!authHeaders) return { ok: false, message: 'Dalipay haijasanidiwa. Wasiliana na support.' };

  const localNumber = `0${phone.slice(3)}`;
  const operator = DALIPAY_OPERATOR_BY_PREFIX[localNumber.slice(0, 3)];
  if (!operator) return { ok: false, message: 'Mtandao wa namba hii haupatikani kwenye Dalipay.' };

  const response = await fetch(DALIPAY_COLLECTIONS_URL, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ account_number: localNumber, amount, provider: operator, external_id: externalId }),
  });
  const payload = await response.json().catch(() => ({}));
  const uuid = payload?.uuid ?? payload?.data?.uuid;
  if (!response.ok || !uuid) {
    console.error('[Dalipay] collection creation failed', { httpStatus: response.status, message: payload?.message });
    return { ok: false, message: payload?.message || 'Imeshindikana kuanzisha malipo kupitia Dalipay.' };
  }
  return { ok: true, uuid: String(uuid) };
}

export async function getDalipayStatus(uuid: string): Promise<GatewayOutcome> {
  const authHeaders = dalipayAuthHeaders();
  if (!authHeaders) return { ok: false, message: 'Dalipay haijasanidiwa. Wasiliana na support.' };

  const response = await fetch(`${DALIPAY_COLLECTIONS_URL}/${encodeURIComponent(uuid)}/status`, {
    method: 'GET',
    headers: authHeaders,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('[Dalipay] status check failed', { httpStatus: response.status, message: payload?.message });
    return { ok: false, message: payload?.message || 'Status ya malipo haikupatikana.' };
  }
  const rawStatus = String(payload?.status ?? payload?.data?.status ?? 'processing').toLowerCase();
  return { ok: true, paymentStatus: DALIPAY_STATUS_MAP[rawStatus] ?? 'PENDING', transactionId: null };
}

export async function getSplashPayStatus(reference: string, apiKey: string, apiSecret: string): Promise<GatewayOutcome> {
  const response = await fetch(SPLASHPAY_CHECK_STATUS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-API-KEY': apiKey,
      'X-API-SECRET': apiSecret,
    },
    body: JSON.stringify({ reference }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.status !== 'success' || !payload?.data) {
    console.error('[SplashPay] status check failed', { httpStatus: response.status, code: payload?.code, message: payload?.message });
    return { ok: false, message: payload?.message || 'Status ya malipo haikupatikana.' };
  }
  return {
    ok: true,
    paymentStatus: String(payload.data.status ?? 'pending').toUpperCase(),
    transactionId: payload.data.provider_reference ? String(payload.data.provider_reference) : null,
  };
}
