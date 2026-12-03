-- STEP 1 of 2: PREVIEW the data reset. Changes nothing.
--
-- reset-data-2-apply.sql will delete:
--   * ALL customers, and everything attached to them: rate cards, shifts,
--     roster assignments, sign-ons, breaks, container/rework jobs, crews, NCRs
--   * ALL hazard reports, incident reports and leave requests
--   * staff whose name starts with "DEMO ", plus the test staff named in the
--     list below (and their compliance records, PINs and mobile sessions)
-- It never deletes a profile that has a web login (admins, superadmins,
-- operations) and keeps every other staff member. The audit log is kept.
--
-- To keep or add test staff, edit the name list here AND in step 2.

with test_staff(name) as (values ('Joelworktest'), ('Test 1'))
select 'customers' as what, count(*)::text as rows_deleted from customers
union all select 'shifts', count(*)::text from shifts
union all select 'sign-ons', count(*)::text from sign_ons
union all select 'jobs', count(*)::text from jobs
union all select 'hazard reports', count(*)::text from hazard_reports
union all select 'incident reports', count(*)::text from incident_reports
union all select 'leave requests', count(*)::text from leave_requests
union all
select 'staff deleted: ' || coalesce(string_agg(p.full_name, ', ' order by p.full_name), 'none'), count(*)::text
from profiles p
where p.role = 'staff' and p.auth_user_id is null
  and (p.full_name like 'DEMO %' or p.full_name in (select name from test_staff))
union all
select 'staff kept: ' || coalesce(string_agg(p.full_name, ', ' order by p.full_name), 'none'), count(*)::text
from profiles p
where p.role = 'staff'
  and not (p.auth_user_id is null
           and (p.full_name like 'DEMO %' or p.full_name in (select name from test_staff)));
