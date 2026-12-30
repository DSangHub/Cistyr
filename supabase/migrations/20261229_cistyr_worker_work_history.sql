-- Existing Cistyr profiles remain unchanged; work history is optional.
create or replace function public.cistyr_valid_work_history(h jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare skill jsonb; d text; seen text[] := array[]::text[];
begin
  if h is null or jsonb_typeof(h) <> 'object' or pg_column_size(h) > 8192 then return false; end if;
  if (h - array['experience','willing_to_learn','languages','start_preference','start_date']) <> '{}'::jsonb then return false; end if;
  if h ? 'experience' and (jsonb_typeof(h->'experience') <> 'string' or length(h->>'experience') > 400) then return false; end if;
  if h ? 'willing_to_learn' and jsonb_typeof(h->'willing_to_learn') <> 'boolean' then return false; end if;
  if h ? 'languages' then
    if jsonb_typeof(h->'languages') <> 'array' then return false; end if;
    if jsonb_array_length(h->'languages') > 5 then return false; end if;
    for skill in select value from jsonb_array_elements(h->'languages') loop
      if jsonb_typeof(skill) <> 'object' then return false; end if;
      if (skill - array['language','level']) <> '{}'::jsonb
         or not (skill ? 'language' and skill ? 'level')
         or jsonb_typeof(skill->'language') <> 'string'
         or length(btrim(skill->>'language')) not between 1 and 60
         or jsonb_typeof(skill->'level') <> 'string'
         or (skill->>'level') not in ('good','fair','learning') then return false; end if;
      if lower(btrim(skill->>'language')) = any(seen) then return false; end if;
      seen := array_append(seen,lower(btrim(skill->>'language')));
    end loop;
  end if;
  if (h ? 'start_preference') <> (h ? 'start_date') then return false; end if;
  if h ? 'start_preference' then
    if jsonb_typeof(h->'start_preference') <> 'string' or (h->>'start_preference') not in ('now','one_week','date')
       or jsonb_typeof(h->'start_date') <> 'string' then return false; end if;
    d := h->>'start_date';
    if d !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
    begin
      if to_char(d::date,'YYYY-MM-DD') <> d then return false; end if;
    exception when datetime_field_overflow or invalid_datetime_format then return false;
    end;
  end if;
  return true;
end;
$$;

alter table public.cistyr_profiles
  add column if not exists work_history jsonb not null default '{}'::jsonb;
alter table public.cistyr_profiles
  add constraint cistyr_profiles_work_history_check
  check (public.cistyr_valid_work_history(work_history) and (role = 'worker' or work_history = '{}'::jsonb));

-- Preserve the existing signup trigger's role/default behavior. Missing or malformed
-- optional metadata must not prevent an account from being created.
create or replace function public.cistyr_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  history jsonb := new.raw_user_meta_data->'cistyr_work_history';
  profile_role public.cistyr_role;
begin
  if (new.raw_user_meta_data ? 'cistyr_role') then
    profile_role := coalesce((new.raw_user_meta_data->>'cistyr_role')::public.cistyr_role, 'worker');
    if profile_role <> 'worker' or not public.cistyr_valid_work_history(history) then history := '{}'::jsonb; end if;
    insert into public.cistyr_profiles (id, role, display_name, business_name, work_history)
    values (
      new.id, profile_role,
      new.raw_user_meta_data->>'display_name',
      new.raw_user_meta_data->>'business_name',
      history
    )
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;
