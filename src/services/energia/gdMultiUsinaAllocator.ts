/**
 * gdMultiUsinaAllocator — Orquestrador de preview de fatura própria multi-usina.
 * Para (reference_year, reference_month, tenant_id), monta o preview da fatura
 * própria de TODAS as UCs beneficiárias de TODAS as usinas (gd_groups) do tenant.
 * Uma UC beneficiária pode receber créditos de várias usinas (ex.: cliente
 * beneficiário de uma usina GD I e de outra GD II) — cada usina vira um item do
 * usinaBreakdown, precificado individualmente pelo creditPricingEngine.
 *
 * Este módulo é READ-ONLY: não escreve em gd_monthly_snapshots nem
 * gd_monthly_allocations (cálculo persistido é responsabilidade do gdEnergyEngine).
 *
 * Nota sobre colunas novas: `gd_groups.regra_gd` e `gd_groups.fatura_propria_margem_percent`
 * ainda não existem no schema gerado do Supabase (src/integrations/supabase/types.ts),
 * mas devem existir no banco — todas as queries dessas colunas são defensivas:
 * tentamos selecioná-las e, se a coluna falhar, recaímos sem ela.
 */
import { supabase } from "@/integrations/supabase/client";
import {
  consolidateFaturaPropria,
  priceCreditForFaturaPropria,
  type CreditPricingResult,
} from "@/lib/creditPricingEngine";
import type { CustoDisponibilidade, RegraGD, TipoFase } from "@/lib/calcGrupoB";

// ─── Tipos públicos (contrato — não renomear) ─────────────────────

export interface FaturaPropriaPreview {
  ucId: string;
  ucNome: string;
  clienteId: string | null;
  clienteNome: string | null;
  coelbaInvoiceId: string | null;
  referenceYear: number;
  referenceMonth: number;
  consumoKwh: number;
  consumoTeKwh: number; // consumo × proporção TE
  consumoTusdKwh: number;
  tarifaTe: number;
  tarifaTusd: number;
  custoDisponibilidadeRs: number;
  bandeiraRs: number;
  iluminacaoPublicaRs: number;
  usinaBreakdown: UsinaCreditPreview[];
  faturaSemDesconto: number;
  faturaComDesconto: number;
  economiaCliente: number;
  margemOperador: number;
  economiaPercentual: number;
  medicoes: {
    label: string;
    leituraAnterior: number | null;
    leituraAtual: number | null;
    dias: number | null;
  }[];
  alertas: string[];
}

export interface UsinaCreditPreview {
  usinaId: string;
  usinaNome: string;
  regraGd: "GD_I" | "GD_II" | "GD_III";
  compensatedKwh: number;
  valorCreditoKwh: number;
  valorCreditoTotal: number;
  valorRepassado: number;
  margemOperador: number;
  fioBPercentCobrado: number | null;
}

// ─── Tipos internos ───────────────────────────────────────────────

interface GdGroupInfo {
  id: string;
  nome: string;
  ucGeradoraId: string;
  /** null = nem regra_gd nem categoria_gd legada informadas → assume GD_II + alerta */
  regraGd: RegraGD | null;
  margemPercent: number;
}

interface UsinaCredit {
  usinaId: string;
  usinaNome: string;
  regraGd: RegraGD;
  regraGdAssumida: boolean;
  margemPercent: number;
  compensatedKwh: number;
  consumedKwh: number;
}

interface UcInfo {
  id: string;
  nome: string;
  clienteId: string | null;
  concessionariaId: string | null;
  tipoLigacao: string | null;
}

interface ConcessionariaInfo {
  id: string;
  nome: string;
  tarifaEnergia: number | null;
  tarifaFioB: number | null;
  custoDisponibilidadeMonofasico: number | null;
  custoDisponibilidadeBifasico: number | null;
  custoDisponibilidadeTrifasico: number | null;
}

