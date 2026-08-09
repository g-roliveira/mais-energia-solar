# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Documentos mestres — LEIA ANTES DE CODAR

- **`AGENTS.md`** — regras mestre do projeto (v4.0). Contém Regras Bloqueantes (RB-59 a RB-75), anti-padrões (AP-30 a AP-34) e decisões arquiteturais (DA-43 a DA-47) da **migração SolarMarket**. Qualquer tarefa relacionada a migração SM exige ler as seções de migração e referenciar as RBs no commit (`ref: RB-XX`). Regras v3.13 (RB-01 a RB-58) estão mantidas mas elididas do arquivo — tratar como vigentes.
- **`docs/architecture/`** — base de conhecimento arquitetural. Obrigatório para trabalho em banco/edge functions: `01_SOURCE_OF_TRUTH.md` (arquitetura, trade-offs, decisões), `07_IMMUTABLE_RULES.md` (regras R01-R12, enforcement em code review), `02_ADR.md`, `05_RUNBOOK.md`, `06_TECH_DEBT.md`.
- `.claude/skills/supabase` — skill de Supabase (symlink para `.agents/skills/supabase`). Usar em qualquer tarefa Supabase; verifica docs atuais antes de implementar.

## Comandos

```sh
npm run dev          # Vite dev server, porta 8080
npm run build        # Build produção
npm run lint         # ESLint
npm run test         # Vitest (run único)
npm run test:watch   # Vitest watch
npx vitest run src/lib/foo.test.ts   # teste único
npm run audit:brand  # verifica resquícios de marca antiga (solarz/gdash)
npm run audit:width  # verifica max-w restritivo em páginas admin
```

- Testes: Vitest + jsdom, globals, setup em `src/test/setup.ts`, padrão `src/**/*.{test,spec}.{ts,tsx}`.
- Alias `@` → `src` (vite + vitest).
- Supabase: `supabase/config.toml`; edge functions em `supabase/functions/` (161), migrations em `supabase/migrations/` (1200+), scripts de checagem em `supabase/scripts/` (`check-functions-clean.sh`, `check-imports-pinned.sh`).
- Env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (anon), `VITE_SUPABASE_PROJECT_ID`, `VITE_PUBLIC_URL` (ver `.env.example`).

## Arquitetura

**Monolito Supabase**: SPA React 18 + Vite + TypeScript + Tailwind + shadcn/ui + TanStack Query + Supabase (PostgREST + Edge Functions Deno + Realtime + Storage + pg_cron + PgBouncer), um único Postgres (~140 tabelas, 100% RLS).

- **Multi-tenancy shared-schema**: toda linha transacional tem `tenant_id NOT NULL`; RLS filtra via `get_user_tenant_id()`; storage prefixado `{tenant_id}/`; edge functions validam tenant via JWT ou parâmetro explícito. Ver R01.
- **Frontend como camada de dados**: queries diretas ao banco via SDK (PostgREST + RLS), sem API layer. Edge functions para o que exige `service_role`.
- **Async**: pg_cron + advisory locks; filas em tabelas (`wa_webhook_events` entrada, `wa_outbox` saída, `dead_letter_queue` retries).
- **Dual funnel (decisão arquitetural, NÃO unificar)**: `pipelines`/`pipeline_stages` = mundo comercial (deals/kanban comercial); `projeto_funis`/`projeto_etapas` = mundo execução (projetos/kanban instalação). Cada pipeline tem espelho em projeto_funis.

### Estrutura src/

- `src/pages/` — páginas por portal: `Admin.tsx`, `VendedorPortal.tsx`, `SuperAdmin.tsx`, `ConsultorDashboard.tsx`, `PropostaPublica.tsx`, `UCPublica.tsx`, etc. (arquivos grandes — 30-50KB).
- `src/hooks/` — hooks por recurso (`use*`, TanStack Query). 100+.
- `src/lib/` — lógica de negócio pura: `expressionEngine.ts`, `variablesCatalog.ts` (160KB, catálogo de variáveis), `resolveProposalVariables.ts`, `formatters.ts`, `migrationFormatters.ts` (formatação BR obrigatória da migração SM), `sentry.ts`, `offlineDb.ts`.
- `src/services/` — serviços por domínio (billing, energia, monitoring, integrações, invoice...).
- `src/domain/proposal/` — domínio de propostas.
- `src/components/`, `src/contexts/`, `src/integrations/`, `src/config/`, `src/utils/`, `src/types/`.
- PWA: `src/sw.ts` (injectManifest), `vite-plugin-pwa`, rota inicial `/consultor/dashboard`.

## Regras imutáveis (docs/architecture/07_IMMUTABLE_RULES.md, R01-R12)

As críticas para trabalho diário:

- **R01**: isolamento multi-tenant é sagrado. Tabela nova exige `tenant_id NOT NULL` + RLS; frontend nunca monta filtro de tenant manualmente.
- **R02**: roles vivem só em `user_roles` (nunca em profiles/auth.users/localStorage); checagens via SECURITY DEFINER (`is_admin()`, `has_role()`).
- **R03**: `audit_logs` e `super_admin_actions` são imutáveis — nunca UPDATE/DELETE, nunca INSERT direto (só via trigger com `app.audit_trigger_active`).
- **R04**: nunca polling + Realtime na mesma query (escolher um; debounce 500ms).
- **R05**: edge functions validam status do tenant antes de processar (`tenant_is_active()`); inativos → 403 / skip silencioso.
- **R08**: migrations nunca destrutivas sem verificação de dados + documentação em docs/architecture.
- **R09**: `service_role` exclusivo de edge functions — nunca no frontend.
- **R10**: sem `select("*")` em queries novas; paths quentes exigem colunas explícitas.
- **R11**: dados sensíveis (senha, CPF/CNPJ, conteúdo WhatsApp, financeiro) nunca em logs.
- **R12**: checklist obrigatório antes de criar tabela (tenant_id, RLS, índices, `check_tenant_limit`, audit trigger).

## Migração SolarMarket (resumo — detalhes em AGENTS.md RB-59 a RB-75)

- Ordem obrigatória de 5 fases: sm-import (staging 6 tabelas `sm_*_raw`) → sm-criar-pipeline-auto (pipelines + espelho projeto_funis) → sm-promote (clientes/projetos/propostas) → sm-enrich-versoes (valor/potência/kit/UCs) → sm-promote-custom-fields. Nunca pular etapas.
- Cadeia obrigatória: cliente → projeto → **deal** (obrigatório) → vínculos funil/etapa → `external_entity_links` (SSOT de idempotência).
- UI sempre chama `sm-migrate-chunk` (chunks de 25; nunca chamar sm-promote direto — memory crash).
- Formatação BR nativa obrigatória via `src/lib/migrationFormatters.ts`; `split_part(_sm_proposal_id, ':', 1)` em JOINs (formato "proposta_id:projeto_id").
- Dry-run obrigatório antes de migração em produção.

## Convenções

- Stack principal de UI: shadcn/ui (Radix) + Tailwind + lucide-react; componentes UI em `src/components/ui/`.
- Formulários: react-hook-form + zod.
- Arquivos e páginas grandes são a norma (monólito); não fragmentar sem necessidade.
- Idioma do código: identificadores em português (entidades de domínio, RPCs, funções SQL). Mensagens de UI em pt-BR.
