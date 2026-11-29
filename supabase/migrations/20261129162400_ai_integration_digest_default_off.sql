-- Keep delivery paused until the operator explicitly enables it. The runner
-- still requires an active read grant and the recipient's opt-in.
select cron.alter_job(jobid, active := false)
from cron.job
where jobname = 'studioflow-ai-daily-digest';
