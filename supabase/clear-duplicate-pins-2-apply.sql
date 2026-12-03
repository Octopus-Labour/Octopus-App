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

-- STEP 2 of 2: APPLY. Clears the PINs listed by clear-duplicate-pins-1-preview.sql.

do $$
declare v_ids uuid[];
begin
  with staff_pin as (
    select p.id, decrypt_sensitive(sp.pin_encrypted) as pin
    from profiles p
    left join staff_pins sp on sp.profile_id = p.id
    where p.role = 'staff' and p.pin_hash is not null
  )
  select array_agg(s.id) into v_ids
  from staff_pin s
  where s.pin is null
     or exists (
       select 1 from profiles q
       where q.id <> s.id and q.pin_hash is not null and q.pin_hash = crypt(s.pin, q.pin_hash)
     );

  if v_ids is null then
    raise notice 'Nothing to clear.';
    return;
  end if;

  update profiles set pin_hash = null where id = any(v_ids) and role = 'staff';
  delete from staff_pins where profile_id = any(v_ids);
  delete from staff_sessions where profile_id = any(v_ids);
  raise notice 'Cleared % staff PIN(s). Set new ones from the Staff page.', array_length(v_ids, 1);
end $$;
