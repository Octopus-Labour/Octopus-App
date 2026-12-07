-- 0020: Discard a container's recorded time when finalising, give a reason,
-- and enter the actual time instead.
--
-- The recorded time (started_at -> finalised_at minus pauses) is kept as-is;
-- actual_minutes overrides it in the Overview productivity stats. Container
-- pay is per container, so this doesn't change anyone's pay.

alter table jobs
  add column actual_minutes integer check (actual_minutes between 1 and 1440),
  add column time_discard_reason text,
  add column time_entered_by uuid references profiles (id) on delete set null;

-- Same as 0019 plus the two optional time parameters. Dropped first because
-- the parameter list changes (create or replace would add an overload).
drop function if exists finalise_job(uuid, uuid, jsonb);

create function finalise_job(
  p_token uuid, p_job_id uuid, p_participation jsonb,
  p_actual_minutes integer default null, p_discard_reason text default null
) returns void
language plpgsql security definer as $$
declare
  v_staff_id uuid; v_shift_id uuid; v_job_type text; v_total numeric; v_item jsonb;
  v_cc container_checklists%rowtype;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  select shift_id, job_type into v_shift_id, v_job_type from jobs where id = p_job_id;
  if not is_shift_manager(v_staff_id, v_shift_id) then raise exception 'Manager role required'; end if;

  if v_job_type = 'container' then
    select * into v_cc from container_checklists where job_id = p_job_id;
    if v_cc.job_id is null or v_cc.empty_photo_path is null then
      raise exception 'Checklist: take a photo of the empty container';
    end if;
    if v_cc.number_photo_path is null then
      raise exception 'Checklist: take a photo of the container number';
    end if;
    if not coalesce(v_cc.number_matches, false) and v_cc.number_confirmed_by is null then
      raise exception 'Checklist: the container number doesn''t match the photo yet';
    end if;
    if not v_cc.swept then raise exception 'Checklist: confirm the container is empty and swept'; end if;
    if v_cc.damage is null then raise exception 'Checklist: say whether there is any damage'; end if;
  end if;

  if p_actual_minutes is not null then
    if p_actual_minutes < 1 or p_actual_minutes > 1440 then
      raise exception 'Actual time must be between 1 minute and 24 hours';
    end if;
    if nullif(trim(coalesce(p_discard_reason, '')), '') is null then
      raise exception 'Give a reason for discarding the recorded time';
    end if;
  end if;

  select sum((elem->>'participation_pct')::numeric) into v_total
  from jsonb_array_elements(p_participation) elem;

  if v_total is null or abs(v_total - 100) > 0.5 then
    raise exception 'Participation must sum to 100 (got %)', v_total;
  end if;

  for v_item in select * from jsonb_array_elements(p_participation) loop
    update job_crew set participation_pct = (v_item->>'participation_pct')::numeric
    where job_id = p_job_id and staff_id = (v_item->>'staff_id')::uuid;
  end loop;

  update jobs set
    status = 'finalised',
    finalised_at = now(),
    actual_minutes = p_actual_minutes,
    time_discard_reason = case when p_actual_minutes is null then null else trim(p_discard_reason) end,
    time_entered_by = case when p_actual_minutes is null then null else v_staff_id end
  where id = p_job_id;
end;
$$;

revoke all on function finalise_job(uuid, uuid, jsonb, integer, text) from public;
grant execute on function finalise_job(uuid, uuid, jsonb, integer, text) to anon, authenticated;

-- get_jobs_for_shift returns the new columns so the app can show them.
-- Return type changes, so drop and recreate (body otherwise as 0002).
drop function if exists get_jobs_for_shift(uuid, uuid);

create function get_jobs_for_shift(p_token uuid, p_shift_id uuid)
returns table (
  job_id uuid, job_type text, type text, size text, quantity numeric,
  container_number text, carton_count int, sku_count int, notes text,
  status text, started_at timestamptz, finalised_at timestamptz, pauses jsonb,
  crew jsonb, ncr jsonb, actual_minutes int, time_discard_reason text
)
language plpgsql security definer as $$
declare v_staff_id uuid;
begin
  v_staff_id := current_staff_id(p_token);
  if v_staff_id is null then raise exception 'Invalid or expired session'; end if;

  return query
    select j.id, j.job_type, j.type, j.size, j.quantity,
      j.container_number, j.carton_count, j.sku_count, j.notes,
      j.status, j.started_at, j.finalised_at, j.pauses,
      coalesce((
        select jsonb_agg(jsonb_build_object('staff_id', jc.staff_id, 'full_name', p.full_name, 'participation_pct', jc.participation_pct))
        from job_crew jc join profiles p on p.id = jc.staff_id
        where jc.job_id = j.id
      ), '[]'::jsonb),
      coalesce((
        select jsonb_agg(jsonb_build_object('id', n.id, 'issues', n.issues, 'created_at', n.created_at) order by n.created_at)
        from ncr_reports n where n.job_id = j.id
      ), '[]'::jsonb),
      j.actual_minutes, j.time_discard_reason
    from jobs j
    where j.shift_id = p_shift_id
    order by j.created_at;
end;
$$;

revoke all on function get_jobs_for_shift(uuid, uuid) from public;
grant execute on function get_jobs_for_shift(uuid, uuid) to anon, authenticated;