interface InvoiceInfo {
  id: string;
  unitId: string;
  energyConsumedKwh: number | null;
  bandeiraTarifaria: string | null;
  rawExtraction: Record<string, any>;
}

// ─── Constantes de fallback ───────────────────────────────────────

/** Tarifa TE padrão (R$/kWh) quando fatura e concessionária não informam */
const DEFAULT_TARIFA_TE = 0.85;
/** Proporção do Fio B sobre a TE quando não informado */
const DEFAULT_FIO_B_PERCENT = 0.28;
/** Custo de disponibilidade padrão (kWh/mês) por fase */
const DEFAULT_CUSTO_DISPONIBILIDADE: CustoDisponibilidade = {
  monofasico: 30,
  bifasico: 50,
  trifasico: 100,
};

// ─── Função principal ─────────────────────────────────────────────

/**
 * Gera o preview de fatura própria para todas as UCs beneficiárias do tenant
 * no mês/ano de referência. Leitura das alocações já persistidas
 * (gd_monthly_allocations + gd_monthly_snapshots) e precificação por usina
 * via creditPricingEngine — nenhuma escrita no banco.
 */
export async function buildFaturaPropriaPreviews(params: {
  tenantId: string;
  referenceYear: number;
  referenceMonth: number;
  ucIds?: string[]; // filtro opcional
}): Promise<FaturaPropriaPreview[]> {
  const { tenantId, referenceYear: ano, referenceMonth: mes, ucIds } = params;

  // 1. Grupos GD ativos do tenant + beneficiários ativos
  const grupos = await loadActiveGdGroups(tenantId);
  if (grupos.length === 0) return [];

  const grupoById = new Map(grupos.map((g) => [g.id, g]));
  const beneficiarios = await loadActiveBeneficiaries(grupos.map((g) => g.id));

  // 2. Snapshots e alocações do mês (join via snapshot_id)
  const snapshots = await loadSnapshotsDoMes(grupos.map((g) => g.id), ano, mes);
  const snapshotByGrupo = new Map(snapshots.map((s) => [s.gd_group_id, s.id]));
  const allocations = await loadAllocationsDoMes([...snapshotByGrupo.values()]);

  // Usinas sem snapshot para o mês → SKIP + alerta nas UCs afetadas
  const alertasPrevia = new Map<string, string[]>(); // ucId → alertas
  for (const grupo of grupos) {
    if (snapshotByGrupo.has(grupo.id)) continue;
    const msg = `Usina ${grupo.nome} sem snapshot para ${mes}/${ano} — créditos não computados`;
    for (const b of beneficiarios) {
      if (b.gd_group_id === grupo.id) addAlerta(alertasPrevia, b.uc_beneficiaria_id, msg);
    }
  }

  // 3. Agrupa créditos (usina) por UC beneficiária
  const creditsByUc = new Map<string, UsinaCredit[]>();
  for (const alloc of allocations) {
    const grupo = grupoById.get(alloc.gd_group_id);
    if (!grupo) continue;
    const credit: UsinaCredit = {
      usinaId: grupo.id,
      usinaNome: grupo.nome,
      regraGd: grupo.regraGd ?? "GD_II",
      regraGdAssumida: grupo.regraGd == null,
      margemPercent: grupo.margemPercent,
      compensatedKwh: toNum(alloc.compensated_kwh) ?? 0,
      consumedKwh: toNum(alloc.consumed_kwh) ?? 0,
    };
    const lista = creditsByUc.get(alloc.uc_beneficiaria_id);
    if (lista) lista.push(credit);
    else creditsByUc.set(alloc.uc_beneficiaria_id, [credit]);
  }

  // 4. Dados cadastrais das UCs, faturas, clientes e concessionárias
  const allUcIds = [...new Set([...creditsByUc.keys(), ...alertasPrevia.keys()])];
  const ucById = await loadUnitsConsumidoras(allUcIds);
  const invoicesByUc = await loadInvoicesDoMes(allUcIds, ano, mes);

  const clienteIds = [
    ...new Set([...ucById.values()].map((u) => u.clienteId).filter((v): v is string => !!v)),
  ];
  const clientesById = await loadClientes(clienteIds);

  const concessionariaIds = [
    ...new Set(
      [...ucById.values()].map((u) => u.concessionariaId).filter((v): v is string => !!v)
    ),
  ];
  const concessionariasById = await loadConcessionarias(concessionariaIds);

  // 5. Monta o preview de cada UC
  const previews: FaturaPropriaPreview[] = [];
  for (const ucId of allUcIds) {
    if (ucIds && !ucIds.includes(ucId)) continue; // filtro opcional

    const uc = ucById.get(ucId);
    const invoice = invoicesByUc.get(ucId);
    const concessionaria = uc?.concessionariaId
      ? concessionariasById.get(uc.concessionariaId)
      : undefined;
    const cliente = uc?.clienteId ? clientesById.get(uc.clienteId) : undefined;
    const alertas: string[] = alertasPrevia.get(ucId) ?? [];

    // Fatura do mês (fonte de consumo, tarifa e taxas)
    if (!invoice) {
      alertas.push(`Fatura não encontrada para ${mes}/${ano} — consumo e tarifas estimados`);
    }
    const raw = (invoice?.rawExtraction ?? {}) as Record<string, any>;

    // 5.1 Tarifas: raw_extraction > concessionária > padrão (com alerta)
    const { tarifaTe, tarifaTusd, usouTarifaPadrao } = resolveTarifas(
      raw,
      concessionaria
    );
    if (usouTarifaPadrao) {
      alertas.push(
        "Tarifas não encontradas (fatura/concessionária) — usando valores padrão (TE 0,85, Fio B 28% da TE)"
      );
    }

    // 5.2 Fase da ligação: UC (tipo_ligacao) > fatura (raw) > padrão (com alerta)
    const { fase, usouFasePadrao } = resolveFase(uc?.tipoLigacao ?? raw.tipo_ligacao);
    if (usouFasePadrao) {
      alertas.push(`Fase não identificada para a UC — assumindo trifásico`);
    }

    // 5.3 Custo de disponibilidade (kWh) por fase — concessionária > padrão 30/50/100
    const custoDisponibilidade = resolveCustoDisponibilidade(concessionaria);
    const custoDispKwh = custoDisponibilidade[fase];
    // Custo de disponibilidade é tarifado pela TUSD (Fio B é o componente TUSD disponível)
    const custoDisponibilidadeRs = round2(custoDispKwh * tarifaTusd);

    // 5.4 Consumo e split TE/TUSD
    const consumoKwh = invoice ? toNum(invoice.energyConsumedKwh) ?? 0 : 0;
    const tarifaTotal = tarifaTe + tarifaTusd;
    const consumoTeKwh = tarifaTotal > 0 ? round2(consumoKwh * (tarifaTe / tarifaTotal)) : 0;
    const consumoTusdKwh = round2(consumoKwh - consumoTeKwh);

    // 5.5 Bandeira tarifária (R$) e iluminação pública
    const bandeiraRs = bandeiraToRs(invoice?.bandeiraTarifaria ?? null, consumoKwh);
    const iluminacaoPublicaRs = toNum(raw.iluminacao_valor) ?? 0;

    // 5.6 Créditos de cada usina (precificação individual)
    const usinaBreakdown: UsinaCreditPreview[] = [];
    const pricingResults: CreditPricingResult[] = [];
    const credits = (creditsByUc.get(ucId) ?? []).sort(
      (a, b) => a.usinaNome.localeCompare(b.usinaNome, "pt-BR") || a.usinaId.localeCompare(b.usinaId)
    );

    for (const credit of credits) {
      if (credit.regraGdAssumida) {
        alertas.push(`Usina ${credit.usinaNome} sem regra_gd — assumindo GD II`);
      }
      const pricing = priceCreditForFaturaPropria({
        compensatedKwh: credit.compensatedKwh,
        regraGd: credit.regraGd,
        tariff: { te_kwh: tarifaTe, tusd_fio_b_kwh: tarifaTusd },
        fase,
        custoDisponibilidade,
        ano,
        margemPercent: credit.margemPercent,
      });

      usinaBreakdown.push({
        usinaId: credit.usinaId,
        usinaNome: credit.usinaNome,
        regraGd: credit.regraGd,
        compensatedKwh: credit.compensatedKwh,
        valorCreditoKwh: pricing.valorCreditoKwh,
        valorCreditoTotal: pricing.valorCreditoTotal,
        valorRepassado: pricing.valorRepassado,
        margemOperador: pricing.margemOperador,
        fioBPercentCobrado: pricing.fioBPercentCobrado,
      });
      pricingResults.push(pricing);

      // Alerta do motor de precificação (ex.: Fio B em proxy, regra pós-2028)
      for (const a of pricing.calcResult.alertas ?? []) addAlertaSimples(alertas, a);
    }

    // 5.7 Consolidação dos totais
    const totals = consolidateFaturaPropria({
      consumoTeKwh,
      consumoTusdKwh,
      tarifaTe,
      tarifaTusd,
      custoDisponibilidadeRs,
      bandeiraRs,
      iluminacaoPublicaRs,
      creditos: pricingResults,
    });

    previews.push({
      ucId,
      ucNome: uc?.nome ?? ucId,
      clienteId: uc?.clienteId ?? null,
      clienteNome: cliente?.nome ?? null,
      coelbaInvoiceId: invoice?.id ?? null,
      referenceYear: ano,
      referenceMonth: mes,
      consumoKwh,
      consumoTeKwh,
      consumoTusdKwh,
      tarifaTe,
      tarifaTusd,
      custoDisponibilidadeRs,
      bandeiraRs,
      iluminacaoPublicaRs,
      usinaBreakdown,
      faturaSemDesconto: totals.faturaSemDesconto,
      faturaComDesconto: totals.faturaComDesconto,
      economiaCliente: totals.economiaCliente,
      margemOperador: totals.margemOperador,
      economiaPercentual:
        totals.faturaSemDesconto > 0
          ? round2((totals.economiaCliente / totals.faturaSemDesconto) * 100)
          : 0,
      medicoes: buildMedicoes(raw),
      alertas,
    });
  }

  // Ordena por nome da UC (estável para a UI)
  return previews.sort(
    (a, b) => a.ucNome.localeCompare(b.ucNome, "pt-BR") || a.ucId.localeCompare(b.ucId)
  );
}

