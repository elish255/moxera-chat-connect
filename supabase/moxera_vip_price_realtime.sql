do $$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'moxera_payment_prices'
  ) then
    execute 'alter publication supabase_realtime add table public.moxera_payment_prices';
  end if;
end;
$$;
