-- Existing shifts and outstanding sessions were all priced in USD.
alter table public.cistyr_worker_availability
  drop constraint cistyr_worker_availability_zip_code_check,
  add constraint cistyr_worker_availability_zip_code_check check (
    zip_code ~ '^([0-9]{5}|[ABCEGHJ-NPRSTVXY][0-9][ABCEGHJ-NPRSTVWXYZ] [0-9][ABCEGHJ-NPRSTVWXYZ][0-9])$'
  );

alter table public.cistyr_shifts
  add column country_code text not null default 'US' check (country_code in ('US','CA')),
  add column currency text generated always as
    (case when country_code = 'CA' then 'cad' else 'usd' end) stored;

create function public.cistyr_lock_shift_country() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.country_code is distinct from old.country_code then
    raise exception 'Shift country cannot change after posting';
  end if;
  return new;
end;
$$;
revoke execute on function public.cistyr_lock_shift_country() from public, anon, authenticated;
create trigger cistyr_lock_shift_country before update of country_code on public.cistyr_shifts
for each row execute function public.cistyr_lock_shift_country();
