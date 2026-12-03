-- Read-only diagnostic: who can EXECUTE each function in the public schema.
-- Safe to run any time in the Supabase SQL editor; it changes nothing.
--
-- Uses has_function_privilege(), which reports EFFECTIVE access — it counts
-- grants a role inherits through PUBLIC as well as direct grants. That is
-- the number that matters: revoking from PUBLIC alone leaves anon's own
-- Supabase default grant in place.
--
-- status column:
--   EXPOSED       anon can run it but it is not one of the mobile staff RPCs
--   MISSING       a mobile staff RPC that anon can NOT run (the app would break)
--   AUTH EXPOSED  an internal-only helper that web logins (authenticated)
--                 can still call directly
--   ok            everything else
-- Sorted so problems come first.

with anon_allowlist(proname) as (
  values
    -- PIN login (mints the session token)
    ('verify_staff_pin'),
    -- token-checked staff RPCs called from mobile/src/lib/staff-api.ts
    ('get_my_shift_today'), ('get_sign_on_status'), ('sign_on'),
    ('start_break'), ('end_break'), ('sign_off'), ('undo_sign_off'),
    ('get_jobs_for_shift'), ('get_crew_candidates'), ('add_job'),
    ('set_job_crew'), ('start_job'), ('pause_job'), ('resume_job'),
    ('finalise_job'), ('add_ncr'), ('get_rate_options'),
    ('get_my_pay'),
    ('submit_leave_request'), ('cancel_leave_request'), ('get_my_leave_requests'),
    ('list_customers'),
    ('submit_hazard_report'), ('get_my_hazard_reports'),
    ('submit_incident_report'), ('get_my_incident_reports')
),
-- Only ever called from inside other security definer functions; no app
-- role (anon or authenticated) should be able to call these directly.
internal_only(proname) as (
  values
    ('compute_hourly_pay'), ('compute_job_pay'),
    ('compute_hourly_charge'), ('compute_job_charge'),
    ('paid_hours'), ('pin_in_use')
),
fns as (
  select
    p.oid,
    p.proname,
    p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as signature,
    p.prosecdef as security_definer,
    exists (
      select 1 from pg_depend d
      where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e'
    ) as from_extension,
    p.proacl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prokind in ('f', 'p')
)
select
  case
    when has_function_privilege('anon', f.oid, 'EXECUTE')
         and a.proname is null                         then 'EXPOSED'
    when not has_function_privilege('anon', f.oid, 'EXECUTE')
         and a.proname is not null                     then 'MISSING'
    when has_function_privilege('authenticated', f.oid, 'EXECUTE')
         and i.proname is not null                     then 'AUTH EXPOSED'
    else 'ok'
  end                                                  as status,
  f.signature,
  f.security_definer,
  (a.proname is not null)                              as anon_should_execute,
  has_function_privilege('anon',          f.oid, 'EXECUTE') as anon,
  has_function_privilege('authenticated', f.oid, 'EXECUTE') as authenticated,
  has_function_privilege('public',        f.oid, 'EXECUTE') as public,
  has_function_privilege('service_role',  f.oid, 'EXECUTE') as service_role,
  f.from_extension,
  coalesce(f.proacl::text, '(default: PUBLIC can execute)') as raw_acl
from fns f
left join anon_allowlist a on a.proname = f.proname
left join internal_only i on i.proname = f.proname
order by
  case
    when has_function_privilege('anon', f.oid, 'EXECUTE') and a.proname is null then 0
    when not has_function_privilege('anon', f.oid, 'EXECUTE') and a.proname is not null then 1
    when has_function_privilege('authenticated', f.oid, 'EXECUTE') and i.proname is not null then 2
    else 3
  end,
  f.signature;
