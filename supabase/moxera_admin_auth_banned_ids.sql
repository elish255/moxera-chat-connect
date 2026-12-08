-- Run in the connected Supabase SQL Editor before deploying this change.
-- Lets only Moxera admins list the Supabase Auth accounts that are currently
-- banned, so the admin panel can show Auth-level bans (not just profile status).
BEGIN;
CREATE OR REPLACE FUNCTION public.moxera_admin_auth_banned_ids()
RETURNS SETOF uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.moxera_admins WHERE user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Admin pekee ndiye anaruhusiwa kuona akaunti zilizozuiwa.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT au.id FROM auth.users AS au
    WHERE au.banned_until IS NOT NULL AND au.banned_until > now();
END;
$$;
REVOKE ALL ON FUNCTION public.moxera_admin_auth_banned_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moxera_admin_auth_banned_ids() TO authenticated;
COMMIT;
