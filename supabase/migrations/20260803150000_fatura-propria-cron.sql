-- ================================================================
-- FATURA PRÓPRIA — cron mensal (geração no dia 5 às 08:00)
-- Gera faturas do MÊS ANTERIOR com create_recebimento=true
-- e notificação WhatsApp habilitada.
--
-- Padrão copiado de:
--   supabase/migrations/20260410232557_d354a9a8-1e3f-428f-ad4c-f0d45c15d23b.sql
--   (cron.schedule + net.http_post com current_setting app.settings.*)
-- Idempotência (unschedule antes de schedule):
--   supabase/migrations/20260423214129_1dafe86b-4d25-4027-9742-d3e156bc5026.sql
-- ================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Remove job antigo se existir (idempotente)
SELECT cron.unschedule('generate-fatura-propria-monthly')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'generate-fatura-propria-monthly');

SELECT cron.schedule(
  'generate-fatura-propria-monthly',
  '0 8 5 * *',
  $$
  SELECT net.http_post(
    url := current_setting('app.settings.supabase_url') || '/functions/v1/generate-fatura-propria',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || current_setting('app.settings.service_role_key')
    ),
    body := jsonb_build_object(
      'reference_month', extract(month from (now() - interval '1 month'))::int,
      'reference_year', extract(year from (now() - interval '1 month'))::int,
      'create_recebimento', true,
      'notify_whatsapp', true
    )
  ) AS request_id;
  $$
);
