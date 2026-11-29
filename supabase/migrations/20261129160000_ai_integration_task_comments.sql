create table public.task_comments (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete restrict,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);

create index task_comments_task_created_idx
  on public.task_comments (task_id, created_at, id);

alter table public.task_comments enable row level security;
revoke all on table public.task_comments from public, anon, authenticated;
grant select, insert on table public.task_comments to authenticated;

create policy task_comments_select_authorized on public.task_comments
  for select to authenticated
  using (
    private.can_access_project(project_id)
    and exists (
      select 1 from public.tasks task
      join public.projects project on project.id = task.project_id
      where task.id = task_comments.task_id and task.project_id = task_comments.project_id
        and project.studio_id = task_comments.studio_id
    )
  );

create policy task_comments_insert_active_task on public.task_comments
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and private.can_access_project(project_id)
    and exists (
      select 1
      from public.projects project
      join public.tasks task on task.project_id = project.id
      join public.profiles profile on profile.id = (select auth.uid())
      where project.id = task_comments.project_id and project.studio_id = task_comments.studio_id
        and task.id = task_comments.task_id
        and project.archived_at is null and project.status <> 'archived'
        and profile.is_active
        and exists (
          select 1 from public.studio_members member
          where member.studio_id = project.studio_id
            and member.user_id = profile.id and member.is_active
        )
    )
  );
