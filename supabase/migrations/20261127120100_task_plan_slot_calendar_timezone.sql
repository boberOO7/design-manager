-- A planned slot is created in the viewer's Calendar timezone. Its absolute
-- interval can span two Kyiv dates even when it fits inside one visible day.
alter table public.task_plan_slots
  drop constraint task_plan_slots_bounds,
  add constraint task_plan_slots_bounds check (
    isfinite(starts_at) and isfinite(ends_at) and starts_at < ends_at
    and extract(second from starts_at) = 0 and extract(second from ends_at) = 0
  );
