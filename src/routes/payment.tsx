import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, Loader2, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { getCurrentMoxeraUser } from '@/lib/auth';
import { normalizeTanzaniaPhone } from '@/lib/phone';
import { usePlanPrice } from '@/lib/moxera-prices';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const PREMIUM_FEE = 32000;
const TAX_FEE = 50000;

export const Route = createFileRoute('/payment')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = await request.json().catch(() => ({}));
          const action = String(body?.action ?? 'create');
          const plan = ['activation','premium','vip','tax'].includes(String(body?.plan ?? 'activation')) ? String(body?.plan ?? 'activation') : 'activation';
          const authHeader = request.headers.get('authorization') ?? '';
          const token = authHeader.replace(/^Bearer\s+/i, '').trim();
          const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? process.env['VITE_SUPABASE_URL'] ?? process.env['SUPABASE_URL'];
          const anonKey = process.env['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'] ?? process.env['VITE_SUPABASE_PUBLISHABLE_KEY'] ?? process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] ?? process.env['VITE_SUPABASE_ANON_KEY'] ?? process.env['SUPABASE_ANON_KEY'];
          const splashPayApiKey = process.env['SPLASHPAY_API_KEY'];
          const splashPayApiSecret = process.env['SPLASHPAY_API_SECRET'];
          const serviceKey = process.env['SUPABASE_SERVICE_ROLE_KEY'];
          if (!supabaseUrl || !anonKey || !splashPayApiKey || !splashPayApiSecret || !serviceKey) return Response.json({ error: 'Payment service is not configured. Set SPLASHPAY_API_KEY, SPLASHPAY_API_SECRET and Supabase server variables in Vercel.' }, { status: 500 });
          if (!token) return Response.json({ error: 'Unauthenticated.' }, { status: 401 });

          const { createClient } = await import('@supabase/supabase-js');
          const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
          const { data: authData, error: authError } = await authClient.auth.getUser(token);
          if (authError || !authData.user) return Response.json({ error: 'Unauthenticated.' }, { status: 401 });
          const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
          const gateways = await import('@/lib/payment-gateways.server');

          if (action === 'create') {
            const { data: user, error: userError } = await db.from('moxera_users').select('id,full_name,email,phone,status,payment_status,membership_level,activation_blocked_at').eq('id', authData.user.id).maybeSingle();
            if (userError || !user) return Response.json({ error: 'User profile not found.' }, { status: 404 });
            if (plan === 'activation' && user.activation_blocked_at) return Response.json({ error: 'Account yako imezuiwa. Mtafute mtoa huduma kwa msaada.', code: 'ACTIVATION_BLOCKED' }, { status: 403 });
            if (user.status === 'banned') return Response.json({ error: 'Akaunti yako imezuiwa.' }, { status: 403 });
            if (plan === 'activation' && user.payment_status === 'paid') return Response.json({ error: 'Malipo ya activation tayari yamekamilika.' }, { status: 409 });
            if (plan === 'premium' && user.membership_level === 'premium') return Response.json({ error: 'Account yako tayari ni Premium.' }, { status: 409 });
            if (plan === 'vip' && user.membership_level === 'vip') return Response.json({ error: 'Account yako tayari ni VIP.' }, { status: 409 });
            if (plan === 'tax' && user.membership_level !== 'vip') return Response.json({ error: 'TAX inahitajika kwa akaunti ya VIP pekee.' }, { status: 403 });

            const requestedPhone = String(body?.phone ?? '').trim();
            if (!requestedPhone) return Response.json({ error: 'Weka namba ya simu utakayotumia kulipia.' }, { status: 400 });
            let phone: string;
            try {
              phone = normalizeTanzaniaPhone(requestedPhone);
            } catch {
              return Response.json({ error: 'Weka namba sahihi ya Tanzania, kwa mfano 0787483953.' }, { status: 400 });
            }
            let amount: number;
            if (plan === 'premium') {
              amount = PREMIUM_FEE;
            } else if (plan === 'tax') {
              amount = TAX_FEE;
            } else {
              const { data: priceRow, error: priceError } = await db
                .from('moxera_payment_prices')
                .select('amount')
                .eq('plan', plan)
                .maybeSingle();
              amount = Number(priceRow?.amount);
              if (priceError || !Number.isSafeInteger(amount) || amount < 1000 || amount > 100_000_000) {
                console.error('[Payment] Moxera price unavailable', { plan, message: priceError?.message });
                return Response.json({ error: 'Bei ya malipo haijapatikana. Wasiliana na support.' }, { status: 500 });
              }
            }
            if (!Number.isSafeInteger(amount) || amount <= 0) return Response.json({ error: 'Kiasi cha malipo hakijasanidiwa vizuri.' }, { status: 500 });
            if (plan === 'activation') {
              const { data: attemptRows, error: attemptError } = await db.rpc('moxera_reserve_activation_push', { p_user_id: user.id });
              if (attemptError) {
                console.error('[Payment] activation attempt reservation failed', attemptError.message);
                return Response.json({ error: 'Imeshindikana kuthibitisha ombi la malipo. Jaribu tena baadaye.' }, { status: 500 });
              }
              const attempt = Array.isArray(attemptRows) ? attemptRows[0] : attemptRows;
              if (attempt?.is_blocked) return Response.json({ error: 'Account yako imezuiwa. Mtafute mtoa huduma kwa msaada.', code: 'ACTIVATION_BLOCKED' }, { status: 403 });
              if (Number(attempt?.attempt_count) >= 3) return Response.json({ error: 'Umepush zaidi ya Mara Mbili bila Kulipia, Account Yako itasimamishwa Ikiwa utagusa Lipa sasa na Hutakamilisha Malipo', code: 'ACTIVATION_WARNING' }, { status: 429 });
            }
            const { data: providerRow } = await db.from('moxera_payment_settings').select('provider').eq('key', 'active').maybeSingle();
            // Merchant references must begin with INV- and remain unique.
            const reference = `INV-${Date.now()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
            if (providerRow?.provider === 'dalipay') {
              const collection = await gateways.createDalipayCollection({ phone, amount, externalId: reference });
              if (!collection.ok) return Response.json({ error: collection.message }, { status: 502 });
              const { error: dalipayInsertError } = await db.from('moxera_payments').insert({ user_id: user.id, amount, currency: 'TZS', provider: 'dalipay', plan, reference, external_order_id: collection.uuid, status: 'pending' });
              if (dalipayInsertError) return Response.json({ error: 'Malipo yameanzishwa lakini kumbukumbu haikuhifadhiwa.' }, { status: 500 });
              if (plan === 'activation') await db.from('moxera_users').update({ payment_status: 'pending', phone, updated_at: new Date().toISOString() }).eq('id', user.id);
              return Response.json({ ok: true, orderId: collection.uuid, reference, amount, paymentStatus: 'PENDING' });
            }
            const idempotencyKey = `moxera-${reference}`;
            const upstream = await fetch('https://api.splashpay.co.tz/api/v1/payments/mobile-money', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'X-API-KEY': splashPayApiKey,
                'X-API-SECRET': splashPayApiSecret,
                'Idempotency-Key': idempotencyKey,
              },
              body: JSON.stringify({
                amount,
                currency: 'TZS',
                reference,
                phone,
                customer_name: user.full_name || user.email,
                customer_email: user.email,
                metadata: { user_id: user.id, plan, application: 'moxera' },
              }),
            });
            const payload = await upstream.json().catch(() => ({}));
            if (!upstream.ok || payload?.status !== 'success' || !payload?.data?.reference) {
              console.error('[SplashPay] payment initiation failed', { httpStatus: upstream.status, code: payload?.code, message: payload?.message });
              return Response.json({ error: payload?.message || 'Imeshindikana kuanzisha malipo kupitia SplashPay.' }, { status: 502 });
            }

            // Use the merchant reference as the local order ID; SplashPay checks status by reference.
            const orderId = String(payload.data.reference);
            const { error: insertError } = await db.from('moxera_payments').insert({ user_id: user.id, amount, currency: 'TZS', provider: 'splashpay', plan, reference, external_order_id: orderId, status: 'pending', transaction_id: payload?.data?.provider_reference ? String(payload.data.provider_reference) : null });
            if (insertError) return Response.json({ error: 'Malipo yameanzishwa lakini kumbukumbu haikuhifadhiwa.' }, { status: 500 });
            if (plan === 'activation') await db.from('moxera_users').update({ payment_status: 'pending', phone, updated_at: new Date().toISOString() }).eq('id', user.id);
            return Response.json({ ok: true, orderId, reference, amount, paymentStatus: String(payload?.data?.status ?? 'pending').toUpperCase() });
          }

          if (action === 'status') {
            const orderId = String(body?.orderId ?? '').trim();
            if (!orderId) return Response.json({ error: 'Order ID missing.' }, { status: 400 });
            const { data: payment } = await db.from('moxera_payments').select('*').eq('external_order_id', orderId).eq('user_id', authData.user.id).maybeSingle();
            if (!payment) return Response.json({ error: 'Payment not found.' }, { status: 404 });

            const outcome = payment.provider === 'dalipay'
              ? await gateways.getDalipayStatus(orderId)
              : await gateways.getSplashPayStatus(orderId, splashPayApiKey, splashPayApiSecret);
            if (!outcome.ok) return Response.json({ error: outcome.message }, { status: 502 });
            const { paymentStatus, transactionId } = outcome;
            const now = new Date().toISOString();
            if (paymentStatus === 'SUCCESS') {
              // Idempotent activation: only run account changes once per payment.
              if (payment.status !== 'paid') {
                const { error: paymentUpdateError } = await db.from('moxera_payments').update({ status: 'paid', paid_at: now, transaction_id: transactionId, updated_at: now }).eq('id', payment.id).neq('status', 'paid');
                if (paymentUpdateError) return Response.json({ error: 'Malipo yamethibitishwa lakini kumbukumbu haikuweza kusasishwa.' }, { status: 500 });
                const paidPlan = ['activation','premium','vip','tax'].includes(String(payment.plan)) ? String(payment.plan) : 'activation';
                if (paidPlan !== 'tax') {
                  const userUpdate = paidPlan === 'activation'
                    ? { payment_status: 'paid', status: 'active', paid_at: now, updated_at: now }
                    : { membership_level: paidPlan, status: 'active', paid_at: now, updated_at: now };
                  const { error: userUpdateError } = await db.from('moxera_users').update(userUpdate).eq('id', authData.user.id);
                  if (userUpdateError) return Response.json({ error: 'Malipo yamethibitishwa lakini akaunti haikuweza kusasishwa. Wasiliana na support.' }, { status: 500 });
                }
                await db.from('moxera_notifications').insert({
                  user_id: authData.user.id,
                  title: paidPlan === 'tax' ? 'TAX imelipwa' : paidPlan === 'premium' ? 'Premium imewashwa' : paidPlan === 'vip' ? 'VIP imewashwa' : 'Account imewashwa',
                  message: paidPlan === 'tax' ? 'Malipo ya TAX yamekamilika. Rudi kwenye dashboard ufanye withdrawal yako.' : paidPlan === 'premium' ? 'Malipo yamekamilika. Account yako sasa ni Premium.' : paidPlan === 'vip' ? 'Malipo yamekamilika. Account yako sasa ni VIP.' : 'Malipo ya activation yamekamilika.',
                });
              }
            } else if (['FAILED', 'CANCELLED', 'EXPIRED'].includes(paymentStatus)) {
              if (payment.status !== 'paid') {
                await db.from('moxera_payments').update({ status: 'rejected', transaction_id: transactionId, updated_at: now }).eq('id', payment.id);
                if (payment.plan === 'activation') await db.from('moxera_users').update({ payment_status: 'rejected', updated_at: now }).eq('id', authData.user.id);
              }
            }
            return Response.json({ ok: true, paymentStatus, transactionId, reference: orderId });
          }
          return Response.json({ error: 'Unknown action.' }, { status: 400 });
        } catch (error) {
          console.error(error);
          return Response.json({ error: 'Imeshindikana kushughulikia malipo.' }, { status: 500 });
        }
      },
    },
  },
  component: Payment,
});

async function paymentRequest(body: Record<string, unknown>) {
  const client = supabase;
  if (!client) throw new Error('Supabase haijawekwa.');

  const getAccessToken = async (refresh = false) => {
    const { data, error } = refresh
      ? await client.auth.refreshSession()
      : await client.auth.getSession();
    if (error) throw error;
    const token = data.session?.access_token;
    if (!token) throw new Error('Session imeisha. Ingia tena kisha ujaribu kulipa.');
    return token;
  };
  const send = (token: string) => fetch('/payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

  let response = await send(await getAccessToken());
  let data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    response = await send(await getAccessToken(true));
    data = await response.json().catch(() => ({}));
  }
  if (!response.ok) {
    const error = new Error(data?.error || 'Imeshindikana.') as Error & { code?: string };
    error.code = data?.code;
    throw error;
  }
  return data;
}

function Payment() {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [status, setStatus] = useState('PENDING');
  const [paid, setPaid] = useState(false);
  const [failed, setFailed] = useState(false);
  const [dialogType, setDialogType] = useState<'warning' | 'blocked' | null>(null);
  const [phone, setPhone] = useState('');
  const [plan, setPlan] = useState<'activation'|'premium'|'vip'|'tax'>('activation');
  const usesFixedFee = plan === 'premium' || plan === 'tax';
  const { price: planPrice, loading: priceLoading, ready: priceReady } = usePlanPrice(plan === 'vip' ? 'vip' : 'activation');
  const priceUnavailable = !usesFixedFee && (priceLoading || !priceReady);
  const FEE = plan === 'tax' ? TAX_FEE : plan === 'premium' ? PREMIUM_FEE : planPrice ?? 0;

  useEffect(() => {
    getCurrentMoxeraUser().then((u) => {
      if (!u) { nav({ to: '/register' }); return; }
      setPhone('');
      if (u.activationBlockedAt) setDialogType('blocked');
      const requestedPlan = new URLSearchParams(window.location.search).get('plan');
      const currentPlan = requestedPlan === 'premium' || requestedPlan === 'vip' || requestedPlan === 'tax' ? requestedPlan : 'activation';
      setPlan(currentPlan);
      if (currentPlan === 'activation' && u.paymentStatus === 'paid') {
        setPaid(true);
        if (u.status === 'active') nav({ to: '/dashboard' });
        return;
      }
      if (currentPlan === 'premium' && u.membershipLevel === 'premium') { setPaid(true); nav({ to: '/dashboard' }); return; }
      if (currentPlan === 'vip' && u.membershipLevel === 'vip') { setPaid(true); nav({ to: '/dashboard' }); return; }
    }).catch(() => undefined);
  }, [nav]);

  useEffect(() => {
    const resetOnBackForwardRestore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setOrderId(null);
      setStatus('PENDING');
      setPaid(false);
      setFailed(false);
      setPhone('');
    };
    window.addEventListener('pageshow', resetOnBackForwardRestore);
    return () => window.removeEventListener('pageshow', resetOnBackForwardRestore);
  }, []);

  useEffect(() => {
    if (!orderId || paid || failed) return;
    let cancelled = false;
    let attempts = 0;
    const poll = async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const result = await paymentRequest({ action: 'status', orderId });
        if (cancelled) return;
        setStatus(result.paymentStatus);
        if (String(result.paymentStatus).toUpperCase() === 'SUCCESS') { setPaid(true); toast.success('Malipo yamefanikiwa! Akaunti yako imewezeshwa.'); nav({ to: '/dashboard' }); return; }
        if (['FAILED', 'CANCELLED', 'EXPIRED', 'USERCANCELLED', 'REJECTED'].includes(String(result.paymentStatus).toUpperCase())) { setFailed(true); return; }
      } catch (error) {
        if (attempts >= 40) { toast.error(error instanceof Error ? error.message : 'Imeshindikana kuangalia malipo.'); }
      }
      if (!cancelled && attempts < 40) window.setTimeout(poll, 3000);
    };
    void poll();
    return () => { cancelled = true; };
  }, [orderId, paid, failed, nav]);

  async function start() {
    if (priceUnavailable) {
      toast.error('Subiri bei ya sasa ipakiwe kwanza.');
      return;
    }
    setBusy(true);
    try {
      const normalizedPhone = normalizeTanzaniaPhone(phone);
      setPhone(normalizedPhone);
      const result = await paymentRequest({ action: 'create', phone: normalizedPhone, plan });
      setOrderId(result.orderId);
      setStatus(result.paymentStatus || 'PENDING');
      toast.success('Ombi la malipo limetumwa kwenye simu yako.');
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      if (code === 'ACTIVATION_WARNING') setDialogType('warning');
      else if (code === 'ACTIVATION_BLOCKED') setDialogType('blocked');
      else toast.error(error instanceof Error ? error.message : 'Imeshindikana kuanzisha malipo.');
    } finally { setBusy(false); }
  }

  return <main className="flex min-h-screen items-center justify-center bg-background px-4 py-8">
    <div className="w-full max-w-md rounded-3xl bg-card p-6 text-center shadow-xl">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-primary/10"><CreditCard className="h-8 w-8 text-primary" /></div>
      <h1 className="mt-4 text-2xl font-extrabold text-accent">{plan === 'tax' ? 'Lipa TAX' : plan === 'premium' ? 'Upgrade Premium' : plan === 'vip' ? 'Upgrade VIP' : 'Activate Account'}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{plan === 'tax' ? 'Lipa TAX ili uweze kutoa pesa kama VIP.' : plan === 'premium' ? 'Lipa ada ya Premium.' : plan === 'vip' ? 'Lipa ada ya VIP.' : 'Lipa ada ya kuanzisha account yako.'}</p>
      <div className="my-6 rounded-2xl bg-secondary p-5">
        <p className="text-xs text-muted-foreground">{plan === 'tax' ? 'TAX Amount' : plan === 'vip' ? 'VIP Amount' : plan === 'premium' ? 'Premium Amount' : 'Activation Fee'}</p>
        <p className="mt-1 text-3xl font-extrabold">{!usesFixedFee && priceLoading ? 'Inapakia…' : !usesFixedFee && !priceReady ? 'Haipatikani' : `${FEE.toLocaleString()} TZS`}</p>
        {!usesFixedFee && !priceLoading && !priceReady && <p role="status" className="mt-2 text-sm text-destructive">Bei ya sasa haijapatikana. Jaribu kupakia ukurasa upya.</p>}
      </div>
      {!orderId && !paid && !failed && <>
        <div className="text-left">
          <p className="mb-3 text-sm font-bold leading-relaxed text-destructive">HAKIKISHA NAMBA ULIYOWEKA INA SALIO KABLA YA KUGUSA LIPA SASA</p>
          <label htmlFor="payment-phone" className="mb-2 block text-sm font-semibold">Namba ya simu ya kulipia</label>
          <Input
            id="payment-phone"
            type="tel"
            inputMode="numeric"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0787483953"
            className="h-12 text-base"
            disabled={busy}
          />
        </div>
        <Button disabled={busy || !phone.trim() || priceUnavailable} onClick={start} className="mt-4 h-12 w-full font-bold">{busy ? 'Inaandaa malipo…' : priceLoading && !usesFixedFee ? 'Inapakia bei…' : 'LIPA SASA'}</Button>
      </>}
      {orderId && !paid && !failed && <div className="rounded-2xl bg-secondary p-5"><Loader2 className="mx-auto h-7 w-7 animate-spin text-primary"/><p className="mt-2 font-bold">Subiri uthibitisho wa malipo…</p><p className="mt-1 text-xs text-muted-foreground">Status: {status}. Mfumo unaangalia malipo moja kwa moja.</p></div>}
      {paid && <div className="rounded-2xl bg-secondary p-5"><CheckCircle2 className="mx-auto h-8 w-8 text-primary"/><p className="mt-2 font-bold">Malipo yamefanikiwa</p><p className="mt-1 text-sm text-muted-foreground">Malipo yamethibitishwa na akaunti yako imewezeshwa. Unaweza kuendelea kuchat na kupata malipo.</p><Button onClick={() => nav({ to: '/dashboard' })} variant="outline" className="mt-4">Nenda Dashboard</Button></div>}
      {failed && <div className="rounded-2xl bg-secondary p-5"><p className="font-bold">Malipo hayajakamilika</p><p className="mt-1 text-sm text-muted-foreground">Unaweza kujaribu tena.</p><Button onClick={() => { setOrderId(null); setFailed(false); }} className="mt-4">Jaribu tena</Button></div>}
      <div className="mt-5 flex items-center justify-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4" /> Malipo salama</div>
    </div>
    <Dialog open={dialogType !== null} onOpenChange={(open) => { if (!open && dialogType !== 'blocked') setDialogType(null); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-center text-destructive">ONYO</DialogTitle>
          <DialogDescription className="text-center leading-relaxed text-foreground">
            {dialogType === 'warning'
              ? 'Umepush zaidi ya Mara Mbili bila Kulipia, Account Yako itasimamishwa Ikiwa utagusa Lipa sasa na Hutakamilisha Malipo'
              : 'Account yako imeiezuiwa, Mtafute mtoa huduma kwa Msaada'}
          </DialogDescription>
        </DialogHeader>
        {dialogType === 'blocked' && <Button asChild className="w-full"><a href="sms:0743871339?body=Akaunti%20yangu%20imezuiwa%2C%20naomba%20msaada.">Customer Service</a></Button>}
      </DialogContent>
    </Dialog>
  </main>;
}
