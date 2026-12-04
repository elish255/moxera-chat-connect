begin;

do $$
declare
  constraint_row record;
begin
  for constraint_row in
    select conname
    from pg_constraint
    where conrelid = 'public.moxera_payment_prices'::regclass
      and contype = 'c'
  loop
    execute format('alter table public.moxera_payment_prices drop constraint %I', constraint_row.conname);
  end loop;
end $$;

alter table public.moxera_payment_prices
  add constraint moxera_payment_prices_plan_check check (plan in ('activation', 'vip'));

alter table public.moxera_payment_prices
  add constraint moxera_payment_prices_amount_check check (amount between 1000 and 100000000);

insert into public.moxera_payment_prices (plan, amount)
values ('activation', 15000)
on conflict (plan) do nothing;

commit;
