-- Foundation part 2: tables that were manually created in the original project
-- Runs after the first foundation migration but before migrations that reference these tables

-- Enum types (not created in foundation part 1)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'atividade_tipo') THEN
    CREATE TYPE public.atividade_tipo AS ENUM (
      'ligacao', 'whatsapp', 'email', 'reuniao', 'visita',
      'proposta', 'negociacao', 'anotacao', 'status_change'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'checklist_cliente_status') THEN
    CREATE TYPE public.checklist_cliente_status AS ENUM (
      'pendente', 'em_preenchimento', 'enviado', 'em_revisao', 'aprovado', 'reprovado'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'checklist_instalador_status') THEN
    CREATE TYPE public.checklist_instalador_status AS ENUM (
      'agendado', 'em_execucao', 'pausado', 'pendente_correcao', 'finalizado', 'cancelado'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'checklist_instalador_fase') THEN
    CREATE TYPE public.checklist_instalador_fase AS ENUM (
      'pre_instalacao', 'instalacao_estrutura', 'instalacao_modulos',
      'instalacao_eletrica', 'comissionamento', 'pos_instalacao'
    );
  END IF;
END $$;

-- profiles table (tenant_id added later by multi-tenant migration)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  nome text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'pendente',
  cargo_solicitado text,
  avatar_url text,
  telefone text,
  settings jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'update_profiles_updated_at'
  ) THEN
    CREATE TRIGGER update_profiles_updated_at
      BEFORE UPDATE ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

