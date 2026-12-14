-- Embedded timer members also check visibility through their parent session.
-- Materialize the caller's active studio sets once per scan instead of running
-- correlated membership functions for each session and membership row.
alter policy review_timer_sessions_read on public.review_timer_sessions
using (
  (user_id = (select auth.uid()) and studio_id in (
    select m.studio_id from public.studio_members m
    where m.user_id = (select auth.uid()) and m.is_active
  ))
  or studio_id in (
    select m.studio_id from public.studio_members m
    where m.user_id = (select auth.uid()) and m.is_active and m.system_role = 'admin'
  )
);
