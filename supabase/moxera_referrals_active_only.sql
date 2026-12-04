begin;

-- A referral counts only once the invited user is active (activation paid or approved).
create or replace function public.moxera_sync_invited_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_referrer_id uuid;
begin
  if tg_op = 'UPDATE'
     and new.referred_by is not distinct from old.referred_by
     and new.status is not distinct from old.status then
    return new;
  end if;

  for v_referrer_id in
    select distinct r.referrer_id
    from (
      values
        (case when tg_op <> 'INSERT' then old.referred_by end),
        (case when tg_op <> 'DELETE' then new.referred_by end)
    ) as r(referrer_id)
    where r.referrer_id is not null
  loop
    update public.moxera_users
    set invited_count = (
      select count(*)::integer
      from public.moxera_users
      where referred_by = v_referrer_id
        and status = 'active'
    )
    where id = v_referrer_id;
  end loop;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists moxera_sync_invited_count on public.moxera_users;
create trigger moxera_sync_invited_count
after insert or delete or update of status, referred_by on public.moxera_users
for each row execute function public.moxera_sync_invited_count();

update public.moxera_users as referrer
set invited_count = (
  select count(*)::integer
  from public.moxera_users as referred
  where referred.referred_by = referrer.id
    and referred.status = 'active'
)
where referrer.invited_count is distinct from (
  select count(*)::integer
  from public.moxera_users as referred
  where referred.referred_by = referrer.id
    and referred.status = 'active'
);

create or replace function public.moxera_get_referral_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.moxera_users
  where referred_by = auth.uid()
    and status = 'active';
$$;

revoke all on function public.moxera_get_referral_count() from public;
grant execute on function public.moxera_get_referral_count() to authenticated;

-- Chat payouts are only credited to active accounts, even when the RPC is called directly.
create or replace function public.moxera_complete_chat(p_foreigner_id text,p_amount numeric,p_chat_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_inserted integer;
  v_expected_amount numeric;
begin
  if v_user is null then raise exception 'Tafadhali ingia tena.'; end if;
  if not exists (
    select 1 from public.moxera_users where id = v_user and status = 'active'
  ) then
    raise exception 'Akaunti yako bado haijaamilishwa.' using errcode = '42501';
  end if;
  if length(coalesce(p_chat_key,'')) < 8 then raise exception 'Taarifa za chat si sahihi.'; end if;

  v_expected_amount := case p_foreigner_id
    when 'william' then 49500
    when 'jonathan' then 48000
    when 'amelia' then 41500
    when 'oliver' then 52000
    when 'chloe' then 44000
    when 'luca' then 46500
    when 'nora' then 39500
    when 'ethan' then 54500
    when 'mia' then 43000
    when 'harry' then 51000
    when 'elise' then 45500
    when 'noah' then 47500
    when 'liam' then 50500
    when 'clara' then 44500
    when 'erik' then 53000
    when 'grace' then 48500
    when 'sebastian' then 52500
    when 'isabella' then 42000
    when 'lucas' then 46000
    when 'charlotte' then 45000
    when 'emma' then 38000
    when 'james' then 39500
    when 'sophie' then 41000
    when 'hans' then 42500
    when 'lucy' then 44000
    when 'marco' then 45500
    when 'anna' then 47000
    when 'david' then 48500
    else null
  end;
  if v_expected_amount is null or p_amount is distinct from v_expected_amount then
    raise exception 'Kiasi cha malipo ya chat si sahihi.' using errcode = '22023';
  end if;

  insert into public.moxera_earnings(user_id,foreigner_id,amount,chat_key)
  values(v_user,p_foreigner_id,v_expected_amount,p_chat_key)
  on conflict(user_id,chat_key) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then
    perform pg_catalog.set_config('moxera.chat_payout', 'on', true);
    update public.moxera_users
    set balance = coalesce(balance, 0) + v_expected_amount, updated_at = now()
    where id = v_user;
    if not found then raise exception 'Akaunti haikupatikana.'; end if;
    return true;
  end if;
  return false;
end;
$$;

revoke all on function public.moxera_complete_chat(text,numeric,text) from public, anon;
grant execute on function public.moxera_complete_chat(text,numeric,text) to authenticated;

commit;
