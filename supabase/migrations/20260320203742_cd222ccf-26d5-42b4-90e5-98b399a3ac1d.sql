-- Add max_ucs_monitored limit to all plans
-- FIX: os plan_id originais são os ids de PRODUÇÃO (out-of-band); localmente os
-- plans são seedados com ids aleatórios (20260209133011) mas mesmos codes.
-- Resolve por code (chave natural) — mesmo resultado em produção e local.
INSERT INTO plan_limits (plan_id, limit_key, limit_value)
SELECT p.id, l.limit_key, l.limit_value
FROM (VALUES
  ('free', 'max_ucs_monitored', 0),   -- FREE
  ('starter', 'max_ucs_monitored', 5),   -- STARTER
  ('pro', 'max_ucs_monitored', 20),  -- PRO
  ('enterprise', 'max_ucs_monitored', 100) -- ENTERPRISE
) l(plan_code, limit_key, limit_value)
JOIN public.plans p ON p.code = l.plan_code;
