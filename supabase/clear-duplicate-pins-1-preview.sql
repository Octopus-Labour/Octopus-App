-- Remove existing staff PINs that are duplicates, or that can't be checked.
-- (New PINs have been rejected if already in use since migration 0012.)
--
-- Clears the PIN of every STAFF profile (role = 'staff') where either:
--   * DUPLICATE: its PIN is also someone else's PIN (any profile), or
--   * UNCHECKABLE: it was set before 0012, so only a one-way hash exists and
--     it can't be compared with other PINs (or shown to admins).
-- Admin / superadmin / operations profiles are never touched (Joel's PIN
-- stays as it is). When a staff PIN clashes with an admin's PIN, only the
-- staff PIN is cleared.
--
-- Each cleared staff member is signed out of the mobile app and can't sign
-- in again until an admin sets a new PIN on their Staff page (Records ->
-- Staff -> their name -> Mobile app PIN). New PINs are checked for
-- duplicates and can be viewed by admins.
--

-- STEP 1 of 2: PREVIEW. Lists who would be cleared and why. Changes nothing.
-- Then run clear-duplicate-pins-2-apply.sql to actually clear them.

with staff_pin as (
  select p.id, p.full_name, p.pin_hash, decrypt_sensitive(sp.pin_encrypted) as pin
  from profiles p
  left join staff_pins sp on sp.profile_id = p.id
  where p.role = 'staff' and p.pin_hash is not null
)
select s.full_name,
  case
    when s.pin is null then 'UNCHECKABLE (set before PINs were stored)'
    else 'DUPLICATE (shares a PIN with someone else)'
  end as reason
from staff_pin s
where s.pin is null
   or exists (
     select 1 from profiles q
     where q.id <> s.id and q.pin_hash is not null and q.pin_hash = crypt(s.pin, q.pin_hash)
   )
order by reason, s.full_name;
