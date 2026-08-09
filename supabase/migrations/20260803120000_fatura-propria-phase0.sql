-- ================================================================
-- FATURA PRÓPRIA — FASE 0: colunas de suporte
-- 1) gd_groups.regra_gd — regime Lei 14.300 da usina geradora
-- 2) gd_monthly_allocations.credito_* — valor do crédito persistido
-- 3) fio_b_escalonamento — seed do tenant real (Fio B unificado)
-- ================================================================

-- ── 1. gd_groups.regra_gd ─────────────────────────────────────────
ALTER TABLE public.gd_groups
  ADD COLUMN IF NOT EXISTS regra_gd text NOT NULL DEFAULT 'GD_II'
  CHECK (regra_gd IN ('GD_I', 'GD_II', 'GD_III'));

COMMENT ON COLUMN public.gd_groups.regra_gd IS
  'Regime de compensação da usina (Lei 14.300): GD_I = integral até 2045 (solicitação até 07/01/2023), GD_II = Fio B escalonado, GD_III = >500kW';

-- Margem do operador sobre o crédito repassado ao cliente (20 = retém 20%)
ALTER TABLE public.gd_groups
  ADD COLUMN IF NOT EXISTS fatura_propria_margem_percent numeric(5,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.gd_groups.fatura_propria_margem_percent IS
  'Margem do operador na fatura própria (% do crédito retido). Repassado = crédito × (1 − margem/100)';

-- ── 1b. recebimentos.origem (origem da cobrança) ──────────────────
ALTER TABLE public.recebimentos
  ADD COLUMN IF NOT EXISTS origem text;

COMMENT ON COLUMN public.recebimentos.origem IS
  'Origem da cobrança: fatura_propria, venda, etc.';

-- ── 2. gd_monthly_allocations.credito_* ───────────────────────────
ALTER TABLE public.gd_monthly_allocations
  ADD COLUMN IF NOT EXISTS credito_valor_kwh numeric(10,6),
  ADD COLUMN IF NOT EXISTS credito_valor_total numeric(12,2),
  ADD COLUMN IF NOT EXISTS credito_repassado numeric(12,2),
  ADD COLUMN IF NOT EXISTS credito_breakdown jsonb;

COMMENT ON COLUMN public.gd_monthly_allocations.credito_valor_kwh IS
  'Valor do crédito R$/kWh calculado via calcGrupoB (regime da usina)';
COMMENT ON COLUMN public.gd_monthly_allocations.credito_breakdown IS
  'Detalhe do cálculo: te, fio_b_compensado, fio_b_percent_cobrado, margem_percent, regra_gd';

-- ── 3. Seed fio_b_escalonamento do tenant real (idempotente) ──────
-- Tenant principal (AGENTS.md): 17de8315-2e2f-4a79-8751-e5d507d69a41
-- Valores oficiais Lei 14.300: 2023=15% ... 2028=90% do Fio B NÃO compensado.
INSERT INTO public.fio_b_escalonamento (tenant_id, ano, percentual_nao_compensado)
SELECT '17de8315-2e2f-4a79-8751-e5d507d69a41', ano, pct
FROM (VALUES
  (2023, 15), (2024, 30), (2025, 45),
  (2026, 60), (2027, 75), (2028, 90)
) AS v(ano, pct)
ON CONFLICT (ano, tenant_id) DO NOTHING;
