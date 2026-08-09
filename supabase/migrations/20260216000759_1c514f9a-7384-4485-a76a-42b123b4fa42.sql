
-- ============================================================
-- AUDIT FIX: Atualizar template solar padrão para valores 2025/2026
-- ============================================================

-- FIX: seed out-of-band de produção ausente localmente. O INSERT abaixo copia
-- tenant_id de pricing_cost_components existente (seed manual em produção) e usa
-- version_id 'bc30eb51-...' (versão de política de produção). Se o schema de
-- pricing estiver vazio, bootstrap a cadeia policy → version → component com o
-- tenant LOCAL seedado (00000000-...-0001), mantendo o version_id que a migration
-- original referencia para a FK resolver.
INSERT INTO public.pricing_policies (id, tenant_id, name, description)
SELECT 'b0a1c2d3-0000-4000-8000-000000000001',
       '00000000-0000-0000-0000-000000000001',
       'Padrão (bootstrap local)', 'Política de precificação seedada para bootstrap local'
WHERE NOT EXISTS (SELECT 1 FROM public.pricing_policies);

-- Bootstrap version as 'draft' FIRST: the immutability guard
-- (guard_cost_component_immutability, P0403) blocks cost-component inserts for
-- versions whose status is 'active'/'archived'. Components are seeded below while
-- the version is still 'draft', then the version is promoted to 'active' at the end.
INSERT INTO public.pricing_policy_versions (id, policy_id, tenant_id, version_number, status)
SELECT 'bc30eb51-6d18-4ae2-b716-746e18df1e4d',
       'b0a1c2d3-0000-4000-8000-000000000001',
       '00000000-0000-0000-0000-000000000001',
       1, 'draft'
WHERE NOT EXISTS (SELECT 1 FROM public.pricing_policy_versions);

INSERT INTO public.pricing_cost_components
  (version_id, tenant_id, category, name, calculation_strategy, parameters, display_order, is_active)
SELECT 'bc30eb51-6d18-4ae2-b716-746e18df1e4d',
       '00000000-0000-0000-0000-000000000001',
       'fix', 'Seed local (bootstrap)', 'fixed_amount', '{}'::jsonb, 0, true
WHERE NOT EXISTS (SELECT 1 FROM public.pricing_cost_components);

-- 1. Corrigir Módulos Fotovoltaicos (preço caiu significativamente)
UPDATE pricing_cost_components
SET parameters = '{"unit_cost": 950}'::jsonb,
    description = 'Painéis solares mono PERC/TOPCon — custo médio por kWp (mercado BR 2025)',
    updated_at = now()
WHERE id = 'f04c2a79-4a94-4df1-9ae3-362eead4e92e';

-- 2. Corrigir Seguro — deve escalar com potência, não valor fixo
UPDATE pricing_cost_components
SET calculation_strategy = 'cost_per_kwp',
    parameters = '{"unit_cost": 120}'::jsonb,
    description = 'Seguro de obra + garantia estendida (proporcional à potência)',
    updated_at = now()
WHERE id = '5659d3ee-a36a-4e5a-8aab-d168ecf43c33';

-- 3. Adicionar componentes faltantes (version_id e tenant_id do existente)
INSERT INTO pricing_cost_components (version_id, tenant_id, category, name, description, calculation_strategy, parameters, display_order, is_active)
VALUES
  -- Simples Nacional (principal imposto de integradoras)
  ('bc30eb51-6d18-4ae2-b716-746e18df1e4d',
   (SELECT tenant_id FROM pricing_cost_components LIMIT 1),
   'Impostos', 'Simples Nacional / PIS+COFINS',
   'Tributação sobre faturamento (Simples Nacional anexo IV ou Lucro Presumido)',
   'percentage_of_cost', '{"percentage": 8}'::jsonb, 12, true),

  -- Margem de Lucro
  ('bc30eb51-6d18-4ae2-b716-746e18df1e4d',
   (SELECT tenant_id FROM pricing_cost_components LIMIT 1),
   'Margens', 'Margem de Lucro Bruta',
   'Margem sobre custo total antes de comissões',
   'percentage_of_cost', '{"percentage": 15}'::jsonb, 13, true),

  -- Comissão do Consultor
  ('bc30eb51-6d18-4ae2-b716-746e18df1e4d',
   (SELECT tenant_id FROM pricing_cost_components LIMIT 1),
   'Margens', 'Comissão do Consultor',
   'Comissão comercial sobre valor de venda',
   'percentage_of_cost', '{"percentage": 5}'::jsonb, 14, true),

  -- Reserva Técnica / Contingência
  ('bc30eb51-6d18-4ae2-b716-746e18df1e4d',
   (SELECT tenant_id FROM pricing_cost_components LIMIT 1),
   'Administrativo', 'Reserva Técnica (Contingência)',
   'Margem de segurança para imprevistos de obra (2-3%)',
   'percentage_of_cost', '{"percentage": 2.5}'::jsonb, 15, true);

-- Promote the bootstrapped version to 'active' (matches production state) now
-- that its cost components exist. Only flips it if still 'draft', i.e. only when
-- this migration bootstrapped it — never touches a pre-existing production row.
UPDATE public.pricing_policy_versions
SET status = 'active'
WHERE id = 'bc30eb51-6d18-4ae2-b716-746e18df1e4d'
  AND status = 'draft';
