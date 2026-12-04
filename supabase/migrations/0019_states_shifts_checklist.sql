-- States, "all my shifts today", and the container checklist (Joel, Dec 2026).
-- Run AFTER 0018.
--
-- 1. States: the web app filters every page by NSW / VIC / QLD.
--    * customers.state is derived from the address the customer form already
--      saves (address.state), so there's one place to edit it.
--    * profiles.state is a staff member's home state (set on the Staff page).
-- 2. get_my_shifts_today: every shift the person is rostered on today, so
--    the mobile Work tab opens the right screen instead of asking.
-- 3. Container checklist before a container job can be finalised:
--    photo of the empty container, photo of the container number (read by
--    AI and compared with the typed number), "swept and empty" and damage.
--    Photos go to the private "container-photos" Storage bucket through the
--    web app's /api/mobile/container-photo route (the phone has no Supabase
--    Auth session, so it can't upload to Storage itself).

-- =========================================================================
-- 1. States
-- =========================================================================

alter table customers
  add column if not exists state text
  generated always as (nullif(upper(trim(address->>'state')), '')) stored;

alter table profiles add column if not exists state text;
alter table profiles drop constraint if exists profiles_state_check;
alter table profiles add constraint profiles_state_check
  check (state is null or state in ('NSW', 'VIC', 'QLD'));

create index if not exists customers_state_idx on customers (state);
create index if not exists profiles_state_idx on profiles (state);

-- =========================================================================
-- 2. All of today's shifts for the signed-in staff member
-- =========================================================================

create or replace function get_my_shifts_today(p_token uuid)
returns table (
  shift_id uuid, shift_type text, customer_name text, role text,
  start_time time, status text, is_overtime boolean,
  signed_on boolean, finished boolean
)
language plpgsql security definer as $$
declare v_staff_id uuid;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  return query
    select s.id, s.shift_type, c.name, sa.role, s.start_time, s.status, s.is_overtime,
      (last_so.sign_on_time is not null and last_so.sign_off_time is null),
      (last_so.sign_off_time is not null)
    from shifts s
    join shift_assignments sa on sa.shift_id = s.id
    join customers c on c.id = s.customer_id
    left join lateral (
      select so.sign_on_time, so.sign_off_time from sign_ons so
      where so.shift_id = s.id and so.staff_id = v_staff_id
      order by so.sign_on_time desc
      limit 1
    ) last_so on true
    where sa.staff_id = v_staff_id
      and s.date = (now() at time zone 'Australia/Sydney')::date
    order by (last_so.sign_on_time is not null and last_so.sign_off_time is null) desc,
      s.start_time, c.name;
end;
$$;

revoke all on function get_my_shifts_today(uuid) from public;
grant execute on function get_my_shifts_today(uuid) to anon, authenticated;

-- =========================================================================
-- 3. Container checklist
-- =========================================================================