// ─── Loaders (Supabase) ───────────────────────────────────────────

/**
 * Carrega os grupos GD ativos do tenant, incluindo as colunas novas
 * (regra_gd, fatura_propria_margem_percent) de forma defensiva: se a coluna
 * ainda não existir no banco, a query recai sem ela.
 * TODO: quando fatura_propria_margem_percent for adicionada ao schema gerado,
 * remover a query defensiva e usar o cliente tipado.
 */
async function loadActiveGdGroups(tenantId: string): Promise<GdGroupInfo[]> {
  const fallback = async (): Promise<GdGroupInfo[]> => {
    const { data } = await supabase
      .from("gd_groups")
      .select("id, nome, uc_geradora_id, categoria_gd")
      .eq("tenant_id", tenantId)
      .eq("status", "active");
    return (data ?? []).map((g) => ({
      id: g.id,
      nome: g.nome,
      ucGeradoraId: g.uc_geradora_id,
      regraGd: resolveRegraGd(g.categoria_gd, null),
      margemPercent: 0, // coluna nova ainda não disponível — margem 0
    }));
  };

  try {
    const { data } = await (supabase as any)
      .from("gd_groups")
      .select("id, nome, uc_geradora_id, categoria_gd, regra_gd, fatura_propria_margem_percent")
      .eq("tenant_id", tenantId)
      .eq("status", "active");
    if (!data) return fallback(); // coluna inexistente → erro de query sem throw
    return data.map((g: any) => ({
      id: g.id,
      nome: g.nome,
      ucGeradoraId: g.uc_geradora_id,
      regraGd: resolveRegraGd(g.categoria_gd, g.regra_gd),
      margemPercent: toNum(g.fatura_propria_margem_percent) ?? 0,
    }));
  } catch {
    return fallback(); // erro lançado (ex.: rede) — tenta sem as colunas novas
  }
}

