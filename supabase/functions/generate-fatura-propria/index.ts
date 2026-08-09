/**
 * Edge Function: generate-fatura-propria
 *
 * Gera (ou apenas calcula em preview) a FATURA PRÓPRIA do cliente a partir das
 * alocações mensais GD multi-usina (gd_monthly_allocations) e da fatura da
 * concessionária (unit_invoices) de cada UC beneficiária.
 *
 * Modelo econômico (réplica EXATA de src/lib/calcGrupoB.ts + creditPricingEngine.ts
 * — edge functions não importam src/, então o algoritmo é duplicado aqui e deve
 * permanecer em sincronia com a camada cliente):
 *   - GD_I : valor_credito_kwh = TE + TUSD(Fio B)           → compensação integral
 *   - GD_II: valor_credito_kwh = TE + Fio B × (1 − fioB%)   → Fio B escalonado
 *            (fioB% de fio_b_escalonamento do tenant; fallback 2023=15%..2028=90%,
 *             2029+ → 90% conservador)
 *   - GD_III: valor_credito_kwh = TE + Fio B + 0,40×Fio A + TFSEE + P&D
 *   - repassado_kwh = valor_credito_kwh × (1 − margem/100)
 *
 * Fluxo:
 *   1. Auth: service_role (tenant_id no body) OU JWT do usuário (profiles).
 *      Valida tenant ativo (R05).
 *   2. preview_only=true → retorna previews sem nenhuma escrita no banco.
 *   3. preview_only=false → upsert faturas_proprias (UNIQUE tenant+uc+mês+ano),
 *      substitui fatura_propria_line_items, insere fatura_propria_medicoes,
 *      registra fatura_propria_allocation_runs (running → completed|failed).
 *   4. create_recebimento=true → cria recebimentos + 1 parcela (10 dias) e
 *      vincula faturas_proprias.recebimento_id. A geração do boleto no gateway
 *      é feita posteriormente pela edge function gerar-cobranca (NÃO chamar aqui).
 *
 * Erros por UC são capturados e contabilizados (total_erros) — nunca abortam o run.
 * Logs estruturados (RB-75): console.error por erro de módulo, UM log resumo por run.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// ──────────────────────────────────────────────────────────────────────────────
// Constantes de cálculo — réplica de src/lib/calcGrupoB.ts (manter em sincronia)
// ──────────────────────────────────────────────────────────────────────────────

/** Percentual do Fio B COBRADO (não compensado) por ano — Lei 14.300/ANEEL.
 *  Compensado = 1 − cobrado. Ex: 2026 = 60% cobrado → 40% compensado. */
const GD_FIO_B_PERCENT_BY_YEAR: Record<number, number> = {
  2023: 0.15,
  2024: 0.30,
  2025: 0.45,
  2026: 0.60,
  2027: 0.75,
  2028: 0.90,
  // 2029+: nova regra — tratado em resolveFioBForYear()
};

/** Valores de bandeira tarifária (R$/kWh) — referência ANEEL.
 *  Atualizar conforme novas publicações da ANEEL. */
const BANDEIRA_RS_KWH: Record<string, number> = {
  verde: 0,
  amarela: 0.0274,
  vermelha_1: 0.04463,
  vermelha_2: 0.07877,
};

/** Custo de disponibilidade (kWh/mês mínimos) por tipo de ligação — Grupo B. */
const CUSTO_DISP_DEFAULT_KWH: Record<TipoFase, number> = {
  monofasico: 30,
  bifasico: 50,
  trifasico: 100,
};

type TipoFase = "monofasico" | "bifasico" | "trifasico";
type RegraGD = "GD_I" | "GD_II" | "GD_III";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Parsea número vindo de coluna numeric ou raw_extraction (número ou string). */
function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** % de Fio B cobrado para um ano: 2029+ retorna null (regra nova não modelada). */
function getFioBCobranca(ano: number): number | null {
  if (ano >= 2029) return null;
  return GD_FIO_B_PERCENT_BY_YEAR[ano] ?? 0.6;
}

/** Resolve o % de Fio B cobrado: override do banco (fio_b_escalonamento, em %)
 *  > tabela hardcoded. 2029+ sem override retorna null. */
function resolveFioBForYear(ano: number, overridePercent?: number | null): number | null {
  if (overridePercent != null) return overridePercent / 100;
  return getFioBCobranca(ano);
}

function detectFase(tipoLigacao?: string | null): TipoFase | null {
  if (!tipoLigacao) return null;
  const t = tipoLigacao.toLowerCase();
  if (t.includes("mono")) return "monofasico";
  if (t.includes("bi")) return "bifasico";
  if (t.includes("tri")) return "trifasico";
  return null;
}

