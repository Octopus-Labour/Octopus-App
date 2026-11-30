-- Let admins see and reset staff mobile PINs, and stop duplicate PINs.
--
-- profiles.pin_hash is a one-way bcrypt hash: fine for checking a PIN at
-- sign-in, but it can never be shown back. So each PIN set from now on is
-- also kept encrypted (same Vault key as TFNs/bank numbers) in staff_pins.
-- PINs set before this migration were only ever hashed and can't be
-- recovered; they show as "not on file" until an admin sets a new one.
--
-- Access:
--   * staff_pins has RLS on and no policies, so nobody can read it directly.
--     Only the security-definer functions below touch it.
--   * Viewing PINs and setting PINs are admin/superadmin only (not
--     operations). Every view and every change is written to audit_log.
--   * A PIN can't be set if any other profile (active or not) already uses
--     it, otherwise one person could sign in as another.
--
-- Run this in the Supabase SQL editor.

create table if not exists staff_pins (
  profile_id uuid primary key references profiles (id) on delete cascade,
  pin_encrypted bytea not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles (id)
);

alter table staff_pins enable row level security;
revoke all on table staff_pins from anon, authenticated;

-- Internal helper: is this PIN already used by a profile other than p_exclude?
-- Not callable from the app; anyone who could call it could test PINs.
create or replace function pin_in_use(p_pin text, p_exclude uuid)
returns boolean
language sql stable security definer as $$
  select exists (
    select 1 from profiles p
    where p.pin_hash is not null
      and p.pin_hash = crypt(p_pin, p.pin_hash)
      and p.id is distinct from p_exclude
  );
$$;

revoke all on function pin_in_use(text, uuid) from public, anon, authenticated;

-- Staff creation (web "Add staff"): same as 0004, plus PIN format and
-- uniqueness checks, and keeps the encrypted copy.
create or replace function admin_create_staff(p_full_name text, p_position text, p_pin text)
returns uuid
language plpgsql security definer as $$
declare v_id uuid;
begin
  if not is_admin_or_ops() then
    raise exception 'Admin or operations role required';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    raise exception 'PIN must be 4 to 8 digits';
  end if;
  if pin_in_use(p_pin, null) then
    raise exception 'That PIN is already used by another staff member. Choose a different one.';
  end if;

  insert into profiles (full_name, position, role, pin_hash, active)
  values (p_full_name, p_position, 'staff', crypt(p_pin, gen_salt('bf')), true)
  returning id into v_id;

  insert into staff_pins (profile_id, pin_encrypted, updated_by)
  values (v_id, encrypt_sensitive(p_pin), (select id from profiles where auth_user_id = auth.uid()));

  perform log_audit('staff_pins', v_id, 'insert');
  return v_id;
end;
$$;

revoke all on function admin_create_staff(text, text, text) from public, anon;
grant execute on function admin_create_staff(text, text, text) to authenticated;

-- Set or reset a staff member's PIN. Only for role = 'staff' profiles, so
-- admin accounts' PINs are never changed from here.
create or replace function admin_set_staff_pin(p_profile_id uuid, p_pin text)
returns void
language plpgsql security definer as $$
begin
  if not is_admin() then
    raise exception 'Admin role required';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then
    raise exception 'PIN must be 4 to 8 digits';
  end if;
  if not exists (select 1 from profiles where id = p_profile_id and role = 'staff') then
    raise exception 'Staff member not found';
  end if;
  if pin_in_use(p_pin, p_profile_id) then
    raise exception 'That PIN is already used by another staff member. Choose a different one.';
  end if;

  update profiles set pin_hash = crypt(p_pin, gen_salt('bf')) where id = p_profile_id;

  insert into staff_pins (profile_id, pin_encrypted, updated_at, updated_by)
  values (p_profile_id, encrypt_sensitive(p_pin), now(), (select id from profiles where auth_user_id = auth.uid()))
  on conflict (profile_id) do update
    set pin_encrypted = excluded.pin_encrypted,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;

  perform log_audit('staff_pins', p_profile_id, 'update');
end;
$$;

revoke all on function admin_set_staff_pin(uuid, text) from public, anon;
grant execute on function admin_set_staff_pin(uuid, text) to authenticated;

-- Read PINs: one staff member (p_profile_id) or everyone on file (null).
-- Each call is logged as a 'select' on staff_pins.
create or replace function admin_get_staff_pins(p_profile_id uuid default null)
returns table (profile_id uuid, pin text)
language plpgsql security definer as $$
begin
  if not is_admin() then
    raise exception 'Admin role required';
  end if;

  perform log_audit('staff_pins', p_profile_id, 'select');

  return query
    select sp.profile_id, decrypt_sensitive(sp.pin_encrypted)
    from staff_pins sp
    where p_profile_id is null or sp.profile_id = p_profile_id;
end;
$$;

revoke all on function admin_get_staff_pins(uuid) from public, anon;
grant execute on function admin_get_staff_pins(uuid) to authenticated;
