-- The migration role must be able to prune history across cron job owners.
select cron.schedule(
  'studioflow-cron-run-history-retention',
  '0 5 * * *',
  $job$
    delete from cron.job_run_details
    where end_time is not null
      and (
        (status = 'succeeded' and end_time < now() - interval '14 days')
        or (status = 'failed' and end_time < now() - interval '30 days')
      );
  $job$
);
