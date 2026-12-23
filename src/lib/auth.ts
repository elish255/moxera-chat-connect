import type { Session } from "@supabase/supabase-js";
import { requireSupabase, supabase } from "./supabase";
import type { MoxeraUser } from "./moxera";
import { normalizeTanzaniaPhone } from "./phone";

export async function registerMoxeraUser(data: {
  fullName: string;
  username: string;
  phone: string;
  email: string;
  country: string;
  password: string;
  referralCode?: string;
}) {
  const db = requireSupabase();
  const normalizedPhone = normalizeTanzaniaPhone(data.phone);
  const { data: auth, error } = await db.auth.signUp({
    email: data.email.trim().toLowerCase(),
    password: data.password,
    options: {
      data: {
        full_name: data.fullName,
        username: data.username.trim(),
        phone: normalizedPhone,
        country: data.country,
        ...(data.referralCode?.trim()
          ? { referral_code: data.referralCode.trim() }
          : {}),
      },
    },
  });
  if (error) throw error;
  if (!auth.user) throw new Error("Usajili haujakamilika.");

  // The moxera_users row is created by a SECURITY DEFINER trigger on
  // auth.users. This is intentional: when email confirmation is enabled,
  // signUp() may not return an authenticated session, so a client-side
  // INSERT would be rejected by RLS with "permission denied".
  return auth.user;
}

export async function loginMoxeraUser(identifier: string, password: string) {
  const db = requireSupabase();
  let email = identifier.trim().toLowerCase();
  if (!email.includes("@")) {
    // Username lookup must happen before authentication, so it cannot query
    // moxera_users directly under the table's owner-only RLS policy.
    // The narrowly-scoped RPC performs the lookup server-side.
    const { data, error } = await db
      .rpc("moxera_login_email_by_username", { p_username: email })
      .abortSignal(AbortSignal.timeout(8_000));
    if (error) throw error;
    if (typeof data !== "string" || !data)
      throw new Error("Username au password si sahihi.");
    email = data;
  }
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return getCurrentMoxeraUser();
}

export async function getCurrentMoxeraUser(): Promise<MoxeraUser | null> {
  if (!supabase) return null;
  const { data: session, error: sessionError } =
    await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session.session?.user) return null;
  const { data, error } = await supabase
    .from("moxera_users")
    .select("*")
    .eq("id", session.session.user.id)
    .abortSignal(AbortSignal.timeout(8_000))
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { data: referralCount, error: referralCountError } = await supabase
    .rpc("moxera_get_referral_count")
    .abortSignal(AbortSignal.timeout(4_000));
  return {
    id: data.id,
    fullName: data.full_name,
    username: data.username,
    phone: data.phone,
    email: data.email,
    country: data.country,
    status: data.status,
    paymentStatus: data.payment_status,
    activationBlockedAt: data.activation_blocked_at ?? null,
    membershipLevel: data.membership_level ?? "normal",
    invitedCount: referralCountError
      ? Number(data.invited_count ?? 0)
      : Number(referralCount ?? 0),
    referralCode: data.referral_code,
    balance: Number(data.balance ?? 0),
    registeredAt: data.created_at,
  };
}

export async function signOutMoxera() {
  if (supabase) await supabase.auth.signOut();
}

// Admin accounts need not have a customer profile. Always verify membership
// against RLS; never infer authority from a stored session or user metadata.
export async function getAdminSession(
  session: Session | null,
): Promise<Session | null> {
  if (!session) return null;
  const { data, error } = await requireSupabase()
    .from("moxera_admins")
    .select("user_id")
    .eq("user_id", session.user.id)
    .abortSignal(AbortSignal.timeout(8_000))
    .maybeSingle();
  if (error)
    throw new Error("Imeshindikana kuthibitisha ruhusa za admin. Jaribu tena.");
  return data ? session : null;
}

export function subscribeAuth(callback: (session: Session | null) => void) {
  if (!supabase) return () => {};
  const pending = new Set<ReturnType<typeof setTimeout>>();
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    // Supabase awaits subscribers. Defer work that may call Auth or query the
    // database so sign-in/refresh never waits for that work (or for itself).
    const timer = setTimeout(() => {
      pending.delete(timer);
      callback(session);
    }, 0);
    pending.add(timer);
  });
  return () => {
    data.subscription.unsubscribe();
    pending.forEach(clearTimeout);
    pending.clear();
  };
}
