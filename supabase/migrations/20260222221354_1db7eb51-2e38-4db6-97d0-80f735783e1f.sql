
-- FIX: as 3 tabelas abaixo foram criadas out-of-band em produção (nenhuma
-- migration do set as cria); o ALTER TABLE ENABLE RLS exige que existam.
CREATE TABLE IF NOT EXISTS public.projeto_proposta_counters (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  entity text NOT NULL,
  next_value bigint NOT NULL DEFAULT 1,
  last_value bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_projeto_proposta_counters_entity UNIQUE (tenant_id, entity)
);

CREATE TABLE IF NOT EXISTS public.smtp_settings (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  host text,
  port integer,
  username text,
  senha text,
  from_email text,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Habilitar RLS nas 3 tabelas que estavam sem (pré-existente, não causado pela migração anterior)
ALTER TABLE public.projeto_proposta_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smtp_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_counters ENABLE ROW LEVEL SECURITY;

-- Policies para tenant_counters (dados internos por tenant)
CREATE POLICY "tenant_own_counters" ON public.tenant_counters
  FOR ALL USING (tenant_id = (SELECT p.tenant_id FROM profiles p WHERE p.user_id = auth.uid()));

-- Policies para smtp_settings (config por tenant)
CREATE POLICY "tenant_own_smtp" ON public.smtp_settings
  FOR ALL USING (tenant_id = (SELECT p.tenant_id FROM profiles p WHERE p.user_id = auth.uid()));

-- Policies para projeto_proposta_counters (contadores por tenant)
CREATE POLICY "tenant_own_counters" ON public.projeto_proposta_counters
  FOR ALL USING (tenant_id = (SELECT p.tenant_id FROM profiles p WHERE p.user_id = auth.uid()));
