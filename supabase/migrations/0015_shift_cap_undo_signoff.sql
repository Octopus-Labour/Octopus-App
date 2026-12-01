-- Run AFTER 0014_flat_meal_break.sql, in the Supabase SQL editor.
--
-- 1. Paid hours capped at 7.5 per hourly shift (Joel, Nov 2026). Overtime is
--    rostered as a separate hourly shift, which is paid on its own.
--    Assumption: the cap is on PAID hours, i.e. an 8 h span minus the flat
--    30 min meal break. Applies to customer billing too (same paid_hours).
-- 2. Staff can undo an accidental "Sign off" for 15 minutes. It reopens the
--    same sign-on (one record per shift, so the 30 min meal deduction and
--    the 7.5 h cap still apply once). After 15 minutes it has to be fixed by
--    an admin.
-- 3. get_my_shift_today now copes with more than one shift of the same type
--    on the same day (needed for overtime shifts). It returns the earliest
--    shift that isn't finished yet (not started, signed on, or signed off
--    within the last 15 minutes so it can still be undone); once every shift
--    is finished it returns the last one.

create or replace function paid_hours(p_sign_on_id uuid) returns numeric
language sql stable security definer as $$
  select least(
    7.5,
    greatest(0, (extract(epoch from (sign_off_time - sign_on_time)) - 30 * 60) / 3600.0)
  )
  from sign_ons
  where id = p_sign_on_id and sign_off_time is not null;
$$;

revoke all on function paid_hours(uuid) from public, anon, authenticated;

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

  update sign_ons set sign_off_time = null where id = v_sign_on_id;
end;
$$;

revoke all on function undo_sign_off(uuid, uuid) from public;
grant execute on function undo_sign_off(uuid, uuid) to anon, authenticated;

create or replace function get_my_shift_today(p_token uuid, p_shift_type text)
returns table (shift_id uuid, customer_name text, role text, start_time time, status text)
language plpgsql security definer as $$
declare v_staff_id uuid;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  return query
    select t.id, t.name, t.role, t.start_time, t.status
    from (
      select s.id, c.name, sa.role, s.start_time, s.status,
        -- finished = signed off more than 15 min ago (past the undo window)
        coalesce(last_so.sign_off_time < now() - interval '15 minutes', false) as finished
      from shifts s
      join shift_assignments sa on sa.shift_id = s.id
      join customers c on c.id = s.customer_id
      left join lateral (
        select so.sign_off_time from sign_ons so
        where so.shift_id = s.id and so.staff_id = v_staff_id
        order by so.sign_on_time desc
        limit 1
      ) last_so on true
      where sa.staff_id = v_staff_id
        and s.shift_type = p_shift_type
        and s.date = (now() at time zone 'Australia/Sydney')::date
    ) t
    order by
      t.finished,                                         -- unfinished shifts first
      case when not t.finished then t.start_time end asc, -- earliest unfinished
      t.start_time desc                                   -- else the last finished
    limit 1;
end;
$$;

revoke all on function get_my_shift_today(uuid, text) from public;
grant execute on function get_my_shift_today(uuid, text) to anon, authenticated;