async function loadActiveBeneficiaries(
  groupIds: string[]
): Promise<Array<{ gd_group_id: string; uc_beneficiaria_id: string; allocation_percent: number }>> {
  if (groupIds.length === 0) return [];
  const { data } = await supabase
    .from("gd_group_beneficiaries")
    .select("gd_group_id, uc_beneficiaria_id, allocation_percent")
    .in("gd_group_id", groupIds)
    .eq("is_active", true);
  return (data ?? []) as Array<{
    gd_group_id: string;
    uc_beneficiaria_id: string;
    allocation_percent: number;
  }>;
}

async function loadSnapshotsDoMes(
  groupIds: string[],
  ano: number,
  mes: number
): Promise<Array<{ id: string; gd_group_id: string }>> {
  if (groupIds.length === 0) return [];
  const { data } = await supabase
    .from("gd_monthly_snapshots")
    .select("id, gd_group_id")
    .in("gd_group_id", groupIds)
    .eq("reference_year", ano)
    .eq("reference_month", mes);
  return (data ?? []) as Array<{ id: string; gd_group_id: string }>;
}

async function loadAllocationsDoMes(
  snapshotIds: string[]
): Promise<
  Array<{
    snapshot_id: string;
    gd_group_id: string;
    uc_beneficiaria_id: string;
    compensated_kwh: number;
    consumed_kwh: number;
  }>
