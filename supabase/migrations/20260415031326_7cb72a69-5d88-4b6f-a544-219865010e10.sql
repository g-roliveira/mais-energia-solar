SELECT cron.unschedule('solarmarket-auto-sync')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'solarmarket-auto-sync');