begin;
select plan(4);

select is(
  (select schedule from cron.job
    where jobname = 'studioflow-cron-run-history-retention' and active and database = current_database()),
  '0 5 * * *',
  'run history cleanup is scheduled daily in this database'
);

insert into cron.job_run_details (runid, username, status, start_time, end_time)
values
  (-250141251, current_user, 'succeeded', now() - interval '40 days', now() - interval '14 days 1 second'),
  (-250141252, current_user, 'succeeded', now() - interval '40 days', now() - interval '14 days'),
  (-250141253, 'authenticated', 'failed', now() - interval '40 days', now() - interval '30 days 1 second'),
  (-250141254, 'authenticated', 'failed', now() - interval '40 days', now() - interval '30 days'),
  (-250141255, current_user, 'running', now() - interval '40 days', null),
  (-250141256, current_user, 'starting', now() - interval '40 days', null),
  (-250141257, current_user, 'failed', now() - interval '40 days', null),
  (-250141258, current_user, 'succeeded', now() - interval '40 days', now() - interval '1 day'),
  (-250141259, current_user, 'failed', now() - interval '45 days', now() - interval '20 days');

-- Execute the actual scheduled SQL as its owner. The rollback restores other history.
select lives_ok(
  (select command from cron.job
    where jobname = 'studioflow-cron-run-history-retention' and username = current_user),
  'the scheduled owner can prune history'
);

select is(
  (select count(*) from cron.job_run_details where runid in (-250141251, -250141253)),
  0::bigint,
  'expired successes and failures are removed across job owners'
);

select is(
  (select count(*) from cron.job_run_details where runid in
    (-250141252, -250141254, -250141255, -250141256, -250141257, -250141258, -250141259)),
  7::bigint,
  'unfinished, fresh and exact-boundary runs are preserved'
);

select * from finish();
rollback;
