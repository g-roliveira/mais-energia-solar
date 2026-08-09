-- FATURA PRÓPRIA — tabelas principais (Fase 2)

-- 1. faturas_proprias
CREATE TABLE public.faturas_proprias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT current_tenant_id() REFERENCES public.tenants(id) ON DELETE CASCADE,
  uc_id uuid NOT NULL REFERENCES public.units_consumidoras(id) ON DELETE CASCADE,
  cliente_id uuid REFERENCES public.clientes(id),
  reference_month int NOT NULL CHECK (reference_month BETWEEN 1 AND 12),
  reference_year int NOT NULL CHECK (reference_year BETWEEN 2000 AND 2100),
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','emitida','paga','cancelada')),
  fatura_sem_desconto numeric(12,2) NOT NULL DEFAULT 0,
  fatura_com_desconto numeric(12,2) NOT NULL DEFAULT 0,
  economia_total numeric(12,2) NOT NULL DEFAULT 0,
  economia_percentual numeric(5,2) NOT NULL DEFAULT 0,
  margem_operador numeric(12,2) NOT NULL DEFAULT 0,
  coelba_invoice_id uuid REFERENCES public.unit_invoices(id),
  recebimento_id uuid REFERENCES public.recebimentos(id),
  pdf_file_url text,
  issued_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, uc_id, reference_month, reference_year)
);

ALTER TABLE public.faturas_proprias ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fatura_propria_tenant_select" ON public.faturas_proprias FOR SELECT USING (tenant_id = current_tenant_id());
CREATE POLICY "fatura_propria_tenant_insert" ON public.faturas_proprias FOR INSERT WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY "fatura_propria_tenant_update" ON public.faturas_proprias FOR UPDATE USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY "fatura_propria_tenant_delete" ON public.faturas_proprias FOR DELETE USING (tenant_id = current_tenant_id());
CREATE INDEX idx_fatura_propria_tenant ON public.faturas_proprias(tenant_id);
CREATE INDEX idx_fatura_propria_tenant_uc ON public.faturas_proprias(tenant_id, uc_id);
CREATE INDEX idx_fatura_propria_tenant_periodo ON public.faturas_proprias(tenant_id, reference_year, reference_month);
CREATE INDEX idx_fatura_propria_cliente ON public.faturas_proprias(cliente_id);
CREATE INDEX idx_fatura_propria_coelba_invoice ON public.faturas_proprias(coelba_invoice_id);
CREATE INDEX idx_fatura_propria_recebimento ON public.faturas_proprias(recebimento_id);

CREATE TRIGGER trg_fatura_propria_updated_at BEFORE UPDATE ON public.faturas_proprias FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- 2. fatura_propria_line_items
CREATE TABLE public.fatura_propria_line_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT current_tenant_id() REFERENCES public.tenants(id) ON DELETE CASCADE,
  fatura_propria_id uuid NOT NULL REFERENCES public.faturas_proprias(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('consumo_te','consumo_tusd','credito_usina','bandeira','iluminacao_publica','custo_disponibilidade','outros_encargos')),
  label text NOT NULL,
  usina_id uuid REFERENCES public.gd_groups(id),
  regra_gd text,
  valor_unitario numeric(12,4) NOT NULL DEFAULT 0,
  quantidade numeric(12,2) NOT NULL DEFAULT 0,
  valor_total numeric(12,2) NOT NULL DEFAULT 0,
  ordem int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.fatura_propria_line_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fpl_item_tenant_select" ON public.fatura_propria_line_items FOR SELECT USING (tenant_id = current_tenant_id());
CREATE POLICY "fpl_item_tenant_insert" ON public.fatura_propria_line_items FOR INSERT WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY "fpl_item_tenant_update" ON public.fatura_propria_line_items FOR UPDATE USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY "fpl_item_tenant_delete" ON public.fatura_propria_line_items FOR DELETE USING (tenant_id = current_tenant_id());
CREATE INDEX idx_fpl_item_tenant ON public.fatura_propria_line_items(tenant_id);
CREATE INDEX idx_fpl_item_fatura ON public.fatura_propria_line_items(fatura_propria_id);

-- 3. fatura_propria_medicoes
CREATE TABLE public.fatura_propria_medicoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT current_tenant_id() REFERENCES public.tenants(id) ON DELETE CASCADE,
  fatura_propria_id uuid NOT NULL REFERENCES public.faturas_proprias(id) ON DELETE CASCADE,
  label text NOT NULL,
  leitura_anterior numeric(10,1),
  leitura_atual numeric(10,1),
  constante int DEFAULT 1,
  dias int,
  consumo_registrado numeric(10,1),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.fatura_propria_medicoes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fpm_tenant_select" ON public.fatura_propria_medicoes FOR SELECT USING (tenant_id = current_tenant_id());
CREATE POLICY "fpm_tenant_insert" ON public.fatura_propria_medicoes FOR INSERT WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY "fpm_tenant_update" ON public.fatura_propria_medicoes FOR UPDATE USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY "fpm_tenant_delete" ON public.fatura_propria_medicoes FOR DELETE USING (tenant_id = current_tenant_id());
CREATE INDEX idx_fpm_tenant ON public.fatura_propria_medicoes(tenant_id);
CREATE INDEX idx_fpm_fatura ON public.fatura_propria_medicoes(fatura_propria_id);

-- 4. fatura_propria_allocation_runs (auditoria)
CREATE TABLE public.fatura_propria_allocation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT current_tenant_id() REFERENCES public.tenants(id) ON DELETE CASCADE,
  reference_year int NOT NULL,
  reference_month int NOT NULL,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','failed')),
  total_ucs int NOT NULL DEFAULT 0,
  total_emitidas int NOT NULL DEFAULT 0,
  total_erros int NOT NULL DEFAULT 0,
  resumo jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  triggered_by uuid REFERENCES auth.users(id),
  notes text
);

ALTER TABLE public.fatura_propria_allocation_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "fpar_tenant_select" ON public.fatura_propria_allocation_runs FOR SELECT USING (tenant_id = current_tenant_id());
CREATE POLICY "fpar_tenant_insert" ON public.fatura_propria_allocation_runs FOR INSERT WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY "fpar_tenant_update" ON public.fatura_propria_allocation_runs FOR UPDATE USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY "fpar_tenant_delete" ON public.fatura_propria_allocation_runs FOR DELETE USING (tenant_id = current_tenant_id());
CREATE INDEX idx_fpar_tenant ON public.fatura_propria_allocation_runs(tenant_id);
CREATE INDEX idx_fpar_tenant_periodo ON public.fatura_propria_allocation_runs(tenant_id, reference_year, reference_month);

-- 5. Link reverso cobrança → fatura própria
ALTER TABLE public.recebimentos
  ADD COLUMN IF NOT EXISTS fatura_propria_id uuid REFERENCES public.faturas_proprias(id);
CREATE INDEX IF NOT EXISTS idx_recebimentos_fatura_propria ON public.recebimentos(fatura_propria_id);
