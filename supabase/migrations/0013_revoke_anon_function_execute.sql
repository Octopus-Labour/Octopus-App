-- Stop the anon role from executing internal and admin functions.
--
-- Why: Supabase's default privileges in the public schema grant EXECUTE on
-- every new function directly to `anon` and `authenticated`, and Postgres
-- itself grants EXECUTE to PUBLIC. Earlier migrations only did
-- `revoke all ... from public`, which leaves anon's own direct grant in
-- place — and several functions (log_audit, current_staff_id, the
-- compute_* pay helpers, is_admin*) were never revoked at all. The anon key
-- ships inside the mobile app, so anything anon can execute is effectively
-- public.
--
-- After this migration anon can execute exactly:
--   verify_staff_pin(text)  +  the token-checked staff RPCs from
--   0002 / 0003 / 0010 / 0015 (get_my_shift_today, sign_on, get_my_pay,
--   undo_sign_off, ...).
-- Check with supabase/check-function-grants.sql (no EXPOSED / MISSING rows).
--
-- No function bodies change. Only grants. `authenticated` (web admin
-- logins) keeps the access it has today. 0012's functions (pin_in_use,
-- admin_create_staff, admin_set_staff_pin, admin_get_staff_pins) already
-- revoke anon and are not repeated here.
--
-- Side effect: an anon request that reads a table directly (no mobile code
-- does this) now gets "permission denied for function is_admin_or_ops"
-- instead of an empty result, because the RLS policies call is_admin*().
-- Still denied, just louder.
--
-- Run this in the Supabase SQL editor. It's one transaction: if any
-- function signature doesn't match the live database, nothing is applied.

begin;

-- -------------------------------------------------------------------------
-- 1. Encryption helpers (0001). Anyone who can call these can use the Vault
--    key: decrypt any bank/TFN/super ciphertext they get hold of, or encrypt
--    arbitrary values with it.
-- -------------------------------------------------------------------------
revoke execute on function encrypt_sensitive(text) from public, anon;
revoke execute on function decrypt_sensitive(bytea) from public, anon;

-- -------------------------------------------------------------------------
-- 2. Audit logging (0001). log_audit had no revoke at all: anon could write
--    fake rows into audit_log. The trigger function still fires on every
--    staff_sensitive write — Postgres doesn't check EXECUTE when a trigger
--    fires, only when it's created.
-- -------------------------------------------------------------------------
revoke execute on function log_audit(text, uuid, text) from public, anon;
revoke execute on function audit_staff_sensitive() from public, anon;

-- -------------------------------------------------------------------------
-- 3. RLS role checks (0001/0005). Called by the table and Storage policies
--    as the logged-in web user, so authenticated MUST keep EXECUTE —
--    granted explicitly here rather than relying on Supabase's default.
-- -------------------------------------------------------------------------
revoke execute on function is_admin_or_ops() from public, anon;
revoke execute on function is_admin() from public, anon;
revoke execute on function is_superadmin() from public, anon;
grant execute on function is_admin_or_ops() to authenticated;
grant execute on function is_admin() to authenticated;
grant execute on function is_superadmin() to authenticated;

-- -------------------------------------------------------------------------
-- 4. Mobile internal helpers (0002). Only ever called from inside the
--    token-checked RPCs, which run as the table owner. Never revoked, so
--    anon could call compute_job_pay / compute_hourly_pay for any job or
--    sign-on id and read pay amounts, or probe session tokens with
--    current_staff_id.
-- -------------------------------------------------------------------------
revoke execute on function current_staff_id(uuid) from public, anon;
revoke execute on function is_shift_manager(uuid, uuid) from public, anon;
revoke execute on function active_sign_on_id(uuid, uuid) from public, anon;
revoke execute on function resolve_hourly_rate_key(uuid, uuid) from public, anon;
revoke execute on function compute_hourly_pay(uuid) from public, anon;
revoke execute on function compute_job_pay(uuid) from public, anon;

-- -------------------------------------------------------------------------
-- 5. Billing helpers (0009). Same as above but for customer charge
--    amounts. Revoked from public only before, so anon kept its grant.
-- -------------------------------------------------------------------------
revoke execute on function compute_hourly_charge(uuid) from public, anon;
revoke execute on function compute_job_charge(uuid) from public, anon;

-- -------------------------------------------------------------------------
-- 6. Web admin functions (0004/0006/0007/0009). Most check is_admin() /
--    is_superadmin() inside and would raise for anon anyway, but anon has
--    no reason to reach them. generate_incident_report_no has no check:
--    anon could burn incident numbers. count_superadmins leaks a count.
-- -------------------------------------------------------------------------
revoke execute on function generate_incident_report_no() from public, anon;
revoke execute on function count_superadmins() from public, anon;
revoke execute on function promote_to_admin(uuid, uuid, text) from public, anon;
revoke execute on function demote_admin(uuid) from public, anon;
revoke execute on function admin_get_pay_report(date, date) from public, anon;
revoke execute on function admin_get_billing_report(date, date) from public, anon;

-- -------------------------------------------------------------------------
-- 7. Future functions. Two separate defaults hand anon EXECUTE on every new
--    function, and both have to go:
--      a) Supabase's per-schema default grant to anon in public.
--      b) Postgres's built-in grant to PUBLIC (anon inherits it). This one
--         can only be removed globally, not per schema.
--    From now on a new function is runnable by authenticated and
--    service_role (Supabase's public-schema default) but NOT by anon unless
--    the migration says `grant execute ... to anon` — which the mobile RPCs
--    already do. Applies to functions created by `postgres`, which is the
--    role the SQL editor runs as.
-- -------------------------------------------------------------------------
alter default privileges for role postgres in schema public
  revoke execute on functions from anon;
alter default privileges for role postgres
  revoke execute on functions from public;

commit;