-- simulacoes table (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.simulacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  cidade text,
  co2_evitado_kg numeric,
  concessionaria text,
  consumo_kwh numeric,
  economia_anual numeric,
  economia_mensal numeric,
  estado text,
  geracao_mensal_estimada numeric,
  investimento_estimado numeric,
  irradiacao_usada numeric,
  irradiance_dataset_code text,
  irradiance_distance_km numeric,
  irradiance_method text,
  irradiance_point_id integer,
  irradiance_source_lat numeric,
  irradiance_source_lon numeric,
  irradiance_units text,
  irradiance_version_id uuid,
  payback_meses numeric,
  potencia_recomendada_kwp numeric,
  tarifa_kwh_usada numeric,
  tipo_conta text,
  tipo_telhado text,
  valor_conta numeric,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.simulacoes ENABLE ROW LEVEL SECURITY;

-- audit_logs table (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tabela text NOT NULL,
  registro_id uuid,
  acao text NOT NULL,
  dados_anteriores jsonb,
  dados_novos jsonb,
  user_id uuid,
  user_email text,
  ip_address text,
  user_agent text,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- projetos table (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.projetos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  vendedor_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.projetos ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'update_projetos_updated_at'
  ) THEN
    CREATE TRIGGER update_projetos_updated_at
      BEFORE UPDATE ON public.projetos
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

-- lead_atividades table (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.lead_atividades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  tipo public.atividade_tipo NOT NULL,
  descricao text NOT NULL,
  data_agendada timestamp with time zone,
  concluido boolean DEFAULT false,
  created_by uuid,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.lead_atividades ENABLE ROW LEVEL SECURITY;

-- checklist_templates (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.checklist_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL,
  descricao text,
  tipo text NOT NULL,
  ativo boolean NOT NULL DEFAULT true,
  ordem integer,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.checklist_templates ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'update_checklist_templates_updated_at'
  ) THEN
    CREATE TRIGGER update_checklist_templates_updated_at
      BEFORE UPDATE ON public.checklist_templates
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

-- checklist_template_items (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.checklist_template_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES public.checklist_templates(id) ON DELETE CASCADE,
  campo text NOT NULL,
  etapa text NOT NULL,
  tipo_campo text NOT NULL,
  obrigatorio boolean DEFAULT false,
  opcoes jsonb DEFAULT '[]'::jsonb,
  ordem integer,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.checklist_template_items ENABLE ROW LEVEL SECURITY;

-- checklists_cliente (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.checklists_cliente (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid REFERENCES public.checklist_templates(id) ON DELETE SET NULL,
  projeto_id uuid REFERENCES public.projetos(id) ON DELETE SET NULL,
  cliente_id uuid REFERENCES public.clientes(id) ON DELETE SET NULL,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  consultor_id uuid,
  status public.checklist_cliente_status NOT NULL DEFAULT 'pendente',
  data_envio timestamp with time zone,
  data_revisao timestamp with time zone,
  motivo_reprovacao text,
  observacoes_cliente text,
  observacoes_internas text,
  revisor_id uuid,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.checklists_cliente ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'update_checklists_cliente_updated_at'
  ) THEN
    CREATE TRIGGER update_checklists_cliente_updated_at
      BEFORE UPDATE ON public.checklists_cliente
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

-- checklists_instalador (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.checklists_instalador (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid REFERENCES public.checklist_templates(id) ON DELETE SET NULL,
  projeto_id uuid NOT NULL REFERENCES public.projetos(id) ON DELETE CASCADE,
  cliente_id uuid REFERENCES public.clientes(id) ON DELETE SET NULL,
  instalador_id uuid NOT NULL,
  status public.checklist_instalador_status NOT NULL DEFAULT 'agendado',
  fase_atual public.checklist_instalador_fase,
  data_agendada timestamp with time zone,
  data_inicio timestamp with time zone,
  data_fim timestamp with time zone,
  endereco text,
  bairro text,
  cidade text,
  supervisor_id uuid,
  observacoes text,
  pendencias text,
  assinatura_cliente_url text,
  assinatura_instalador_url text,
  created_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.checklists_instalador ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'update_checklists_instalador_updated_at'
  ) THEN
    CREATE TRIGGER update_checklists_instalador_updated_at
      BEFORE UPDATE ON public.checklists_instalador
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

-- checklist_cliente_respostas (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.checklist_cliente_respostas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_id uuid NOT NULL REFERENCES public.checklists_cliente(id) ON DELETE CASCADE,
  template_item_id uuid REFERENCES public.checklist_template_items(id) ON DELETE SET NULL,
  valor text,
  valor_boolean boolean,
  valor_numerico numeric,
  etapa text,
  campo_custom text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.checklist_cliente_respostas ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'update_checklist_cliente_respostas_updated_at'
  ) THEN
    CREATE TRIGGER update_checklist_cliente_respostas_updated_at
      BEFORE UPDATE ON public.checklist_cliente_respostas
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

-- checklist_instalador_respostas (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.checklist_instalador_respostas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_id uuid NOT NULL REFERENCES public.checklists_instalador(id) ON DELETE CASCADE,
  template_item_id uuid REFERENCES public.checklist_template_items(id) ON DELETE SET NULL,
  campo text NOT NULL,
  fase public.checklist_instalador_fase NOT NULL,
  valor text,
  valor_boolean boolean,
  conforme boolean,
  observacao text,
  respondido_por uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.checklist_instalador_respostas ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'update_checklist_instalador_respostas_updated_at'
  ) THEN
    CREATE TRIGGER update_checklist_instalador_respostas_updated_at
      BEFORE UPDATE ON public.checklist_instalador_respostas
      FOR EACH ROW
      EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

-- checklist_cliente_arquivos (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.checklist_cliente_arquivos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_id uuid NOT NULL REFERENCES public.checklists_cliente(id) ON DELETE CASCADE,
  resposta_id uuid REFERENCES public.checklist_cliente_respostas(id) ON DELETE SET NULL,
  categoria text NOT NULL,
  nome_arquivo text NOT NULL,
  url text NOT NULL,
  tipo_mime text,
  tamanho_bytes integer,
  uploaded_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.checklist_cliente_arquivos ENABLE ROW LEVEL SECURITY;

-- checklist_instalador_arquivos (tenant_id added later)
CREATE TABLE IF NOT EXISTS public.checklist_instalador_arquivos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_id uuid NOT NULL REFERENCES public.checklists_instalador(id) ON DELETE CASCADE,
  resposta_id uuid REFERENCES public.checklist_instalador_respostas(id) ON DELETE SET NULL,
  categoria text NOT NULL,
  nome_arquivo text NOT NULL,
  url text NOT NULL,
  tipo_mime text,
  tamanho_bytes integer,
  fase public.checklist_instalador_fase,
  obrigatorio boolean DEFAULT false,
  uploaded_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.checklist_instalador_arquivos ENABLE ROW LEVEL SECURITY;
