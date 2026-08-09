-- Foundation types and tables that were manually created in the original project
-- Must run before any migration that references app_role, has_role, or has_any_role

-- 1. Enum types
CREATE TYPE public.app_role AS ENUM (
  'admin',
  'gerente',
  'vendedor',
  'instalador',
  'financeiro'
);

CREATE TYPE public.atividade_tipo AS ENUM (
  'ligacao',
  'whatsapp',
  'email',
  'reuniao',
  'visita',
  'proposta',
  'negociacao',
  'anotacao',
  'status_change'
);

CREATE TYPE public.checklist_cliente_status AS ENUM (
  'pendente',
  'em_preenchimento',
  'enviado',
  'em_revisao',
  'aprovado',
  'reprovado'
);

CREATE TYPE public.checklist_instalador_status AS ENUM (
  'agendado',
  'em_execucao',
  'pausado',
  'pendente_correcao',
  'finalizado',
  'cancelado'
);

CREATE TYPE public.checklist_instalador_fase AS ENUM (
  'pre_instalacao',
  'instalacao_estrutura',
  'instalacao_modulos',
  'instalacao_eletrica',
  'comissionamento',
  'pos_instalacao'
);

-- 2. User roles table (maps users to roles)
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  role public.app_role NOT NULL,
  tenant_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  created_by uuid,
  UNIQUE (user_id, role)
);

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- 3. has_role function
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = _user_id
      AND role = _role
  )
$$;

-- 4. has_any_role function
CREATE OR REPLACE FUNCTION public.has_any_role(_user_id uuid, _roles public.app_role[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = _user_id
      AND role = ANY (_roles)
  )
$$;

-- 5. profiles table (tenant_id added later by multi-tenant migration)
CREATE TABLE public.profiles (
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

CREATE TRIGGER update_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- 6. simulacoes table (tenant_id added later)
CREATE TABLE public.simulacoes (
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

-- 7. audit_logs table (tenant_id added later)
CREATE TABLE public.audit_logs (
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

-- 8. projetos table (tenant_id added later, vendedor_id renamed to consultor_id later)
CREATE TABLE public.projetos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  vendedor_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.projetos ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER update_projetos_updated_at
  BEFORE UPDATE ON public.projetos
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- 9. lead_atividades table (tenant_id added later)
CREATE TABLE public.lead_atividades (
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

-- 10. checklist_templates (tenant_id added later)
CREATE TABLE public.checklist_templates (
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

CREATE TRIGGER update_checklist_templates_updated_at
  BEFORE UPDATE ON public.checklist_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- 11. checklist_template_items (tenant_id added later)
CREATE TABLE public.checklist_template_items (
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

-- 12. checklists_cliente (tenant_id added later)
CREATE TABLE public.checklists_cliente (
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

CREATE TRIGGER update_checklists_cliente_updated_at
  BEFORE UPDATE ON public.checklists_cliente
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- 13. checklists_instalador (tenant_id added later)
CREATE TABLE public.checklists_instalador (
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

CREATE TRIGGER update_checklists_instalador_updated_at
  BEFORE UPDATE ON public.checklists_instalador
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- 14. checklist_cliente_respostas (tenant_id added later)
CREATE TABLE public.checklist_cliente_respostas (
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

CREATE TRIGGER update_checklist_cliente_respostas_updated_at
  BEFORE UPDATE ON public.checklist_cliente_respostas
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- 15. checklist_instalador_respostas (tenant_id added later)
CREATE TABLE public.checklist_instalador_respostas (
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

CREATE TRIGGER update_checklist_instalador_respostas_updated_at
  BEFORE UPDATE ON public.checklist_instalador_respostas
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- 16. checklist_cliente_arquivos (tenant_id added later)
CREATE TABLE public.checklist_cliente_arquivos (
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

-- 17. checklist_instalador_arquivos (tenant_id added later)
CREATE TABLE public.checklist_instalador_arquivos (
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
