// ──────────────────────────────────────────────────────────────────────────────
// creditPricingEngine — Precificação do crédito GD para fatura própria
// Camada sobre calcGrupoB: valor do crédito por regime (GD1 integral / GD2 Fio B
// escalonado) + margem do operador sobre o crédito repassado ao cliente.
// Funções PURAS e determinísticas — sem I/O. Testável isoladamente.
// ──────────────────────────────────────────────────────────────────────────────
import {
  calcGrupoB,
  resolveFioBForYear,
  type CalcGrupoBResult,
  type CustoDisponibilidade,
  type RegraGD,
  type TariffComponentes,
  type TipoFase,
} from "./calcGrupoB";

export interface CreditPricingInput {
  /** kWh compensados atribuídos ao beneficiário nesta usina */
  compensatedKwh: number;
  /** Regime da usina geradora (Lei 14.300) — GD_I integral até 2045, GD_II Fio B escalonado */
  regraGd: RegraGD;
  /** Componentes tarifários da UC beneficiária (TE + TUSD Fio B da Coelba) */
  tariff: TariffComponentes;
  fase: TipoFase;
  custoDisponibilidade: CustoDisponibilidade;
  /** Ano da competência — define o % de Fio B cobrado (2026=60%, 2027=75%, 2028=90%) */
  ano: number;
  /** Margem do operador sobre o crédito (20 = retém 20%, repassa 80% ao cliente) */
  margemPercent: number;
  /** Override do % de Fio B cobrado (fio_b_escalonamento do banco) */
  fioBPercentCobradoOverride?: number | null;
}

export interface CreditPricingResult {
  /** Valor do crédito calculado (R$/kWh) — já com Fio B do regime */
  valorCreditoKwh: number;
  /** Valor total do crédito (R$) a preço cheio — o que a Coelba abate */
  valorCreditoTotal: number;
  /** Preço repassado ao cliente (R$/kWh) = valorCreditoKwh × (1 − margem) */
  valorRepassadoKwh: number;
  /** Valor que o cliente vê na fatura própria (R$) */
  valorRepassado: number;
  /** Margem retida pelo operador (R$) = valorCreditoTotal − valorRepassado */
  margemOperador: number;
  /** % de Fio B cobrado aplicado (null = regra nova 2029+ não modelada) */
  fioBPercentCobrado: number | null;
  /** Resultado completo do calcGrupoB (auditoria/detalhe) */
  calcResult: CalcGrupoBResult;
}

/**
 * Precifica o crédito de uma usina para a fatura própria de um beneficiário.
 * Usa calcGrupoB como fonte única de valor de crédito (TE + Fio B conforme regime).
 * Margem aplicada por cima: repassado = crédito × (1 − margem/100).
 */
export function priceCreditForFaturaPropria(input: CreditPricingInput): CreditPricingResult {
  const {
    compensatedKwh,
    regraGd,
    tariff,
    fase,
    custoDisponibilidade,
    ano,
    margemPercent,
    fioBPercentCobradoOverride,
  } = input;

  // calcGrupoB trunca a compensação ao consumo compensável; aqui o kWh já vem
  // alocado (gd_monthly_allocations.compensated_kwh), então geracao = compensatedKwh
  // com consumo folgado para não truncar indevidamente.
  const calcResult = calcGrupoB({
    regra: regraGd,
    fase,
    geracao_mensal_kwh: compensatedKwh,
    consumo_mensal_kwh: compensatedKwh + 1, // consumo folgado: compensação = alocada
    tariff,
    custo_disponibilidade: custoDisponibilidade,
    ano,
    fioBPercentCobradoOverride,
  });

  const valorCreditoKwh = calcResult.valor_credito_kwh;
  const valorCreditoTotal = round2(compensatedKwh * valorCreditoKwh);
  const fator = Math.max(0, 1 - (margemPercent || 0) / 100);
  const valorRepassadoKwh = valorCreditoKwh * fator;
  const valorRepassado = round2(compensatedKwh * valorRepassadoKwh);

  return {
    valorCreditoKwh,
    valorCreditoTotal,
    valorRepassadoKwh,
    valorRepassado,
    margemOperador: round2(valorCreditoTotal - valorRepassado),
    fioBPercentCobrado: resolveFioBForYear(ano, fioBPercentCobradoOverride),
    calcResult,
  };
}

/**
 * Monta os totais consolidados da fatura própria de um beneficiário a partir do
 * breakdown por usina. Modelo econômico:
 *  - fatura_sem_desconto = consumo × tarifa + taxas (contrafactual sem crédito)
 *  - fatura_com_desconto  = fatura_sem_desconto − Σ crédito repassado
 *  - economia_cliente     = Σ crédito repassado (o que o cliente deixa de pagar)
 *  - margem_operador      = Σ (crédito cheio − crédito repassado)
 */
export function consolidateFaturaPropria(params: {
  consumoTeKwh: number;
  consumoTusdKwh: number;
  tarifaTe: number;
  tarifaTusd: number;
  custoDisponibilidadeRs: number;
  bandeiraRs: number;
  iluminacaoPublicaRs: number;
  creditos: CreditPricingResult[];
}): {
  faturaSemDesconto: number;
  faturaComDesconto: number;
  economiaCliente: number;
  margemOperador: number;
} {
  const consumoRs =
    params.consumoTeKwh * params.tarifaTe +
    params.consumoTusdKwh * params.tarifaTusd;

  const creditosCheio = params.creditos.reduce((s, c) => s + c.valorCreditoTotal, 0);
  const creditosRepassado = params.creditos.reduce((s, c) => s + c.valorRepassado, 0);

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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
