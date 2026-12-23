import { requireSupabase, supabase } from "./supabase";
import type { MoxeraUser } from "./moxera";
import { normalizeTanzaniaPhone } from "./phone";

export async function registerMoxeraUser(data: {
  fullName: string; username: string; phone: string; email: string; country: string; password: string; referralCode?: string;
}) {
  const db = requireSupabase();
  const normalizedPhone = normalizeTanzaniaPhone(data.phone);
  const { data: auth, error } = await db.auth.signUp({
    email: data.email.trim().toLowerCase(),
    password: data.password,
    options: { data: { full_name: data.fullName, username: data.username.trim(), phone: normalizedPhone, country: data.country, ...(data.referralCode?.trim() ? { referral_code: data.referralCode.trim() } : {}) } },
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
  let email = identifier.trim();
  if (!email.includes("@")) {
    // Username lookup must happen before authentication, so it cannot query
    // moxera_users directly under the table's owner-only RLS policy.
    // The narrowly-scoped RPC performs the lookup server-side.
    const { data, error } = await db
      .rpc("moxera_login_email_by_username", { p_username: email })
      .abortSignal(AbortSignal.timeout(8_000));
    if (error) throw error;
    if (typeof data !== "string" || !data) throw new Error("Username au password si sahihi.");
    email = data;
  }
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return getCurrentMoxeraUser();
}

export async function getCurrentMoxeraUser(): Promise<MoxeraUser | null> {
  if (!supabase) return null;
  const { data: session } = await supabase.auth.getSession();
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
    id: data.id, fullName: data.full_name, username: data.username, phone: data.phone,
    email: data.email, country: data.country, status: data.status, paymentStatus: data.payment_status,
    activationBlockedAt: data.activation_blocked_at ?? null,
    membershipLevel: data.membership_level ?? "normal",
    invitedCount: referralCountError ? Number(data.invited_count ?? 0) : Number(referralCount ?? 0),
    referralCode: data.referral_code,
    balance: Number(data.balance ?? 0), registeredAt: data.created_at,
  };
}

export async function signOutMoxera() {
  if (supabase) await supabase.auth.signOut();
}

export function subscribeAuth(callback: () => void) {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange(() => callback());
  return () => data.subscription.unsubscribe();
}
