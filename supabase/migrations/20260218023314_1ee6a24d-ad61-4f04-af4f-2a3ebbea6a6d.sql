
-- FIX: bootstrap cadeia de produção ausente localmente — funil "Comercial"
-- (9b5cbcf3) → etapa "Prospecção" (686ea5dd) → deal "Bruno Martins" (f83f5700).
-- O INSERT abaixo grava deal_pipeline_stages SEM tenant_id; o trigger
-- trg_resolve_deal_pipeline_stages_tenant resolve via deals (P0402 se não
-- achar) — logo o deal e seus pais (pipelines/pipeline_stages) precisam existir.
INSERT INTO public.pipelines (id, tenant_id, name, version, is_active, created_at)
SELECT '9b5cbcf3-a101-4950-b699-778e2e1219e6',
       '00000000-0000-0000-0000-000000000001',
       'Comercial', 1, true, now()
WHERE NOT EXISTS (SELECT 1 FROM public.pipelines WHERE id = '9b5cbcf3-a101-4950-b699-778e2e1219e6');

INSERT INTO public.pipeline_stages (id, tenant_id, pipeline_id, name, position, probability, is_closed, is_won)
SELECT '686ea5dd-d0bb-4038-826b-7c7ac74455fb',
       '00000000-0000-0000-0000-000000000001',
       '9b5cbcf3-a101-4950-b699-778e2e1219e6',
       'Prospecção', 0, 10, false, false
WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_stages WHERE id = '686ea5dd-d0bb-4038-826b-7c7ac74455fb');

-- Cliente pai do deal (FK deals.customer_id → clientes). A migration
-- 20260222221311 torna customer_id NOT NULL e owner_id FK → consultores;
-- o consultor "Bruno Martins" (d1e2c3d4-...) é criado em 20260222221311
-- (tabela consultores também out-of-band). owner_id fica sem FK até lá.
INSERT INTO public.clientes (id, tenant_id, nome, telefone, ativo)
SELECT 'c1c2c3d4-0000-4000-8000-000000000001',
       '00000000-0000-0000-0000-000000000001',
       'Bruno Martins', '00000000000', true
WHERE NOT EXISTS (SELECT 1 FROM public.clientes WHERE id = 'c1c2c3d4-0000-4000-8000-000000000001');

INSERT INTO public.deals (id, tenant_id, pipeline_id, stage_id, customer_id, owner_id, title, value, status, created_at, updated_at)
SELECT 'f83f5700-0914-4938-87f9-cc4ffe65dfe5',
       '00000000-0000-0000-0000-000000000001',
       '9b5cbcf3-a101-4950-b699-778e2e1219e6',
       '686ea5dd-d0bb-4038-826b-7c7ac74455fb',
       'c1c2c3d4-0000-4000-8000-000000000001',
       'd1e2c3d4-0000-4000-8000-000000000001',
       'Bruno Martins', 0, 'open', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM public.deals WHERE id = 'f83f5700-0914-4938-87f9-cc4ffe65dfe5');

-- FIX: funil "Vendedor" (54f3559c) desativado — criado out-of-band em produção;
-- migrations posteriores (ex.: 20260402021718) inserem etapas para ele com
-- tenant_id LOCAL. Bootstrap antecipado com is_active=false (estado final de prod).
INSERT INTO public.pipelines (id, tenant_id, name, version, is_active, created_at)
SELECT '54f3559c-b38e-4aa3-beaa-e773cbecb4e0',
       '00000000-0000-0000-0000-000000000001',
       'Vendedor', 1, false, now()
WHERE NOT EXISTS (SELECT 1 FROM public.pipelines WHERE id = '54f3559c-b38e-4aa3-beaa-e773cbecb4e0');

-- Fix: Add "Bruno Martins" deal to Comercial pipeline (Prospecção stage)
INSERT INTO deal_pipeline_stages (deal_id, pipeline_id, stage_id)
SELECT 'f83f5700-0914-4938-87f9-cc4ffe65dfe5', '9b5cbcf3-a101-4950-b699-778e2e1219e6', '686ea5dd-d0bb-4038-826b-7c7ac74455fb'
WHERE NOT EXISTS (
  SELECT 1 FROM deal_pipeline_stages 
  WHERE deal_id = 'f83f5700-0914-4938-87f9-cc4ffe65dfe5' 
  AND pipeline_id = '9b5cbcf3-a101-4950-b699-778e2e1219e6'
);
