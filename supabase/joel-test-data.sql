-- TEST DATA for Joel Appleby's mobile login.
--
-- Today (Sydney date):
--   * an hourly shift at 06:00 (General Hand)  -> sign on, take a break, sign off
--   * a container shift at 07:00 (Manager)     -> 2 containers ready to start/finalise
--   * a rework shift at 08:00 (Manager)        -> 1 rework job (500 units) ready to start/finalise
-- Past days, already completed so they show in Pays (this week and last week):
--   * 3 hourly shifts, 2 container shifts (2 finalised containers each), 1 rework shift
--
-- Everything is attached to a customer called "DEMO Joel Test Site", so
-- supabase/demo-cleanup.sql removes it all. Joel's own profile and PIN are
-- not touched. Run migration 0010 first, or today's shifts won't show in the
-- app before ~11am. Run in the Supabase SQL editor.

do $$
declare
  v_tz text := 'Australia/Sydney';
  v_today date := (now() at time zone 'Australia/Sydney')::date;
  v_joel uuid;
  v_site uuid;
  v_shift uuid;
  v_sign uuid;
  v_job uuid;
  v_on timestamptz;
  d date;
  k int;
begin
  if (select count(*) from profiles where email = 'joel@octopusls.com.au' and active) <> 1 then
    raise exception 'Expected exactly one active profile with email joel@octopusls.com.au';
  end if;
  select id into v_joel from profiles where email = 'joel@octopusls.com.au' and active;

  if exists (select 1 from customers where name = 'DEMO Joel Test Site') then
    raise exception 'Joel test data is already loaded. Run supabase/demo-cleanup.sql first.';
  end if;

  insert into customers (name, address, operating_hours)
  values ('DEMO Joel Test Site', '{"street":"1 Test St","suburb":"Botany","state":"NSW","postcode":"2019"}', '6am-6pm')
  returning id into v_site;

  insert into rate_cards (customer_id, work_type, position_or_type, size, charge_rate, pay_rate) values
    (v_site, 'hourly', 'General Labourer <3 Months', null, 48.00, 30.00),
    (v_site, 'hourly', 'General Labourer >3 Months', null, 50.00, 32.00),
    (v_site, 'hourly', 'Forklift Operator', null, 56.00, 36.00),
    (v_site, 'hourly', 'LO driver', null, 60.00, 38.00),
    (v_site, 'container', 'Unpack', '20ft', 420.00, 260.00),
    (v_site, 'container', 'Unpack', '40ft', 650.00, 420.00),
    (v_site, 'rework', 'Relabel', null, 0.60, 0.35);

  -- Today: one shift of each type, nothing done yet ---------------------------
  insert into shifts (customer_id, date, start_time, shift_type, status)
  values (v_site, v_today, '06:00', 'hourly', 'confirmed') returning id into v_shift;
  insert into shift_assignments (shift_id, staff_id, role) values (v_shift, v_joel, 'General Hand');

  insert into shifts (customer_id, date, start_time, shift_type, status)
  values (v_site, v_today, '07:00', 'container', 'confirmed') returning id into v_shift;
  insert into shift_assignments (shift_id, staff_id, role) values (v_shift, v_joel, 'Manager');
  insert into jobs (shift_id, job_type, type, size, container_number) values
    (v_shift, 'container', 'Unpack', '40ft', 'TEST400001'),
    (v_shift, 'container', 'Unpack', '20ft', 'TEST200002');

  insert into shifts (customer_id, date, start_time, shift_type, status)
  values (v_site, v_today, '08:00', 'rework', 'confirmed') returning id into v_shift;
  insert into shift_assignments (shift_id, staff_id, role) values (v_shift, v_joel, 'Manager');
  insert into jobs (shift_id, job_type, type, quantity) values (v_shift, 'rework', 'Relabel', 500);

  -- Past completed hourly shifts: 06:00-14:30 with a 30 minute break ------------
  foreach d in array array[v_today - 1, v_today - 4, v_today - 8] loop
    insert into shifts (customer_id, date, start_time, shift_type, status)
    values (v_site, d, '06:00', 'hourly', 'confirmed') returning id into v_shift;
    insert into shift_assignments (shift_id, staff_id, role) values (v_shift, v_joel, 'General Hand');
    v_on := (d + time '06:00') at time zone v_tz;
    insert into sign_ons (shift_id, staff_id, sign_on_time, sign_off_time)
    values (v_shift, v_joel, v_on, v_on + interval '8 hours 30 minutes') returning id into v_sign;
    insert into breaks (sign_on_id, start_time, end_time)
    values (v_sign, v_on + interval '4 hours', v_on + interval '4 hours 30 minutes');
  end loop;

  -- Past completed container shifts: two finalised containers each ------------
  foreach d in array array[v_today - 2, v_today - 6] loop
    insert into shifts (customer_id, date, start_time, shift_type, status)
    values (v_site, d, '07:00', 'container', 'confirmed') returning id into v_shift;
    insert into shift_assignments (shift_id, staff_id, role) values (v_shift, v_joel, 'Manager');
    v_on := (d + time '07:15') at time zone v_tz;
    for k in 1..2 loop
      insert into jobs (shift_id, job_type, type, size, container_number, status, started_at, finalised_at)
      values (v_shift, 'container', 'Unpack', case k when 1 then '40ft' else '20ft' end,
              'TEST' || to_char(d, 'MMDD') || k, 'finalised', v_on, v_on + interval '2 hours')
      returning id into v_job;
      insert into job_crew (job_id, staff_id, participation_pct) values (v_job, v_joel, 100);
      v_on := v_on + interval '2 hours 15 minutes';
    end loop;
  end loop;

  -- Past completed rework shift ---------------------------------------------
  d := v_today - 3;
  insert into shifts (customer_id, date, start_time, shift_type, status)
  values (v_site, d, '08:00', 'rework', 'confirmed') returning id into v_shift;
  insert into shift_assignments (shift_id, staff_id, role) values (v_shift, v_joel, 'Manager');
  v_on := (d + time '08:15') at time zone v_tz;
  insert into jobs (shift_id, job_type, type, quantity, status, started_at, finalised_at)
  values (v_shift, 'rework', 'Relabel', 700, 'finalised', v_on, v_on + interval '3 hours')
  returning id into v_job;
  insert into job_crew (job_id, staff_id, participation_pct) values (v_job, v_joel, 100);
end $$;
