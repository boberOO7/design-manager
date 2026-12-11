-- One-time correction for the verified StudioFlow production records.
-- Run separately after applying 20261211120000_facade_productivity_accounting.sql.
begin;
set local lock_timeout = '2s';

create temporary table facade_credit_corrections (
  id uuid primary key,
  direction_id uuid not null,
  old_area numeric not null,
  corrected_area numeric not null
) on commit drop;

-- Preserve the relative shares of valid completions. The deleted duplicate
-- has already been voided and must consume zero area from the facade budget.
insert into facade_credit_corrections values
  ('c38e72e1-0a16-46c0-9efd-3042aebd6962', '436a3422-0ba5-4dd3-a0d5-3bba8113fcec', 10.74375, 71.625),
  ('e96ffebd-08c9-4526-bb70-e53e90f0ec05', '436a3422-0ba5-4dd3-a0d5-3bba8113fcec', 10.74375, 71.625),
  ('699523ad-f4f6-4655-a4b3-e2a9a20f8a1d', '288d61ba-4911-439e-9083-db2d606f6760', 6, 20);

do $$
declare
  target_studio constant uuid := 'c5a5250b-6ac6-4227-94ff-44f713b70c69';
  designer constant uuid := '9170b552-b39e-42e2-916e-211238c87d1e';
  gallant constant uuid := '6eb8d761-f277-4f68-a516-eead3d04f605';
  leo constant uuid := 'b7fdcc00-3e8f-4e85-8ab4-06c344e0c11f';
  gallant_direction constant uuid := '436a3422-0ba5-4dd3-a0d5-3bba8113fcec';
  leo_direction constant uuid := '288d61ba-4911-439e-9083-db2d606f6760';
  gallant_design constant text := 'custom_91b0d793-cfe3-4c69-9b2a-d23587823755';
  gallant_drawings constant text := 'custom_6b373c15-1a6c-4c4e-b9dd-8ec672006f4b';
  leo_design constant text := 'custom_bd45597d-1d9a-4f76-9a0c-50b14af1f465';
  voided_duplicate constant uuid := 'aea4ae8f-074e-4c77-9bd4-b5a0af2b8e0d';
  drawings_role text;
begin
  perform 1 from public.projects where id in (gallant, leo) and studio_id=target_studio order by id for update;
  if not exists(select 1 from public.project_work_directions where id=gallant_direction and project_id=gallant
    and studio_id=target_studio and kind='facade' and equivalent_area_m2=143.25)
    or not exists(select 1 from public.project_work_directions where id=leo_direction and project_id=leo
    and studio_id=target_studio and kind='facade' and equivalent_area_m2=40)
    or private.direction_role_share(gallant,gallant_design) is distinct from 1::numeric
    or private.direction_role_share(leo,leo_design) is distinct from 1::numeric
    then raise exception 'Facade scope or accounting changed'; end if;

  if not exists(select 1 from public.productivity_attributions a where a.id=voided_duplicate
    and a.studio_id=target_studio and a.project_id=gallant and a.direction_id=gallant_direction
    and a.task_stage=gallant_design and a.productivity_role='initial'
    and a.voided_at is not null and a.credited_area_m2=0)
    or (select count(*) from facade_credit_corrections c join public.productivity_attributions a on a.id=c.id
    where a.studio_id=target_studio and a.contributor_id=designer and a.direction_id=c.direction_id
      and (a.project_id,a.task_stage) in ((gallant,gallant_design),(leo,leo_design))
      and a.source_type='task' and a.productivity_role='initial' and a.voided_at is null
      and (a.completed_at at time zone 'Europe/Kyiv')::date between '2026-12-01' and '2026-12-31'
      and a.credited_area_m2 in (c.old_area,c.corrected_area)) <> 3
    or exists(select 1 from public.productivity_attributions a where a.direction_id in (gallant_direction,leo_direction)
      and a.productivity_role='initial' and a.id<>voided_duplicate
      and not exists(select 1 from facade_credit_corrections c where c.id=a.id))
    or exists(select 1 from public.productivity_attributions where project_id=gallant and task_stage=gallant_drawings)
    then raise exception 'Facade completion history changed'; end if;

  -- Serialize with edits to this employee's payroll terms.
  perform 1 from public.studio_members where studio_id=target_studio and user_id=designer for share;
  perform 1 from public.finance_settings where studio_id=target_studio for update;
  if not found then raise exception 'Studio finance settings are missing'; end if;
  if exists(select 1 from public.finance_schedules s join public.finance_schedule_history h
    on h.schedule_id=s.id and h.studio_id=s.studio_id where s.studio_id=target_studio and s.employee_id=designer
      and h.pay_method='per_m2' and h.effective_from<='2026-12-01' and (h.valid_through is null or h.valid_through>='2026-12-01'))
    then raise exception 'December has piecework payroll terms'; end if;

  select productivity_role into drawings_role from public.project_task_stage_columns
  where project_id=gallant and stage=gallant_drawings and direction_id=gallant_direction and kind='work' and deleted_at is null;
  if drawings_role is null or drawings_role not in ('visualization','final')
    or exists(select 1 from public.project_task_stage_columns where direction_id=gallant_direction
      and kind='work' and deleted_at is null and stage not in (gallant_design,gallant_drawings))
    then raise exception 'Gallant Dental facade stages changed'; end if;

  if (select array_agg(id order by id) from public.tasks where project_id=gallant and stage=gallant_drawings
    and status not in ('completed','cancelled') and include_in_productivity) is distinct from
      array['35135b57-9a3c-4c85-9bf0-dafa1f5a134e','99a58d04-6408-4664-a61d-7ba2b40cd4c8']::uuid[]
    or (select array_agg(id order by id) from public.tasks where project_id=leo and stage=leo_design
      and status not in ('completed','cancelled') and include_in_productivity) is distinct from
      array['ad3c14e3-2b76-4781-b1ec-c88e75892514']::uuid[]
    then raise exception 'The remaining facade tasks changed'; end if;

  if drawings_role='visualization' then
    -- The normal editor locks roles after work starts. This checked correction
    -- changes only the drawings stage, for which there is no completion history.
    alter table public.project_task_stage_columns disable trigger guard_stage_work_direction;
    update public.project_task_stage_columns set productivity_role='final',updated_at=now()
    where project_id=gallant and stage=gallant_drawings;
    alter table public.project_task_stage_columns enable trigger guard_stage_work_direction;
    update public.projects set stage_configuration_version=stage_configuration_version+1 where id=gallant;
  end if;

  update public.productivity_attributions a set credited_area_m2=c.corrected_area
  from facade_credit_corrections c where a.id=c.id and a.credited_area_m2=c.old_area;
end;
$$;
commit;