> {
  if (snapshotIds.length === 0) return [];
  const { data } = await supabase
    .from("gd_monthly_allocations")
    .select("snapshot_id, gd_group_id, uc_beneficiaria_id, compensated_kwh, consumed_kwh")
    .in("snapshot_id", snapshotIds);
  return (data ?? []) as Array<{
    snapshot_id: string;
    gd_group_id: string;
    uc_beneficiaria_id: string;
    compensated_kwh: number;
    consumed_kwh: number;
  }>;
}

/**
 * Carrega as UCs beneficiárias. `tipo_ligacao` ainda não existe no schema gerado
 * de units_consumidoras — query defensiva; se falhar, recai sem a coluna.
 */
async function loadUnitsConsumidoras(ucIds: string[]): Promise<Map<string, UcInfo>> {
  const map = new Map<string, UcInfo>();
  if (ucIds.length === 0) return map;

  try {
    const { data } = await (supabase as any)
      .from("units_consumidoras")
      .select("id, nome, cliente_id, concessionaria_id, tipo_ligacao")
      .in("id", ucIds);
    if (data) {
      for (const u of data) {
        map.set(u.id, {
          id: u.id,
          nome: u.nome,
          clienteId: u.cliente_id ?? null,
          concessionariaId: u.concessionaria_id ?? null,
          tipoLigacao: u.tipo_ligacao ?? null,
        });
      }
      return map;
    }
  } catch {
    // coluna inexistente — segue para a query sem ela
  }

  const { data: fallback } = await supabase
    .from("units_consumidoras")
    .select("id, nome, cliente_id, concessionaria_id")
    .in("id", ucIds);
  for (const u of fallback ?? []) {
    map.set(u.id, {
      id: u.id,
      nome: u.nome,
      clienteId: u.cliente_id,
      concessionariaId: u.concessionaria_id,
      tipoLigacao: null,
    });
  }
  return map;
}

