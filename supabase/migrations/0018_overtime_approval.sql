-- Overtime approval on hourly shifts (Joel, Dec 2026). Run AFTER 0017.
--
-- When a team member reaches 7.5 paid hours the mobile clock stops and a
-- supervisor approves or declines overtime on the phone: name, email and a
-- signature drawn on screen. The app never signs anyone off by itself.
--   * Approved: the ordinary shift ends at the 7.5 h point and the person
--     carries straight on in a new overtime shift (same site, same role,
--     marked is_overtime), signed on from that same moment. This keeps the
--     earlier rule that overtime is its own shift.
--   * Declined: recorded; the person signs off themselves. Pay stays capped.
--
-- Also changes the meal break rule to match "30 min every DAY": the flat 30
-- minutes now comes off only the person's FIRST hourly shift of the day, so
-- an overtime (or second) shift isn't docked again. Still capped at 7.5 h
-- paid per shift. So the 7.5 h point is 8 h after sign-on on the first shift
-- of the day and 7.5 h after sign-on on any later one.
--
-- To confirm with payroll: overtime hours are paid at the normal hourly rate
-- for now (no 1.5x / 2x loading).

alter table shifts add column if not exists is_overtime boolean not null default false;

create table if not exists overtime_approvals (
  id uuid primary key default gen_random_uuid(),
  sign_on_id uuid not null references sign_ons (id) on delete cascade,
  staff_id uuid not null references profiles (id) on delete cascade,
  approved boolean not null,
  supervisor_name text not null,
  supervisor_email text not null,
  signature_svg text not null,        -- the drawn signature, as an SVG image
  overtime_shift_id uuid references shifts (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (sign_on_id)
);

alter table overtime_approvals enable row level security;
revoke all on table overtime_approvals from anon;
drop policy if exists overtime_approvals_read on overtime_approvals;
create policy overtime_approvals_read on overtime_approvals for select
  to authenticated using (is_admin_or_ops());

-- Is this the person's first hourly sign-on of that shift date?
create or replace function is_first_hourly_sign_on_of_day(p_sign_on_id uuid) returns boolean
language sql stable security definer as $$
  select not exists (
    select 1
    from sign_ons so
    join shifts s on s.id = so.shift_id
    join sign_ons e on e.staff_id = so.staff_id
    join shifts es on es.id = e.shift_id
    where so.id = p_sign_on_id
      and es.date = s.date
      and es.shift_type = 'hourly'
      and (e.sign_on_time, e.id) < (so.sign_on_time, so.id)
  );
$$;

-- The moment a sign-on reaches 7.5 paid hours.
create or replace function shift_limit_at(p_sign_on_id uuid) returns timestamptz
language sql stable security definer as $$
  select so.sign_on_time + interval '7 hours 30 minutes'
         + case when is_first_hourly_sign_on_of_day(so.id) then interval '30 minutes' else interval '0' end
  from sign_ons so where so.id = p_sign_on_id;
$$;

create or replace function paid_hours(p_sign_on_id uuid) returns numeric
language sql stable security definer as $$
  select least(
    7.5,
    greatest(0,
      (extract(epoch from (so.sign_off_time - so.sign_on_time))
        - case when is_first_hourly_sign_on_of_day(so.id) then 30 * 60 else 0 end
      ) / 3600.0)
  )
  from sign_ons so
  where so.id = p_sign_on_id and so.sign_off_time is not null;
$$;

revoke all on function is_first_hourly_sign_on_of_day(uuid) from public, anon, authenticated;
revoke all on function shift_limit_at(uuid) from public, anon, authenticated;
revoke all on function paid_hours(uuid) from public, anon, authenticated;

-- Mobile: when does the current sign-on hit 7.5 h, and has overtime been decided?
create or replace function get_shift_limit(p_token uuid, p_shift_id uuid)
returns table (limit_at timestamptz, decision text, decided_by text)
language plpgsql security definer as $$
declare v_staff_id uuid; v_sign_on_id uuid;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  select so.id into v_sign_on_id from sign_ons so
  where so.shift_id = p_shift_id and so.staff_id = v_staff_id
  order by so.sign_on_time desc limit 1;
  if v_sign_on_id is null then return; end if;

  return query
    select shift_limit_at(v_sign_on_id),
           case when oa.approved then 'approved' when oa.approved = false then 'declined' end,
           oa.supervisor_name
    from (select 1) one
    left join overtime_approvals oa on oa.sign_on_id = v_sign_on_id;
end;
$$;

-- Mobile: the supervisor's decision. Returns the new overtime shift id when
-- approved, null when declined.
create or replace function record_overtime_decision(
  p_token uuid, p_shift_id uuid, p_approved boolean,
  p_supervisor_name text, p_supervisor_email text, p_signature_svg text
) returns uuid
language plpgsql security definer as $$
declare
  v_staff_id uuid;
  v_sign_on_id uuid;
  v_limit timestamptz;
  v_shift shifts%rowtype;
  v_new_shift uuid;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  select * into v_shift from shifts where id = p_shift_id;
  if v_shift.id is null or v_shift.shift_type <> 'hourly' then
    raise exception 'Overtime approval is only for hourly shifts';
  end if;

  select so.id into v_sign_on_id from sign_ons so
  where so.shift_id = p_shift_id and so.staff_id = v_staff_id and so.sign_off_time is null
  order by so.sign_on_time desc limit 1;
  if v_sign_on_id is null then raise exception 'You are not signed on to this shift'; end if;

  v_limit := shift_limit_at(v_sign_on_id);
  if now() < v_limit then
    raise exception 'Overtime approval is only needed once 7.5 hours have been worked';
  end if;
  if exists (select 1 from overtime_approvals where sign_on_id = v_sign_on_id) then
    raise exception 'Overtime has already been decided for this shift';
  end if;

  if coalesce(trim(p_supervisor_name), '') = '' then raise exception 'Enter the supervisor''s name'; end if;
  if coalesce(trim(p_supervisor_email), '') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Enter a valid supervisor email';
  end if;
  if length(coalesce(p_signature_svg, '')) < 40 or length(p_signature_svg) > 300000 then
    raise exception 'The supervisor needs to sign';
  end if;

  if p_approved then
    -- End the ordinary shift at the 7.5 h point (closing a break still open
    -- then) and carry straight on in a new overtime shift from that moment.
    update breaks set end_time = greatest(start_time, v_limit)
      where sign_on_id = v_sign_on_id and end_time is null;
    update sign_ons set sign_off_time = v_limit where id = v_sign_on_id;

    insert into shifts (customer_id, date, start_time, shift_type, status, is_overtime)
    values (v_shift.customer_id, v_shift.date, (v_limit at time zone 'Australia/Sydney')::time,
            'hourly', 'confirmed', true)
    returning id into v_new_shift;

    insert into shift_assignments (shift_id, staff_id, role)
      select v_new_shift, v_staff_id, sa.role
      from shift_assignments sa
      where sa.shift_id = p_shift_id and sa.staff_id = v_staff_id;

    insert into sign_ons (shift_id, staff_id, sign_on_time)
    values (v_new_shift, v_staff_id, v_limit);
  end if;

  insert into overtime_approvals
    (sign_on_id, staff_id, approved, supervisor_name, supervisor_email, signature_svg, overtime_shift_id)
  values
    (v_sign_on_id, v_staff_id, p_approved, trim(p_supervisor_name), lower(trim(p_supervisor_email)),
     p_signature_svg, v_new_shift);

  return v_new_shift;
end;
$$;

-- Today's shift: a shift the person is signed on to comes first (so an
-- approved overtime shift takes over the screen straight away), then the
-- earliest not-yet-finished one, then the last finished one. Now also says
-- whether it's an overtime shift (return type changes, so drop first).
drop function if exists get_my_shift_today(uuid, text);
create function get_my_shift_today(p_token uuid, p_shift_type text)
returns table (shift_id uuid, customer_name text, role text, start_time time, status text, is_overtime boolean)
language plpgsql security definer as $$
declare v_staff_id uuid;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  return query
    select t.id, t.name, t.role, t.start_time, t.status, t.is_overtime
    from (
      select s.id, c.name, sa.role, s.start_time, s.status, s.is_overtime,
        case
          when last_so.sign_on_time is not null and last_so.sign_off_time is null then 0  -- signed on now
          when last_so.sign_off_time is null
            or last_so.sign_off_time >= now() - interval '15 minutes' then 1             -- not started / undo window
          else 2                                                                        -- finished
        end as rank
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
        and s.shift_type = p_shift_type
        and s.date = (now() at time zone 'Australia/Sydney')::date
    ) t
    order by t.rank,
      case when t.rank < 2 then t.start_time end asc,
      t.start_time desc
    limit 1;
