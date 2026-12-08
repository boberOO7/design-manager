-- Labor reporting resolves an employee's project membership history for each
-- missing Worklog day. Support both candidate lookup and latest-event ordering.
create index project_activity_member_history_idx
  on public.project_activity (studio_id, (changes->>'member_id'), project_id, created_at desc, id desc)
  where entity_type = 'project_member';
