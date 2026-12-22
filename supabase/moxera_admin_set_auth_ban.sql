-- Keep Moxera profile status and Supabase Auth ban state in one transaction.
-- Run through the connected Supabase migration flow before deploying the app.
BEGIN;
CREATE OR REPLACE FUNCTION public.moxera_admin_set_auth_ban(p_user_id uuid, p_banned boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.moxera_admins WHERE user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Admin pekee ndiye anaruhusiwa kubadilisha ruhusa ya kuingia.' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Account haijachaguliwa.' USING ERRCODE = '22023';
  END IF;
  IF p_user_id = auth.uid() OR EXISTS (
    SELECT 1 FROM public.moxera_admins WHERE user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Account ya admin haiwezi kuzuiwa hapa.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.moxera_users
  SET status = CASE WHEN p_banned THEN 'banned' ELSE 'active' END,
      updated_at = now()
  WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wasifu wa account haujapatikana.' USING ERRCODE = '22023';
  END IF;

  UPDATE auth.users
  SET banned_until = CASE WHEN p_banned THEN now() + interval '100 years' ELSE NULL END,
      updated_at = now()
  WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account ya kuingia haijapatikana.' USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.moxera_admin_set_auth_ban(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moxera_admin_set_auth_ban(uuid, boolean) TO authenticated;
COMMIT;