function normalizeBandeira(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

// ──────────────────────────────────────────────────────────────────────────────
// Precificação do crédito — réplica de src/lib/creditPricingEngine.ts
// ──────────────────────────────────────────────────────────────────────────────

interface TariffComponents {
  te_kwh: number;
  tusd_fio_b_kwh: number;
  tusd_total_kwh: number;
  tusd_fio_a_kwh?: number;
  tfsee_kwh?: number;
  pnd_kwh?: number;
  custo_disp_mono?: number | null;
  custo_disp_bi?: number | null;
  custo_disp_tri?: number | null;
  origem: string;
}

interface CreditPricing {
  valorCreditoKwh: number; // R$/kWh a preço cheio (o que a Coelba abate)
  valorCreditoTotal: number; // R$ cheio
  valorRepassadoKwh: number; // R$/kWh repassado ao cliente (pós-margem)
  valorRepassado: number; // R$ que o cliente vê na fatura própria
  margemOperador: number; // R$ retido = cheio − repassado
  fioBPercentCobrado: number | null;
}

/** Precifica o crédito de uma usina para a fatura própria de um beneficiário.
 *  Réplica de priceCreditForFaturaPropria + ramos GD_I/GD_II/GD_III de calcGrupoB. */
function priceCredit(input: {
  compensatedKwh: number;
  regraGd: string;
  tariff: TariffComponents;
  ano: number;
  margemPercent: number;
  fioBPercentCobradoOverride?: number | null;
}): CreditPricing {
  const { compensatedKwh, regraGd, tariff, ano, margemPercent, fioBPercentCobradoOverride } = input;

  // Fio B: real (tusd_fio_b_kwh) ou proxy TUSD total (réplica de resolveFioB)
  const fioBKwh = tariff.tusd_fio_b_kwh > 0 ? tariff.tusd_fio_b_kwh : tariff.tusd_total_kwh;

  const fioBCobranca = resolveFioBForYear(ano, fioBPercentCobradoOverride);
  const fioBCobrancaEfetivo = fioBCobranca ?? 0.9; // fallback conservador 2029+
  const fioBCompensado = 1 - fioBCobrancaEfetivo;

  let valorCreditoKwh: number;
  if (regraGd === "GD_I") {
    // GD I: regime de compensação integral (TUSD + TE)
    valorCreditoKwh = tariff.te_kwh + fioBKwh;
  } else if (regraGd === "GD_II") {
    // GD II: TE + (1 − cobrança%) × FioB
    valorCreditoKwh = tariff.te_kwh + fioBKwh * fioBCompensado;
  } else if (regraGd === "GD_III") {
    // GD III: TE + 1.0×FioB + 0.40×FioA + TFSEE + P&D
    const fioA = tariff.tusd_fio_a_kwh ?? 0;
    const tfsee = tariff.tfsee_kwh ?? 0;
    const pnd = tariff.pnd_kwh ?? 0;
    valorCreditoKwh = tariff.te_kwh + fioBKwh + fioA * 0.4 + tfsee + pnd;
  } else {
    // Regime desconhecido → apenas TE (conservador)
    valorCreditoKwh = tariff.te_kwh;
  }

  // Mesma precisão do calcGrupoB (6 casas) antes de aplicar margem
  valorCreditoKwh = Math.round(valorCreditoKwh * 1_000_000) / 1_000_000;

  const fator = Math.max(0, 1 - (margemPercent || 0) / 100);
  const valorCreditoTotal = round2(compensatedKwh * valorCreditoKwh);
  const valorRepassadoKwh = valorCreditoKwh * fator;
  const valorRepassado = round2(compensatedKwh * valorRepassadoKwh);

  return {
    valorCreditoKwh,
    valorCreditoTotal,
    valorRepassadoKwh,
    valorRepassado,
    margemOperador: round2(valorCreditoTotal - valorRepassado),
    fioBPercentCobrado: fioBCobranca,
  };
}

/** Consolida os totais da fatura própria — réplica de consolidateFaturaPropria:
 *  - fatura_sem_desconto = consumo × tarifa + taxas (contrafactual sem crédito)
 *  - fatura_com_desconto  = fatura_sem_desconto − Σ crédito repassado
 *  - economia_cliente     = Σ crédito repassado
 *  - margem_operador      = Σ (crédito cheio − crédito repassado) */
function consolidateFaturaPropria(params: {
  consumoTeKwh: number;
  consumoTusdKwh: number;
  tarifaTe: number;
  tarifaTusd: number;
  custoDisponibilidadeRs: number;
  bandeiraRs: number;
  iluminacaoPublicaRs: number;
  creditos: Array<{ valor_credito_total: number; valor_repassado: number }>;
}): {
  faturaSemDesconto: number;
  faturaComDesconto: number;
  economiaCliente: number;
  margemOperador: number;
} {
  const consumoRs =
    params.consumoTeKwh * params.tarifaTe +
    params.consumoTusdKwh * params.tarifaTusd;

  const creditosCheio = params.creditos.reduce((s, c) => s + c.valor_credito_total, 0);
  const creditosRepassado = params.creditos.reduce((s, c) => s + c.valor_repassado, 0);

  const taxas =
    params.custoDisponibilidadeRs + params.bandeiraRs + params.iluminacaoPublicaRs;

  const faturaSemDesconto = round2(consumoRs + taxas);
  const faturaComDesconto = round2(faturaSemDesconto - creditosRepassado);

  return {
    faturaSemDesconto,
    faturaComDesconto,
    economiaCliente: round2(creditosRepassado),
    margemOperador: round2(creditosCheio - creditosRepassado),
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// Tipos do domínio
// ──────────────────────────────────────────────────────────────────────────────

interface UsinaPreview {
  usina_id: string;
  usina_nome: string;
  regra_gd: RegraGD;
  compensated_kwh: number;
  valor_credito_kwh: number;
  valor_unitario: number; // repassado (R$/kWh)
  valor_credito_total: number;
  valor_repassado: number;
  margem_operador: number;
  fio_b_percent_cobrado: number | null;
}

interface ItemFatura {
  tipo: "consumo_te" | "consumo_tusd" | "credito_usina" | "bandeira" | "iluminacao_publica" | "custo_disponibilidade";
  label: string;
  usina_id?: string | null;
  regra_gd?: RegraGD | null;
  valor_unitario: number | null;
  quantidade: number | null;
  valor_total: number;
}

interface Medicao {
  label: string;
  leitura_anterior: number | null;
  leitura_atual: number | null;
  constante: number | null;
  dias: number | null;
  consumo_registrado: number | null;
}

interface FaturaPreview {
  uc_id: string;
  uc_nome: string;
  uc_codigo: string | null;
  cliente_id: string | null;
  coelba_invoice_id: string | null;
  fatura_sem_desconto: number;
  fatura_com_desconto: number;
  economia_total: number;
  economia_percentual: number;
  margem_operador: number;
  margem_percent: number;
  consumo_kwh: number;
  tarifa_te: number;
  tarifa_tusd: number;
  bandeira: string;
  bandeira_valor: number;
  iluminacao_publica: number;
  custo_disponibilidade: number;
  creditos: UsinaPreview[];
  itens: ItemFatura[];
  medicoes: Medicao[];
  recebimento_id?: string | null;
}

// ──────────────────────────────────────────────────────────────────────────────
// Carga de tarifas (tariff_versions ativas por concessionária)
// ──────────────────────────────────────────────────────────────────────────────

async function loadActiveTariffs(
  supabase: any,
  concessionariaIds: string[],
  year: number,
  month: number,
): Promise<Map<string, TariffComponents>> {
  const map = new Map<string, TariffComponents>();
  if (concessionariaIds.length === 0) return map;

  const endOfMonth = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth(year, month)).padStart(2, "0")}`;

  const { data: tariffs, error } = await supabase
    .from("tariff_versions")
    .select(
      "concessionaria_id, te_kwh, tusd_fio_b_kwh, tusd_total_kwh, tusd_fio_a_kwh, tfsee_kwh, pnd_kwh, custo_disp_mono, custo_disp_bi, custo_disp_tri, vigencia_inicio, origem",
    )
    .eq("is_active", true)
    .in("concessionaria_id", concessionariaIds)
    .order("vigencia_inicio", { ascending: false });

  if (error) throw error;

  for (const id of concessionariaIds) {
    const rows = (tariffs ?? []).filter((t: any) => t.concessionaria_id === id);
    // Vigência mais recente que cobre o mês de referência; senão, a mais recente
    const pick =
      rows.find((t: any) => t.vigencia_inicio && String(t.vigencia_inicio) <= endOfMonth) ?? rows[0];
    if (!pick) continue;
    map.set(id, {
      te_kwh: Number(pick.te_kwh ?? 0),
      tusd_fio_b_kwh: Number(pick.tusd_fio_b_kwh ?? 0),
      tusd_total_kwh: Number(pick.tusd_total_kwh ?? 0),
      tusd_fio_a_kwh: Number(pick.tusd_fio_a_kwh ?? 0),
      tfsee_kwh: Number(pick.tfsee_kwh ?? 0),
      pnd_kwh: Number(pick.pnd_kwh ?? 0),
      custo_disp_mono: pick.custo_disp_mono != null ? Number(pick.custo_disp_mono) : null,
      custo_disp_bi: pick.custo_disp_bi != null ? Number(pick.custo_disp_bi) : null,
      custo_disp_tri: pick.custo_disp_tri != null ? Number(pick.custo_disp_tri) : null,
      origem: String(pick.origem ?? "ANEEL"),
    });
  }
  return map;
}

// ──────────────────────────────────────────────────────────────────────────────
// Handler principal
// ──────────────────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  const jsonHeaders = { ...corsHeaders, "Content-Type": "application/json" };

  let runId: string | null = null;
  let supabase: any = null;

  // Marca o run como failed em erro fatal (sem expor dados sensíveis no campo)
  const markRunFailed = async (message: string): Promise<void> => {
    if (!supabase || !runId) return;
    await supabase
      .from("fatura_propria_allocation_runs")
      .update({
        status: "failed",
        completed_at: new Date().toISOString(),
        error: String(message).slice(0, 500),
      })
      .eq("id", runId);
  };

  try {
    const body = await req.json().catch(() => ({}));
    const referenceYear = Number(body.reference_year);
    const referenceMonth = Number(body.reference_month);

    if (!Number.isInteger(referenceYear) || !Number.isInteger(referenceMonth) || referenceMonth < 1 || referenceMonth > 12) {
      return new Response(
        JSON.stringify({ error: "reference_year e reference_month são obrigatórios" }),
        { status: 400, headers: jsonHeaders },
      );
    }

    const previewOnly = body.preview_only === true;
    const createRecebimento = body.create_recebimento === true;
    const margemPercent = Number(body.margem_default_percent ?? 0) || 0;
    const ucIdsFilter: string[] | null =
      Array.isArray(body.uc_ids) && body.uc_ids.length > 0 ? body.uc_ids.map(String) : null;

    // ── Auth: service_role (tenant_id no body) OU JWT do usuário ──
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    supabase = createClient(supabaseUrl, serviceKey);

    let tenantId: string | null = null;
    let triggeredBy: string | null = null;

    const authHeader = req.headers.get("Authorization");
    if (body.tenant_id) {
      tenantId = String(body.tenant_id);
      triggeredBy = "service_role";
    } else if (authHeader) {
      const anonClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") || serviceKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: { user } } = await anonClient.auth.getUser();
      if (user) {
        triggeredBy = user.id;
        const { data: profile } = await supabase
          .from("profiles")
          .select("tenant_id")
          .eq("user_id", user.id)
          .maybeSingle();
        tenantId = profile?.tenant_id ?? null;
      }
    }

    if (!tenantId) {
      return new Response(
        JSON.stringify({ error: "Tenant não identificado" }),
        { status: 401, headers: jsonHeaders },
      );
    }

    // ── R05: tenant ativo ──
    const { data: tenantRow } = await supabase
      .from("tenants")
      .select("status, deleted_at")
      .eq("id", tenantId)
      .single();
    if (!tenantRow || tenantRow.status !== "active" || tenantRow.deleted_at) {
      return new Response(
        JSON.stringify({ error: "tenant_inactive" }),
        { status: 403, headers: jsonHeaders },
      );
    }

    const nowIso = new Date().toISOString();

    // ── Registro do run (apenas no fluxo de emissão) ──
    if (!previewOnly) {
      const { data: run, error: runErr } = await supabase
        .from("fatura_propria_allocation_runs")
        .insert({
          tenant_id: tenantId,
          reference_year: referenceYear,
          reference_month: referenceMonth,
          status: "running",
          started_at: nowIso,
          triggered_by: triggeredBy,
          margem_percent: margemPercent,
          create_recebimento: createRecebimento,
        })
        .select("id")
        .single();
      if (runErr) throw runErr;
      runId = run.id;
    }

    // ── 1. Grupos GD ativos do tenant ──
    const { data: groups = [] as any[] } = await supabase
      .from("gd_groups")
      .select("id, nome, regra_gd, uc_geradora_id")
      .eq("tenant_id", tenantId)
      .eq("status", "active");
    const groupIds = groups.map((g: any) => g.id);
    const groupsById = new Map<string, any>(groups.map((g: any) => [g.id, g]));

    // ── 2. Snapshots do mês de referência (cálculo completo) ──
    let snapshotIds: string[] = [];
    if (groupIds.length > 0) {
      const { data: snapshots = [] as any[] } = await supabase
        .from("gd_monthly_snapshots")
        .select("id, gd_group_id")
        .in("gd_group_id", groupIds)
        .eq("reference_year", referenceYear)
        .eq("reference_month", referenceMonth)
        .eq("calculation_status", "complete");
      snapshotIds = snapshots.map((s: any) => s.id);
    }

    // ── 3. Alocações mensais (agregadas por usina por UC beneficiária) ──
    let allocations: Array<{ gd_group_id: string; uc_beneficiaria_id: string; compensated_kwh: number }> = [];
    if (snapshotIds.length > 0) {
      const { data: allocData = [] as any[] } = await supabase
        .from("gd_monthly_allocations")
        .select("gd_group_id, uc_beneficiaria_id, compensated_kwh")
        .in("snapshot_id", snapshotIds);
      allocations = allocData as Array<{ gd_group_id: string; uc_beneficiaria_id: string; compensated_kwh: number }>;
    }

    // ── 4. Beneficiárias ativas dos grupos + UCs presentes nas alocações ──
    const ucIdSet = new Set<string>();
    for (const a of allocations) ucIdSet.add(a.uc_beneficiaria_id);
    if (groupIds.length > 0) {
      const { data: beneficiaries = [] as any[] } = await supabase
        .from("gd_group_beneficiaries")
        .select("uc_beneficiaria_id")
        .in("gd_group_id", groupIds)
        .eq("is_active", true);
      for (const b of beneficiaries) ucIdSet.add(b.uc_beneficiaria_id);
    }
    if (ucIdsFilter) {
      const filter = new Set(ucIdsFilter);
      for (const id of [...ucIdSet]) {
        if (!filter.has(id)) ucIdSet.delete(id);
      }
    }
    const ucIds = [...ucIdSet];

    // ── 5. UCs, faturas da concessionária e tarifas ──
    const ucsById = new Map<string, any>();
    const invoicesByUc = new Map<string, any>();
    let tariffsByConcessionaria = new Map<string, TariffComponents>();

    if (ucIds.length > 0) {
      const { data: ucData = [] as any[] } = await supabase
        .from("units_consumidoras")
        .select("id, nome, codigo_uc, cliente_id, concessionaria_id, is_archived")
        .in("id", ucIds)
        .eq("tenant_id", tenantId)
        .eq("is_archived", false);
      for (const uc of ucData) ucsById.set(uc.id, uc);

      const concIds: string[] = ucData.map((u: any) => String(u.concessionaria_id ?? "")).filter(Boolean);
      const concessionariaIds: string[] = [...new Set(concIds)];
      tariffsByConcessionaria = await loadActiveTariffs(supabase, concessionariaIds, referenceYear, referenceMonth);

      const { data: invData = [] as any[] } = await supabase
        .from("unit_invoices")
        .select("id, unit_id, energy_consumed_kwh, bandeira_tarifaria, raw_extraction")
        .in("unit_id", ucIds)
        .eq("reference_year", referenceYear)
        .eq("reference_month", referenceMonth);
      for (const inv of invData) invoicesByUc.set(inv.unit_id, inv);
    }

    // ── 6. Fio B escalonado configurado no banco (override) ──
    const { data: fioBRows = [] as any[] } = await supabase
      .from("fio_b_escalonamento")
      .select("ano, percentual_nao_compensado")
      .eq("tenant_id", tenantId)
      .eq("ano", referenceYear);
    const fioBOverridePercent: number | null =
      fioBRows.length > 0 ? Number(fioBRows[0].percentual_nao_compensado) : null;

    // ── 7. Alocações indexadas por UC ──
    const allocsByUc = new Map<string, Array<{ gd_group_id: string; compensated_kwh: number }>>();
    for (const a of allocations) {
      const list = allocsByUc.get(a.uc_beneficiaria_id) ?? [];
      list.push({ gd_group_id: a.gd_group_id, compensated_kwh: Number(a.compensated_kwh ?? 0) });
      allocsByUc.set(a.uc_beneficiaria_id, list);
    }

    const monthLabel = new Date(referenceYear, referenceMonth - 1, 1).toLocaleString("pt-BR", {
      month: "long",
    });
    const dueDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const previews: FaturaPreview[] = [];
    let totalEmitidas = 0;
    const errors: Array<{ uc_id: string; error: string }> = [];

    // ── 8. Processamento por UC ──
    for (const ucId of ucIds) {
      try {
        const uc = ucsById.get(ucId);
        if (!uc) {
          errors.push({ uc_id: ucId, error: "UC não encontrada ou arquivada" });
          continue;
        }

        const invoice = invoicesByUc.get(ucId);
        const raw = (invoice?.raw_extraction ?? {}) as Record<string, any>;
        const consumoKwh = toNumber(invoice?.energy_consumed_kwh) ?? toNumber(raw.consumo_kwh) ?? 0;

        // Tarifa: tariff_versions ativa da concessionária da UC beneficiária;
        // fallback para os valores extraídos da fatura (raw_extraction)
        const tariff = tariffsByConcessionaria.get(uc.concessionaria_id);
        const te = tariff && tariff.te_kwh > 0 ? tariff.te_kwh : (toNumber(raw.tarifa_energia_kwh) ?? 0);
        let fioB = tariff && tariff.tusd_fio_b_kwh > 0 ? tariff.tusd_fio_b_kwh : (tariff?.tusd_total_kwh ?? 0);
        if (!(fioB > 0)) fioB = toNumber(raw.tarifa_fio_b_kwh) ?? 0;

        const tariffForCalc: TariffComponents = {
          te_kwh: te,
          tusd_fio_b_kwh: fioB,
          tusd_total_kwh: tariff && tariff.tusd_total_kwh > 0 ? tariff.tusd_total_kwh : fioB,
          tusd_fio_a_kwh: tariff?.tusd_fio_a_kwh ?? undefined,
          tfsee_kwh: tariff?.tfsee_kwh ?? undefined,
          pnd_kwh: tariff?.pnd_kwh ?? undefined,
          origem: tariff?.origem ?? "fatura",
        };

        // Crédito por usina (agrega alocações do mês da UC por grupo gerador)
        const creditos: UsinaPreview[] = [];
        const sumsByUsina = new Map<string, number>();
        for (const a of allocsByUc.get(ucId) ?? []) {
          if (a.compensated_kwh > 0) {
            sumsByUsina.set(a.gd_group_id, (sumsByUsina.get(a.gd_group_id) ?? 0) + a.compensated_kwh);
          }
        }
        for (const [groupId, compensatedKwh] of sumsByUsina) {
          const group = groupsById.get(groupId);
          if (!group) continue;
          const regraGd: RegraGD = group.regra_gd === "GD_I" || group.regra_gd === "GD_III" ? group.regra_gd : "GD_II";
          const pricing = priceCredit({
            compensatedKwh,
            regraGd,
            tariff: tariffForCalc,
            ano: referenceYear,
            margemPercent,
            fioBPercentCobradoOverride: fioBOverridePercent,
          });
          creditos.push({
            usina_id: group.id,
            usina_nome: group.nome,
            regra_gd: regraGd,
            compensated_kwh: round2(compensatedKwh),
            valor_credito_kwh: pricing.valorCreditoKwh,
            valor_unitario: pricing.valorRepassadoKwh,
            valor_credito_total: pricing.valorCreditoTotal,
            valor_repassado: pricing.valorRepassado,
            margem_operador: pricing.margemOperador,
            fio_b_percent_cobrado: pricing.fioBPercentCobrado,
          });
        }

        // Taxas da fatura
        const bandeira = normalizeBandeira(invoice?.bandeira_tarifaria ?? raw?.bandeira_tarifaria);
        const bandeiraRs = round2((BANDEIRA_RS_KWH[bandeira] ?? 0) * consumoKwh);
        const iluminacaoPublicaRs = 0; // não extraída pelo parser — determinístico em 0

        let custoDisponibilidadeRs = 0;
        const fase = detectFase(raw.tipo_ligacao);
        if (fase && (te > 0 || fioB > 0)) {
          const custoDispKwh =
            fase === "monofasico"
              ? tariff?.custo_disp_mono
              : fase === "bifasico"
                ? tariff?.custo_disp_bi
                : tariff?.custo_disp_tri;
          const cd = Number(custoDispKwh) > 0 ? Number(custoDispKwh) : CUSTO_DISP_DEFAULT_KWH[fase];
          if (cd > 0) custoDisponibilidadeRs = round2(cd * (te + fioB));
        }

        // Consolidação sem/com desconto + economia + margem
        // Grupo B: TE e Fio B incidem sobre o mesmo consumo (réplica da camada cliente)
        const cons = consolidateFaturaPropria({
          consumoTeKwh: consumoKwh,
          consumoTusdKwh: consumoKwh,
          tarifaTe: te,
          tarifaTusd: fioB,
          custoDisponibilidadeRs,
          bandeiraRs,
          iluminacaoPublicaRs,
          creditos,
        });
        const economiaPercentual = cons.faturaSemDesconto > 0
          ? round2((cons.economiaCliente / cons.faturaSemDesconto) * 100)
          : 0;

        // Itens da fatura (mesma ordem de exibição)
        const itens: ItemFatura[] = [
          { tipo: "consumo_te", label: "Consumo Energia (TE)", valor_unitario: te, quantidade: consumoKwh, valor_total: round2(consumoKwh * te) },
          { tipo: "consumo_tusd", label: "Consumo Fio B (TUSD)", valor_unitario: fioB, quantidade: consumoKwh, valor_total: round2(consumoKwh * fioB) },
        ];
        for (const c of creditos) {
          itens.push({
            tipo: "credito_usina",
            label: c.usina_nome,
            usina_id: c.usina_id,
            regra_gd: c.regra_gd,
            valor_unitario: c.valor_unitario,
            quantidade: c.compensated_kwh,
            valor_total: c.valor_repassado,
          });
        }
        itens.push({
          tipo: "bandeira",
          label: `Bandeira ${bandeira || "—"}`,
          valor_unitario: BANDEIRA_RS_KWH[bandeira] ?? 0,
          quantidade: consumoKwh,
          valor_total: bandeiraRs,
        });
        itens.push({ tipo: "iluminacao_publica", label: "Iluminação Pública", valor_unitario: null, quantidade: null, valor_total: 0 });
        if (custoDisponibilidadeRs > 0) {
          itens.push({
            tipo: "custo_disponibilidade",
            label: `Custo de Disponibilidade (${fase})`,
            valor_unitario: custoDisponibilidadeRs,
            quantidade: 1,
            valor_total: custoDisponibilidadeRs,
          });
        }

        // Medições a partir do raw_extraction da fatura (medidores 03 e 103)
        const medicoes: Medicao[] = [];
        for (const medidor of ["03", "103"]) {
          const leituraAnterior = toNumber(raw[`leitura_anterior_${medidor}`]);
          const leituraAtual = toNumber(raw[`leitura_atual_${medidor}`]);
          if (leituraAnterior == null && leituraAtual == null) continue;
          medicoes.push({
            label:
              medidor === "03"
                ? "Leitura consumo (registro 03)"
                : "Leitura injeção (registro 103)",
            leitura_anterior: leituraAnterior,
            leitura_atual: leituraAtual,
            constante: 1,
            dias:
              medidor === "03" ? toNumber(raw.dias_leitura) : null,
            consumo_registrado:
              medidor === "03"
                ? toNumber(raw.consumo_kwh)
                : leituraAnterior != null && leituraAtual != null
                  ? round2(leituraAtual - leituraAnterior)
                  : null,
          });
        }

        const preview: FaturaPreview = {
          uc_id: uc.id,
          uc_nome: uc.nome,
          uc_codigo: uc.codigo_uc ?? null,
          cliente_id: uc.cliente_id ?? null,
          coelba_invoice_id: invoice?.id ?? null,
          fatura_sem_desconto: cons.faturaSemDesconto,
          fatura_com_desconto: cons.faturaComDesconto,
          economia_total: cons.economiaCliente,
          economia_percentual: economiaPercentual,
          margem_operador: cons.margemOperador,
          margem_percent: margemPercent,
          consumo_kwh: consumoKwh,
          tarifa_te: te,
          tarifa_tusd: fioB,
          bandeira,
          bandeira_valor: bandeiraRs,
          iluminacao_publica: iluminacaoPublicaRs,
          custo_disponibilidade: custoDisponibilidadeRs,
          creditos,
          itens,
          medicoes,
        };
        previews.push(preview);

        // ── Emissão (upsert fatura + substituição de itens + medições) ──
        if (!previewOnly) {
          const { data: fatura, error: faturaErr } = await supabase
            .from("faturas_proprias")
            .upsert(
              {
                tenant_id: tenantId,
                unit_id: uc.id,
                cliente_id: uc.cliente_id ?? null,
                reference_year: referenceYear,
                reference_month: referenceMonth,
                status: "emitida",
                issued_at: nowIso,
                coelba_invoice_id: preview.coelba_invoice_id,
                fatura_sem_desconto: preview.fatura_sem_desconto,
                fatura_com_desconto: preview.fatura_com_desconto,
                economia_total: preview.economia_total,
                economia_percentual: preview.economia_percentual,
                margem_operador: preview.margem_operador,
                margem_percent: preview.margem_percent,
                allocation_run_id: runId,
              },
              { onConflict: "tenant_id,unit_id,reference_year,reference_month" },
            )
            .select("id, recebimento_id")
            .single();
          if (faturaErr) throw faturaErr;

          // Substitui os itens de linha (regeneração determinística)
          const { error: delItensErr } = await supabase
            .from("fatura_propria_line_items")
            .delete()
            .eq("fatura_propria_id", fatura.id)
            .eq("tenant_id", tenantId);
          if (delItensErr) throw delItensErr;

          const lineRows = preview.itens.map((item, idx) => ({
            fatura_propria_id: fatura.id,
            tenant_id: tenantId,
            tipo: item.tipo,
            label: item.label,
            usina_id: item.usina_id ?? null,
            regra_gd: item.regra_gd ?? null,
            valor_unitario: item.valor_unitario,
            quantidade: item.quantidade,
            valor_total: item.valor_total,
            ordem: idx,
          }));
          const { error: itensErr } = await supabase.from("fatura_propria_line_items").insert(lineRows);
          if (itensErr) throw itensErr;

          // Substitui as medições (evita duplicação em reemissão)
          const { error: delMedErr } = await supabase
            .from("fatura_propria_medicoes")
            .delete()
            .eq("fatura_propria_id", fatura.id)
            .eq("tenant_id", tenantId);
          if (delMedErr) throw delMedErr;

          if (preview.medicoes.length > 0) {
            const medRows = preview.medicoes.map((m) => ({
              fatura_propria_id: fatura.id,
              tenant_id: tenantId,
              label: m.label,
              leitura_anterior: m.leitura_anterior,
              leitura_atual: m.leitura_atual,
              constante: m.constante,
              dias: m.dias,
              consumo_registrado: m.consumo_registrado,
            }));
            const { error: medErr } = await supabase.from("fatura_propria_medicoes").insert(medRows);
            if (medErr) throw medErr;
          }

          // ── Recebimento (apenas se solicitado e ainda não vinculado) ──
          if (createRecebimento && !fatura.recebimento_id) {
            const { data: rec, error: recErr } = await supabase
              .from("recebimentos")
              .insert({
                tenant_id: tenantId,
                cliente_id: uc.cliente_id ?? null,
                unit_id: uc.id,
                valor_total: preview.fatura_com_desconto,
                numero_parcelas: 1,
                forma_pagamento_acordada: "boleto",
                data_acordo: nowIso,
                status: "pendente",
                descricao: `Fatura própria ${uc.nome} — ${monthLabel}/${referenceYear}`,
              })
              .select("id")
              .single();
            if (recErr) throw recErr;

            const { error: parErr } = await supabase.from("parcelas").insert({
              recebimento_id: rec.id,
              tenant_id: tenantId,
              numero_parcela: 1,
              valor: preview.fatura_com_desconto,
              data_vencimento: dueDate,
              status: "pendente",
            });
            if (parErr) throw parErr;

            const { error: updErr } = await supabase
              .from("faturas_proprias")
              .update({ recebimento_id: rec.id })
              .eq("id", fatura.id);
            if (updErr) throw updErr;

            preview.recebimento_id = rec.id;
          }

          totalEmitidas++;
        }
      } catch (e: any) {
        errors.push({ uc_id: ucId, error: e?.message ?? String(e) });
        console.error(`[generate-fatura-propria] Erro na UC ${ucId}:`, e?.message ?? e);
      }
    }

    // ── Finaliza o run ──
    const resumo = {
      reference_year: referenceYear,
      reference_month: referenceMonth,
      margem_percent: margemPercent,
      preview_only: previewOnly,
      create_recebimento: createRecebimento,
      fio_b_escalonamento: fioBOverridePercent,
      previews: previews.map((p) => ({
        uc_id: p.uc_id,
        uc_nome: p.uc_nome,
        fatura_sem_desconto: p.fatura_sem_desconto,
        fatura_com_desconto: p.fatura_com_desconto,
        economia_total: p.economia_total,
        margem_operador: p.margem_operador,
        usinas: p.creditos.length,
      })),
      errors,
    };

    if (runId) {
      const { error: finalErr } = await supabase
        .from("fatura_propria_allocation_runs")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          total_ucs: previews.length,
          total_emitidas: totalEmitidas,
          total_erros: errors.length,
          resumo,
        })
        .eq("id", runId);
      if (finalErr) throw finalErr;
    }

    // ONE summary log por run (sem dados financeiros sensíveis — RB-23/RB-75)
    console.log(
      `[generate-fatura-propria] Run ${runId ?? "preview"} concluído: ` +
        `ucs=${previews.length} emitidas=${totalEmitidas} erros=${errors.length} ` +
        `(mês ${referenceMonth}/${referenceYear}, margem=${margemPercent}%, preview=${previewOnly})`,
    );

    const response: Record<string, unknown> = {
      success: true,
      run_id: runId,
      total_ucs: previews.length,
      total_emitidas: totalEmitidas,
      total_erros: errors.length,
      previews,
    };
    if (previewOnly) {
      response.preview = true;
      response.fatura = previews;
    }

    return new Response(JSON.stringify(response), { headers: jsonHeaders });
  } catch (err: any) {
    console.error("[generate-fatura-propria] Erro fatal:", err?.message ?? err);
    await markRunFailed(err?.message ?? "Erro interno");
    return new Response(
      JSON.stringify({ error: err?.message ?? "Erro interno" }),
      { status: 500, headers: jsonHeaders },
    );
  }
});
