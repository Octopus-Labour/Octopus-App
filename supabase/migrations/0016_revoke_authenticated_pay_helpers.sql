-- Stop web logins from calling the pay and billing calculators directly.
--
-- Why: compute_hourly_pay / compute_job_pay (0002, 0014) and
-- compute_hourly_charge / compute_job_charge (0009, 0014) are security
-- definer, take only an id, and have no role check inside. `authenticated`
-- still had EXECUTE (Supabase's default grant), so any web login —
-- including an operations user — could call them over the API and read
-- what a worker is paid or what a customer is charged. Staff Pays and
-- Customer Invoicing are meant to be admin/superadmin only.
--
-- Nothing in the web or mobile app calls these directly. They're only
-- called from inside other security definer functions, which run as the
-- function owner and are unaffected:
--   get_my_pay (mobile, token-checked)
--   admin_get_pay_report / admin_get_billing_report (check is_admin())
-- paid_hours (0014/0015) is already revoked the same way.
--
-- No function bodies change. Safe to run before or after 0013.
-- Run this in the Supabase SQL editor.

begin;

revoke execute on function compute_hourly_pay(uuid) from public, anon, authenticated;
revoke execute on function compute_job_pay(uuid) from public, anon, authenticated;
revoke execute on function compute_hourly_charge(uuid) from public, anon, authenticated;
revoke execute on function compute_job_charge(uuid) from public, anon, authenticated;

commit;