create table if not exists container_checklists (
  job_id uuid primary key references jobs (id) on delete cascade,
  empty_photo_path text,             -- Storage path in container-photos
  number_photo_path text,
  detected_number text,              -- what the AI read off the photo (null = unreadable)
  number_matches boolean,            -- detected_number = the job's container number
  number_confirmed_by uuid references profiles (id) on delete set null,
  number_confirm_note text,          -- set when someone confirms a mismatch by hand
  swept boolean not null default false,
  damage boolean,                    -- null = not answered yet
  damage_notes text,
  updated_by uuid references profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table container_checklists enable row level security;
revoke all on table container_checklists from anon;
drop policy if exists container_checklists_read on container_checklists;
create policy container_checklists_read on container_checklists for select
  to authenticated using (is_admin_or_ops());

-- Private bucket for the photos. The web dashboard reads them with signed
-- URLs (admin/operations only); uploads only happen server-side.
insert into storage.buckets (id, name, public)
values ('container-photos', 'container-photos', false)
on conflict (id) do nothing;

drop policy if exists container_photos_read on storage.objects;
create policy container_photos_read on storage.objects for select
  to authenticated using (bucket_id = 'container-photos' and is_admin_or_ops());

-- Upper-case letters and digits only, so "msku 123456-7" = "MSKU1234567".
create or replace function normalise_container_number(p text) returns text
language sql immutable as $$
  select nullif(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g'), '');
$$;

-- Internal: the staff member behind a token, if they're rostered on the
-- container job's shift. Raises otherwise.
create or replace function container_job_staff(p_token uuid, p_job_id uuid) returns uuid
language plpgsql stable security definer as $$
declare v_staff_id uuid; v_job jobs%rowtype;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  select * into v_job from jobs where id = p_job_id;
  if v_job.id is null or v_job.job_type <> 'container' then
    raise exception 'Container job not found';
  end if;
  if not exists (select 1 from shift_assignments where shift_id = v_job.shift_id and staff_id = v_staff_id) then
    raise exception 'You are not rostered on this shift';
  end if;
  if v_job.status = 'finalised' then
    raise exception 'This container has already been finalised';
  end if;
  return v_staff_id;
end;
$$;

revoke all on function container_job_staff(uuid, uuid) from public, anon, authenticated;
grant execute on function container_job_staff(uuid, uuid) to service_role;

-- Server-side only (web app API route, service role): record a photo once
-- it's in Storage. For the number photo, also saves the typed number on the
-- job and the AI reading, and works out whether they match.
create or replace function record_container_photo(
  p_token uuid, p_job_id uuid, p_kind text, p_path text,
  p_typed_number text default null, p_detected_number text default null
) returns table (detected_number text, typed_number text, number_matches boolean)
language plpgsql security definer as $$
declare v_staff_id uuid; v_typed text; v_detected text; v_match boolean;
begin
  v_staff_id := container_job_staff(p_token, p_job_id);
  insert into container_checklists (job_id, updated_by) values (p_job_id, v_staff_id)
  on conflict (job_id) do nothing;

  if p_kind = 'empty' then
    update container_checklists set empty_photo_path = p_path, updated_by = v_staff_id, updated_at = now()
    where job_id = p_job_id;
  elsif p_kind = 'number' then
    v_typed := normalise_container_number(p_typed_number);
    if v_typed is null then raise exception 'Enter the container number first'; end if;
    v_detected := normalise_container_number(p_detected_number);
    v_match := v_detected is not null and v_detected = v_typed;
    update jobs set container_number = v_typed where id = p_job_id;
    update container_checklists set
      number_photo_path = p_path, detected_number = v_detected, number_matches = v_match,
      number_confirmed_by = null, number_confirm_note = null,
      updated_by = v_staff_id, updated_at = now()
    where job_id = p_job_id;
  else
    raise exception 'Unknown photo type %', p_kind;
  end if;

  return query
    select cc.detected_number, j.container_number, cc.number_matches
    from container_checklists cc join jobs j on j.id = cc.job_id
    where cc.job_id = p_job_id;
end;
$$;

revoke all on function record_container_photo(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function record_container_photo(uuid, uuid, text, text, text, text) to service_role;

-- Mobile: the checklist so far.
create or replace function get_container_checklist(p_token uuid, p_job_id uuid)
returns table (
  container_number text, has_empty_photo boolean, has_number_photo boolean,
  detected_number text, number_matches boolean, number_confirmed boolean,
  swept boolean, damage boolean, damage_notes text
)
language plpgsql security definer as $$
declare v_staff_id uuid; v_shift_id uuid;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;
  select shift_id into v_shift_id from jobs where id = p_job_id and job_type = 'container';
  if v_shift_id is null
     or not exists (select 1 from shift_assignments where shift_id = v_shift_id and staff_id = v_staff_id) then
    raise exception 'Container job not found';
  end if;

  return query
    select j.container_number,
      cc.empty_photo_path is not null, cc.number_photo_path is not null,
      cc.detected_number, cc.number_matches, cc.number_confirmed_by is not null,
      coalesce(cc.swept, false), cc.damage, cc.damage_notes
    from jobs j
    left join container_checklists cc on cc.job_id = j.id
    where j.id = p_job_id;
end;
$$;

-- Mobile: the tick boxes.
create or replace function save_container_checks(
  p_token uuid, p_job_id uuid, p_swept boolean, p_damage boolean, p_damage_notes text
) returns void
language plpgsql security definer as $$
declare v_staff_id uuid;
begin
  v_staff_id := container_job_staff(p_token, p_job_id);
  if p_damage and coalesce(trim(p_damage_notes), '') = '' then
    raise exception 'Describe the damage';
  end if;
  insert into container_checklists (job_id, swept, damage, damage_notes, updated_by)
  values (p_job_id, coalesce(p_swept, false), p_damage, nullif(trim(p_damage_notes), ''), v_staff_id)
  on conflict (job_id) do update set
    swept = excluded.swept, damage = excluded.damage, damage_notes = excluded.damage_notes,
    updated_by = v_staff_id, updated_at = now();
end;
$$;

-- Mobile: the secondary check when the photo doesn't match the typed number.
-- p_use_detected = true takes the number read from the photo; otherwise the
-- person confirms the typed number is right (a note is required).
create or replace function resolve_container_number(
  p_token uuid, p_job_id uuid, p_use_detected boolean, p_note text default null
) returns void
language plpgsql security definer as $$
declare v_staff_id uuid; v_cc container_checklists%rowtype;
begin
  v_staff_id := container_job_staff(p_token, p_job_id);
  select * into v_cc from container_checklists where job_id = p_job_id;
  if v_cc.number_photo_path is null then raise exception 'Take the container number photo first'; end if;

  if p_use_detected then
    if v_cc.detected_number is null then raise exception 'No number could be read from the photo'; end if;
    update jobs set container_number = v_cc.detected_number where id = p_job_id;
    update container_checklists set number_matches = true, number_confirmed_by = null,
      number_confirm_note = null, updated_by = v_staff_id, updated_at = now()
    where job_id = p_job_id;
  else
    if coalesce(trim(p_note), '') = '' then
      raise exception 'Say why the typed number is correct';
    end if;
    update container_checklists set number_confirmed_by = v_staff_id,
      number_confirm_note = trim(p_note), updated_by = v_staff_id, updated_at = now()
    where job_id = p_job_id;
  end if;
end;
$$;

revoke all on function get_container_checklist(uuid, uuid) from public;
revoke all on function save_container_checks(uuid, uuid, boolean, boolean, text) from public;
revoke all on function resolve_container_number(uuid, uuid, boolean, text) from public;
grant execute on function get_container_checklist(uuid, uuid) to anon, authenticated;
grant execute on function save_container_checks(uuid, uuid, boolean, boolean, text) to anon, authenticated;
grant execute on function resolve_container_number(uuid, uuid, boolean, text) to anon, authenticated;

-- Finalising a container now needs a complete checklist. Same as 0002
-- otherwise (manager only, participation adds to 100).
create or replace function finalise_job(p_token uuid, p_job_id uuid, p_participation jsonb) returns void
language plpgsql security definer as $$
declare
  v_staff_id uuid; v_shift_id uuid; v_job_type text; v_total numeric; v_item jsonb;
  v_cc container_checklists%rowtype;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  select shift_id, job_type into v_shift_id, v_job_type from jobs where id = p_job_id;
  if not is_shift_manager(v_staff_id, v_shift_id) then raise exception 'Manager role required'; end if;

  if v_job_type = 'container' then
    select * into v_cc from container_checklists where job_id = p_job_id;
    if v_cc.job_id is null or v_cc.empty_photo_path is null then
      raise exception 'Checklist: take a photo of the empty container';
    end if;
    if v_cc.number_photo_path is null then
      raise exception 'Checklist: take a photo of the container number';
    end if;
    if not coalesce(v_cc.number_matches, false) and v_cc.number_confirmed_by is null then
      raise exception 'Checklist: the container number doesn''t match the photo yet';
    end if;
    if not v_cc.swept then raise exception 'Checklist: confirm the container is empty and swept'; end if;
    if v_cc.damage is null then raise exception 'Checklist: say whether there is any damage'; end if;
  end if;

  select sum((elem->>'participation_pct')::numeric) into v_total
  from jsonb_array_elements(p_participation) elem;

  if v_total is null or abs(v_total - 100) > 0.5 then
    raise exception 'Participation must sum to 100 (got %)', v_total;
  end if;

  for v_item in select * from jsonb_array_elements(p_participation) loop
    update job_crew set participation_pct = (v_item->>'participation_pct')::numeric
    where job_id = p_job_id and staff_id = (v_item->>'staff_id')::uuid;
  end loop;

  update jobs set status = 'finalised', finalised_at = now() where id = p_job_id;
end;
$$;
