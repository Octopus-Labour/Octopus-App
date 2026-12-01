-- Hourly pay rule from Joel (Nov 2026): paid hours = sign-on to sign-off
-- minus a flat 30 minutes (the meal break), every shift, whether or not the
-- break was actually taken. Other breaks (the 15 min first break, any extra
-- breaks) are paid and are NOT deducted, and a meal break that runs over 30
-- minutes still only deducts 30.
--
-- Previously every recorded break was deducted. This changes staff pay
-- (compute_hourly_pay) and customer billing (compute_hourly_charge) the same
-- way. Pay is calculated live, so past shifts in Staff Pays / Customer
-- Invoicing change too.
--
-- Assumption to confirm: the 30 minutes is deducted on every shift, however
-- short (a 4 hour shift is paid 3.5 h). Paid hours never go below zero.
--
-- create or replace keeps each function's existing grants (see 0013).
-- Run this in the Supabase SQL editor.

create or replace function paid_hours(p_sign_on_id uuid) returns numeric
language sql stable security definer as $$
  select greatest(
    0,
    (extract(epoch from (sign_off_time - sign_on_time)) - 30 * 60) / 3600.0
  )
  from sign_ons
  where id = p_sign_on_id and sign_off_time is not null;
$$;

-- Internal helper: only called from the security-definer pay/charge functions.
revoke all on function paid_hours(uuid) from public, anon, authenticated;

create or replace function compute_hourly_pay(p_sign_on_id uuid) returns numeric
language plpgsql stable security definer as $$
declare
  v_staff_id uuid;
  v_shift_id uuid;
  v_customer_id uuid;
  v_role text;
  v_sign_off timestamptz;
  v_rate_key text;
  v_pay_rate numeric;
  v_base_pay numeric;
begin
  select staff_id, shift_id, sign_off_time
    into v_staff_id, v_shift_id, v_sign_off
  from sign_ons where id = p_sign_on_id;

  if v_sign_off is null then
    return 0;
  end if;

  select customer_id into v_customer_id from shifts where id = v_shift_id;
  select role into v_role from shift_assignments where shift_id = v_shift_id and staff_id = v_staff_id;

  v_rate_key := resolve_hourly_rate_key(v_staff_id, v_shift_id);

  select pay_rate into v_pay_rate from rate_cards
  where customer_id = v_customer_id and work_type = 'hourly' and position_or_type = v_rate_key
  limit 1;

  if v_pay_rate is null then
    return 0;
  end if;

  v_base_pay := v_pay_rate * paid_hours(p_sign_on_id);

  if v_role = 'Manager' then
    v_base_pay := v_base_pay * 1.05; -- draft 5% manager bonus, ported from the prototype
  end if;

  return round(v_base_pay, 2);
end;
$$;

create or replace function compute_hourly_charge(p_sign_on_id uuid) returns numeric
language plpgsql stable security definer as $$
declare
  v_staff_id uuid;
  v_shift_id uuid;
  v_customer_id uuid;
  v_sign_off timestamptz;
  v_rate_key text;
  v_charge_rate numeric;
begin
  select staff_id, shift_id, sign_off_time
    into v_staff_id, v_shift_id, v_sign_off
  from sign_ons where id = p_sign_on_id;

  if v_sign_off is null then
    return 0;
  end if;

  select customer_id into v_customer_id from shifts where id = v_shift_id;
  v_rate_key := resolve_hourly_rate_key(v_staff_id, v_shift_id);

  select charge_rate into v_charge_rate from rate_cards
  where customer_id = v_customer_id and work_type = 'hourly' and position_or_type = v_rate_key
  limit 1;

  if v_charge_rate is null then
    return 0;
  end if;

  return round(v_charge_rate * paid_hours(p_sign_on_id), 2);
end;
$$;
