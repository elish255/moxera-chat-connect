begin;

create table if not exists public.moxera_payment_prices (
  plan text primary key check (plan = 'vip'),
  amount integer not null check (amount between 1000 and 100000000),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.moxera_payment_prices enable row level security;
revoke all on public.moxera_payment_prices from anon, authenticated;
grant select on public.moxera_payment_prices to anon, authenticated;
grant insert, update on public.moxera_payment_prices to authenticated;
grant all on public.moxera_payment_prices to service_role;

drop policy if exists "Moxera prices are readable" on public.moxera_payment_prices;
create policy "Moxera prices are readable"
  on public.moxera_payment_prices
  for select to anon, authenticated
  using (true);

drop policy if exists "Moxera admins can insert prices" on public.moxera_payment_prices;
create policy "Moxera admins can insert prices"
  on public.moxera_payment_prices
  for insert to authenticated
  with check (public.moxera_is_admin());

drop policy if exists "Moxera admins can update prices" on public.moxera_payment_prices;
create policy "Moxera admins can update prices"
  on public.moxera_payment_prices
  for update to authenticated
  using (public.moxera_is_admin())
  with check (public.moxera_is_admin());

insert into public.moxera_payment_prices (plan, amount)
values ('vip', 35500)
on conflict (plan) do nothing;

commit;