async function loadInvoicesDoMes(
  ucIds: string[],
  ano: number,
  mes: number
): Promise<Map<string, InvoiceInfo>> {
  const map = new Map<string, InvoiceInfo>();
  if (ucIds.length === 0) return map;

  const { data } = await supabase
    .from("unit_invoices")
    .select("id, unit_id, energy_consumed_kwh, bandeira_tarifaria, raw_extraction")
    .eq("reference_year", ano)
    .eq("reference_month", mes)
    .in("unit_id", ucIds);

  // Agrupa por unit_id — em caso de duplicidade, mantém a primeira
  for (const inv of data ?? []) {
    if (map.has(inv.unit_id)) continue;
    map.set(inv.unit_id, {
      id: inv.id,
      unitId: inv.unit_id,
      energyConsumedKwh: toNum(inv.energy_consumed_kwh),
      bandeiraTarifaria: inv.bandeira_tarifaria ? String(inv.bandeira_tarifaria) : null,
      rawExtraction: (inv.raw_extraction ?? {}) as Record<string, any>,
    });
  }
  return map;
}

async function loadClientes(clienteIds: string[]): Promise<Map<string, { id: string; nome: string }>> {
  const map = new Map<string, { id: string; nome: string }>();
  if (clienteIds.length === 0) return map;
  const { data } = await supabase.from("clientes").select("id, nome").in("id", clienteIds);
  for (const c of data ?? []) map.set(c.id, { id: c.id, nome: c.nome });
  return map;
}

async function loadConcessionarias(ids: string[]): Promise<Map<string, ConcessionariaInfo>> {
  const map = new Map<string, ConcessionariaInfo>();
  if (ids.length === 0) return map;
  const { data } = await supabase
    .from("concessionarias")
    .select(
      "id, nome, tarifa_energia, tarifa_fio_b, custo_disponibilidade_monofasico, custo_disponibilidade_bifasico, custo_disponibilidade_trifasico"
    )
    .in("id", ids);
  for (const c of data ?? []) {
    map.set(c.id, {
      id: c.id,
      nome: c.nome,
      tarifaEnergia: toNum(c.tarifa_energia),
      tarifaFioB: toNum(c.tarifa_fio_b),
      custoDisponibilidadeMonofasico: toNum(c.custo_disponibilidade_monofasico),
      custoDisponibilidadeBifasico: toNum(c.custo_disponibilidade_bifasico),
      custoDisponibilidadeTrifasico: toNum(c.custo_disponibilidade_trifasico),
    });
  }
  return map;
}

// ─── Helpers de resolução ─────────────────────────────────────────

/**
 * Resolve TE e TUSD (Fio B) da UC: raw_extraction da fatura > concessionária >
 * padrões (TE 0,85; Fio B 0,28×TE). Retorna também se caiu nos padrões (alerta).
 * A TUSD usada é o Fio B — único componente TUSD disponível no raw_extraction.
 */
function resolveTarifas(
  raw: Record<string, any>,
  concessionaria: ConcessionariaInfo | undefined
): { tarifaTe: number; tarifaTusd: number; usouTarifaPadrao: boolean } {
  let tarifaTe = toNum(raw.tarifa_energia_kwh);
  let tarifaTusd = toNum(raw.tarifa_fio_b_kwh);

  if (tarifaTe == null) tarifaTe = toNum(concessionaria?.tarifaEnergia);
  if (tarifaTusd == null) tarifaTusd = toNum(concessionaria?.tarifaFioB);

  if (tarifaTe == null || tarifaTusd == null) {
    const te = tarifaTe ?? DEFAULT_TARIFA_TE;
    const tusd = tarifaTusd ?? round2(DEFAULT_TARIFA_TE * DEFAULT_FIO_B_PERCENT);
    return { tarifaTe: te, tarifaTusd: tusd, usouTarifaPadrao: true };
  }
  return { tarifaTe, tarifaTusd, usouTarifaPadrao: false };
}

/**
 * Normaliza a fase da ligação (aceita "monofasico", "bifásico", "trifasico",
 * "1", "2", "3"...). Sem informação → trifásico (conservador) + flag de alerta.
 */
