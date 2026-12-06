-- Requires a paid TAX before each VIP withdrawal, and lets Moxera admins mark TAX as paid.
-- Run in the connected Supabase SQL Editor (or apply as a migration) before deploying.
BEGIN;

CREATE OR REPLACE FUNCTION public.moxera_request_withdrawal(p_amount numeric, p_method text, p_account text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_balance numeric;
  v_id uuid;
  v_fee numeric;
  v_level text;
  v_tax_paid_at timestamptz;
  v_last_withdrawal_at timestamptz;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Tafadhali ingia tena.';
  END IF;
  IF coalesce(trim(p_method), '') = '' OR coalesce(trim(p_account), '') = '' THEN
    RAISE EXCEPTION 'Weka njia na namba ya kupokea pesa.';
  END IF;

  SELECT balance, lower(coalesce(membership_level, 'normal'))
    INTO v_balance, v_level
    FROM public.moxera_users
    WHERE id = v_user
    FOR UPDATE;

  IF v_level <> 'vip' AND p_amount < 50000 THEN
    RAISE EXCEPTION 'Kiwango cha chini cha withdrawal ni TZS 50,000.';
  END IF;

  IF v_level = 'vip' THEN
    SELECT max(paid_at) INTO v_tax_paid_at
      FROM public.moxera_payments
      WHERE user_id = v_user AND plan = 'tax' AND status = 'paid';
    SELECT max(created_at) INTO v_last_withdrawal_at
      FROM public.moxera_withdrawals
      WHERE user_id = v_user;
    -- Each VIP withdrawal needs a TAX payment made after the previous withdrawal.
    IF v_tax_paid_at IS NULL OR (v_last_withdrawal_at IS NOT NULL AND v_tax_paid_at <= v_last_withdrawal_at) THEN
      RAISE EXCEPTION 'Lipa TAX kwanza ili uweze kutoa pesa.';
    END IF;
  END IF;

  IF v_balance IS NULL OR v_balance < p_amount THEN
    RAISE EXCEPTION 'Insufficient Balance.';
  END IF;

  v_fee := round(p_amount * 0.05, 2);
  PERFORM pg_catalog.set_config('moxera.withdrawal', 'on', true);
  UPDATE public.moxera_users SET balance = balance - p_amount, updated_at = now() WHERE id = v_user;
  INSERT INTO public.moxera_withdrawals (user_id, amount, fee, net_amount, method, account)
  VALUES (v_user, p_amount, v_fee, p_amount - v_fee, trim(p_method), trim(p_account))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.moxera_request_withdrawal(numeric, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.moxera_request_withdrawal(numeric, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.moxera_admin_mark_tax_paid(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
BEGIN
  IF auth.uid() IS NULL OR NOT public.moxera_is_admin() THEN
    RAISE EXCEPTION 'Admin pekee ndiye anaruhusiwa kuweka TAX imelipwa.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.moxera_users WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'Account haijapatikana.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.moxera_payments (user_id, amount, currency, provider, plan, reference, external_order_id, status, paid_at, updated_at)
  VALUES (p_user_id, 50000, 'TZS', 'admin', 'tax', 'ADMIN-TAX-' || gen_random_uuid()::text, 'ADMIN-TAX-' || gen_random_uuid()::text, 'paid', v_now, v_now);

  INSERT INTO public.moxera_notifications (user_id, title, message)
  VALUES (p_user_id, 'TAX imelipwa', 'Admin amethibitisha malipo ya TAX. Sasa unaweza kufanya withdrawal.');
END;
$$;

REVOKE ALL ON FUNCTION public.moxera_admin_mark_tax_paid(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moxera_admin_mark_tax_paid(uuid) TO authenticated;

COMMIT;
