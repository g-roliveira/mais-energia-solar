
-- ============================================================
-- ETAPA 2+3: Hardening deals + Limpeza FKs duplicadas
-- Pré-condições verificadas:
--   deals: 0 rows total, 0 customer_id NULL, 0 deal_num NULL
--   FKs duplicadas confirmadas via pg_constraint snapshot
-- ============================================================

-- ── ETAPA 2A: deals.customer_id SET NOT NULL ──
ALTER TABLE public.deals ALTER COLUMN customer_id SET NOT NULL;

-- ── ETAPA 2B: deals.deal_num SET NOT NULL ──
ALTER TABLE public.deals ALTER COLUMN deal_num SET NOT NULL;

-- ── ETAPA 2C: FK owner_id → consultores(id) ON DELETE RESTRICT ──
-- (não existe atualmente — verificado no snapshot)

-- FIX: tabela consultores criada out-of-band em produção; a FK abaixo e os seeds
-- de 20260403131050 a exigem. Bootstrap local + consultor "Bruno Martins"
-- (owner_id do deal bootstrapped em 20260218023314 — a FK valida linhas existentes).
CREATE TABLE IF NOT EXISTS public.consultores (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  nome text NOT NULL,
  telefone text,
  email text,
  slug text,
  codigo text,
  user_id uuid,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.consultores (id, tenant_id, nome, telefone, ativo)
SELECT 'd1e2c3d4-0000-4000-8000-000000000001',
       '00000000-0000-0000-0000-000000000001',
       'Bruno Martins', '00000000000', true
WHERE NOT EXISTS (SELECT 1 FROM public.consultores WHERE id = 'd1e2c3d4-0000-4000-8000-000000000001');

ALTER TABLE public.deals
  ADD CONSTRAINT deals_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES public.consultores(id)
  ON DELETE RESTRICT;

-- ── ETAPA 2D: Recriar FK customer_id com ON DELETE RESTRICT ──
-- Atual: deals_customer_id_fkey → FK(customer_id) REFERENCES clientes(id) [NO ACTION]
ALTER TABLE public.deals DROP CONSTRAINT deals_customer_id_fkey;
ALTER TABLE public.deals
  ADD CONSTRAINT deals_customer_id_fkey
  FOREIGN KEY (customer_id) REFERENCES public.clientes(id)
  ON DELETE RESTRICT;

-- ── ETAPA 3A: Dropar FK duplicada em projetos ──
-- MANTER: fk_projetos_cliente → RESTRICT
-- DROPAR: projetos_cliente_id_fkey → NO ACTION (redundante, menos restritiva)
ALTER TABLE public.projetos DROP CONSTRAINT projetos_cliente_id_fkey;

-- ── ETAPA 3B: Dropar FKs duplicadas em propostas_nativas ──
-- MANTER: fk_propostas_projeto → CASCADE
-- DROPAR: propostas_nativas_projeto_id_fkey → CASCADE+UPDATE (redundante)
ALTER TABLE public.propostas_nativas DROP CONSTRAINT propostas_nativas_projeto_id_fkey;

-- MANTER: fk_propostas_cliente → RESTRICT  
-- DROPAR: propostas_nativas_cliente_id_fkey → NO ACTION (redundante, menos restritiva)
ALTER TABLE public.propostas_nativas DROP CONSTRAINT propostas_nativas_cliente_id_fkey;

-- DROPAR: FK composta redundante (tenant_id, projeto_id) → projetos(tenant_id, id)
-- Já coberta por fk_propostas_projeto + trigger trg_validate_proposta_tenant
-- (IF EXISTS: constraint criada out-of-band em produção, ausente localmente)
ALTER TABLE public.propostas_nativas DROP CONSTRAINT IF EXISTS propostas_nativas_tenant_projeto_fkey;