function resolveFase(raw: unknown): { fase: TipoFase; usouFasePadrao: boolean } {
  const s = String(raw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
  if (s.startsWith("mono") || s === "1") return { fase: "monofasico", usouFasePadrao: false };
  if (s.startsWith("bi") || s === "2") return { fase: "bifasico", usouFasePadrao: false };
  if (s.startsWith("tri") || s === "3") return { fase: "trifasico", usouFasePadrao: false };
  return { fase: "trifasico", usouFasePadrao: true };
}

/** Custo de disponibilidade (kWh) por fase — concessionária > padrões 30/50/100 */
function resolveCustoDisponibilidade(
  concessionaria: ConcessionariaInfo | undefined
): CustoDisponibilidade {
  return {
    monofasico: toNum(concessionaria?.custoDisponibilidadeMonofasico) ?? DEFAULT_CUSTO_DISPONIBILIDADE.monofasico,
    bifasico: toNum(concessionaria?.custoDisponibilidadeBifasico) ?? DEFAULT_CUSTO_DISPONIBILIDADE.bifasico,
    trifasico: toNum(concessionaria?.custoDisponibilidadeTrifasico) ?? DEFAULT_CUSTO_DISPONIBILIDADE.trifasico,
  };
}

/**
 * Resolve a regra GD do grupo: regra_gd (coluna nova) > categoria_gd legada
 * (gd1/gd2/gd3). null = nenhuma fonte → assumir GD_II + alerta.
 */
function resolveRegraGd(
  categoriaGd: string | null | undefined,
  regraGdRaw: string | null | undefined
): RegraGD | null {
  const raw = String(regraGdRaw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[.\-_]/g, "");
  if (/^gdiii$|^gd3$|^iii$|^3$/.test(raw)) return "GD_III";
  if (/^gdii$|^gd2$|^ii$|^2$/.test(raw)) return "GD_II";
  if (/^gdi$|^gd1$|^i$|^1$/.test(raw)) return "GD_I";

  const cat = String(categoriaGd ?? "")
    .trim()
    .toLowerCase();
  if (cat === "gd1") return "GD_I";
  if (cat === "gd2") return "GD_II";
  if (cat === "gd3") return "GD_III";
  return null;
}

/** Converte a bandeira tarifária da fatura em R$ (tarifa por kWh × consumo) */
function bandeiraToRs(bandeira: string | null | undefined, consumoKwh: number): number {
  const tarifaPorKwh: Record<string, number> = {
    verde: 0,
    amarela: 0.03,
    vermelha_1: 0.06,
    vermelha_2: 0.10,
  };
  const t = tarifaPorKwh[String(bandeira ?? "")] ?? 0;
  return round2(consumoKwh * t);
}

/** Medições da fatura (raw_extraction): leitura anterior/atual e dias */
function buildMedicoes(raw: Record<string, any>): FaturaPropriaPreview["medicoes"] {
  return [
    {
      label: "Leitura anterior (consumo)",
      leituraAnterior: toNum(raw.leitura_anterior_03),
      leituraAtual: null,
      dias: null,
    },
    {
      label: "Leitura atual (consumo)",
      leituraAnterior: null,
      leituraAtual: toNum(raw.leitura_atual_03),
      dias: null,
    },
    {
      label: "Dias",
      leituraAnterior: null,
      leituraAtual: null,
      dias: toNum(raw.dias_leitura),
    },
  ];
}

// ─── Helpers utilitários ──────────────────────────────────────────

function toNum(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addAlerta(map: Map<string, string[]>, ucId: string, msg: string): void {
  const lista = map.get(ucId);
  if (lista) {
    if (!lista.includes(msg)) lista.push(msg);
  } else {
    map.set(ucId, [msg]);
  }
}

function addAlertaSimples(lista: string[], msg: string): void {
  if (!lista.includes(msg)) lista.push(msg);
}
