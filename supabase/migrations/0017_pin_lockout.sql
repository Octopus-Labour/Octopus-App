-- Lock out repeated wrong PINs on the mobile sign-in (Joel, Dec 2026):
-- 5 wrong PINs -> locked for 10 minutes.
--
-- Sign-in is PIN only (no username), so there's no account to lock.
-- Instead the lock applies to:
--   * the phone: the app sends a random device id it keeps in secure
--     storage. 5 wrong PINs locks that phone for 10 minutes.
--   * the internet connection (IP address), as a backstop against someone
--     scripting guesses straight at the API without the app: 30 wrong PINs
--     locks the connection for 10 minutes. It's set high so a whole site on
--     one Wi-Fi isn't locked out by a few people's typos. A request with no
--     device id (i.e. not from the app) gets the strict limit of 5 on its IP.
-- Wrong attempts are forgotten after 10 minutes without another one. While
-- locked, even the correct PIN is refused.
--
-- verify_staff_pin gains an optional p_device_id argument and a `message`
-- column ("Incorrect PIN. 3 attempts left.", "Too many incorrect PINs...").
-- Failed attempts return a row with a message instead of raising, because
-- raising would roll back the recorded attempt.
--
-- Run AFTER 0013 in the Supabase SQL editor.

create table if not exists pin_lockouts (
  key text primary key,            -- 'device:<id>' or 'ip:<address>'
  failures int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table pin_lockouts enable row level security;
revoke all on table pin_lockouts from anon, authenticated;

drop function if exists verify_staff_pin(text);

create or replace function verify_staff_pin(pin text, p_device_id text default null)
returns table (id uuid, full_name text, role text, session_token uuid, message text)
language plpgsql security definer as $$
declare
  c_lock constant interval := interval '10 minutes';
  v_ip text;
  v_keys text[];
  v_limits int[];
  v_locked_until timestamptz;
  v_fails int;
  v_left int;
  v_now_locked boolean := false;
  v_id uuid;
  v_full_name text;
  v_role text;
  v_token uuid;
  i int;
begin
  v_ip := coalesce(
    nullif(trim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ''), ',', 1)), ''),
    'unknown'
  );

  if p_device_id is not null and length(p_device_id) between 8 and 100 then
    v_keys := array['device:' || p_device_id, 'ip:' || v_ip];
    v_limits := array[5, 30];
  else
    v_keys := array['ip:' || v_ip];
    v_limits := array[5];
  end if;

  -- Already locked? Refuse without checking the PIN at all.
  select max(l.locked_until) into v_locked_until
  from pin_lockouts l
  where l.key = any(v_keys) and l.locked_until > now();

  if v_locked_until is not null then
    return query select null::uuid, null::text, null::text, null::uuid,
      format('Too many incorrect PINs. Try again in %s min.',
             greatest(1, ceil(extract(epoch from (v_locked_until - now())) / 60)::int));
    return;
  end if;

  select p.id, p.full_name, p.role into v_id, v_full_name, v_role
  from profiles p
  where p.active
    and p.pin_hash is not null
    and p.pin_hash = crypt(pin, p.pin_hash)
  limit 1;

  if v_id is null then
    for i in 1 .. array_length(v_keys, 1) loop
      insert into pin_lockouts as l (key, failures, updated_at)
      values (v_keys[i], 1, now())
      on conflict (key) do update
        set failures = case when l.updated_at < now() - c_lock then 1 else l.failures + 1 end,
            updated_at = now()
      returning l.failures into v_fails;

      if v_fails >= v_limits[i] then
        update pin_lockouts
          set locked_until = now() + c_lock, failures = 0, updated_at = now()
          where key = v_keys[i];
        v_now_locked := true;
      end if;

      if i = 1 then
        v_left := v_limits[1] - v_fails;
      end if;
    end loop;

    return query select null::uuid, null::text, null::text, null::uuid,
      case
        when v_now_locked then 'Too many incorrect PINs. Try again in 10 min.'
        else format('Incorrect PIN. %s %s left.', v_left, case when v_left = 1 then 'attempt' else 'attempts' end)
      end;
    return;
  end if;

  -- Correct PIN: clear this phone's count (the IP count just expires).
  delete from pin_lockouts where key = v_keys[1] and v_keys[1] like 'device:%';

  insert into staff_sessions (profile_id) values (v_id) returning token into v_token;
  return query select v_id, v_full_name, v_role, v_token, null::text;
end;
$$;

revoke all on function verify_staff_pin(text, text) from public;
grant execute on function verify_staff_pin(text, text) to anon, authenticated;