end;
$$;

-- Undo sign-off: also refused once overtime has been decided for that
-- sign-on, or while the person is signed on to another shift.
create or replace function undo_sign_off(p_token uuid, p_shift_id uuid) returns void
language plpgsql security definer as $$
declare
  v_staff_id uuid;
  v_sign_on_id uuid;
  v_sign_off timestamptz;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  select id, sign_off_time into v_sign_on_id, v_sign_off
  from sign_ons
  where shift_id = p_shift_id and staff_id = v_staff_id
  order by sign_on_time desc
  limit 1;

  if v_sign_on_id is null or v_sign_off is null then
    raise exception 'You are not signed off from this shift';
  end if;
  if v_sign_off < now() - interval '15 minutes' then
    raise exception 'Sign-off can only be undone within 15 minutes. Ask your supervisor to fix it.';
  end if;
  if exists (select 1 from overtime_approvals where sign_on_id = v_sign_on_id) then
    raise exception 'This shift ended for overtime and can''t be reopened.';
  end if;
  if exists (select 1 from sign_ons where staff_id = v_staff_id and sign_off_time is null) then
    raise exception 'You are signed on to another shift.';
  end if;

  update sign_ons set sign_off_time = null where id = v_sign_on_id;
end;
$$;

revoke all on function get_shift_limit(uuid, uuid) from public;
revoke all on function record_overtime_decision(uuid, uuid, boolean, text, text, text) from public;
revoke all on function get_my_shift_today(uuid, text) from public;
revoke all on function undo_sign_off(uuid, uuid) from public;
grant execute on function get_shift_limit(uuid, uuid) to anon, authenticated;
grant execute on function record_overtime_decision(uuid, uuid, boolean, text, text, text) to anon, authenticated;
grant execute on function get_my_shift_today(uuid, text) to anon, authenticated;
grant execute on function undo_sign_off(uuid, uuid) to anon, authenticated;
