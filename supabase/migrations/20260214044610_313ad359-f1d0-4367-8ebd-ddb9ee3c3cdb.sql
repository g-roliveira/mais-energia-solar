SELECT cron.unschedule(5)
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobid = 5);