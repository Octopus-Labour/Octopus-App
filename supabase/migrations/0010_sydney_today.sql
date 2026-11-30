-- Fix: the mobile app couldn't find today's shift before ~10-11am Sydney.
--
-- get_my_shift_today compared shifts.date with current_date, which is the
-- database's UTC date. Shift dates are Sydney dates, so until UTC midnight
-- passes (10am AEST / 11am AEDT) "today" was still yesterday and staff on
-- early shifts saw "Not rostered today". Now compares against Sydney's date.
--
-- Run this in the Supabase SQL editor.

create or replace function get_my_shift_today(p_token uuid, p_shift_type text)
returns table (shift_id uuid, customer_name text, role text, start_time time, status text)
language plpgsql security definer as $$
declare v_staff_id uuid;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  return query
    select s.id, c.name, sa.role, s.start_time, s.status
    from shifts s
    join shift_assignments sa on sa.shift_id = s.id
    join customers c on c.id = s.customer_id
    where sa.staff_id = v_staff_id
      and s.shift_type = p_shift_type
      and s.date = (now() at time zone 'Australia/Sydney')::date
    limit 1;
end;
$$;
