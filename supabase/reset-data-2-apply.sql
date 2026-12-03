-- STEP 2 of 2: APPLY the data reset. Run reset-data-1-preview.sql first.
-- This permanently deletes data. There is no undo.
--
-- Deletes ALL customers (and their rate cards, shifts, assignments,
-- sign-ons, breaks, jobs, crews, NCRs), ALL hazard/incident reports and
-- leave requests, and the DEMO + test staff listed below. Profiles with a
-- web login are never deleted. The audit log is kept.
--
-- Uploaded staff documents for deleted staff stay in Storage (Supabase
-- blocks deleting Storage files from SQL). Remove them in the Supabase
-- dashboard: Storage -> staff-documents, if any exist.

do $$
declare
  v_test_staff text[] := array['Joelworktest', 'Test 1'];
  v_staff_ids uuid[];
begin
  select array_agg(id) into v_staff_ids
  from profiles
  where role = 'staff' and auth_user_id is null
    and (full_name like 'DEMO %' or full_name = any(v_test_staff));

  -- reports reference customers without cascade, so they go first
  delete from hazard_reports;
  delete from incident_reports;
  delete from leave_requests;

  -- cascades: rate_cards, shifts -> shift_assignments, sign_ons -> breaks,
  -- jobs -> job_crew, ncr_reports
  delete from customers;

  -- cascades: staff_sensitive, staff_pins, staff_sessions, any remaining
  -- assignments / sign-ons / crew rows
  if v_staff_ids is not null then
    delete from profiles where id = any(v_staff_ids);
  end if;

  if to_regclass('public.pin_lockouts') is not null then
    execute 'delete from pin_lockouts';
  end if;

  raise notice 'Reset done. Deleted % staff.', coalesce(array_length(v_staff_ids, 1), 0);
end $$;
