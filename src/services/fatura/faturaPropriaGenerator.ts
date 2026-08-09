/**
 * faturaPropriaGenerator — serviço puro de formatação/renderização da
 * Fatura Própria (modelo do Excel "Azi Dourado - Cond. Absolute.xlsx").
 *
 * Não faz I/O: recebe números calculados pela edge function
 * `generate-fatura-propria` e devolve as seções prontas para exibição:
 *   1. demonstrativoSemDesconto — itens com crédito GD a preço cheio
 *   2. demonstrativoComDesconto — itens com crédito GD a preço repassado
 *   3. resumoEconomia            — fatura sem/com desconto, economia R$ e %
 *   4. medicoes                  — leituras do medidor formatadas
 *
 * Governança:
 *   - SRP: funções puras, sem efeitos colaterais
 *   - SSOT de formatação: `@/lib/formatters/index` (formatBRL, formatKwh, roundCurrency)
 *   - Todos os valores monetários passam por roundCurrency (anti drift de float)
 */

import {
  formatBRL,
  formatKwh,
  roundCurrency,
} from "@/lib/formatters/index";

// ─── Tipos de entrada ─────────────────────────────────────────────

export interface UsinaBreakdownItem {
  /** Nome da usina geradora (ex.: "Azi Dourado") */
  usinaNome: string;
  /** Regra de GD (ex.: "Condomínio" / "Autoconsumo remoto") */
  regraGd: string;
  /** kWh compensados no mês pela usina */
  compensatedKwh: number;
  /** Valor do crédito por kWh a preço cheio (R$/kWh) */
  valorCreditoKwh: number;
  /** Valor repassado ao cliente por kWh (R$/kWh) */
  valorRepassadoKwh: number;
  /** Valor total repassado ao cliente (R$) — autoritativo p/ demonstrativo com desconto */
  valorRepassado: number;
}

export interface MedicaoInput {
  label: string;
  leituraAnterior: number | null;
  leituraAtual: number | null;
  constante: number | null;
  dias: number | null;
  consumoRegistrado: number | null;
}

export interface FaturaPropriaInput {
  /** Total da fatura sem desconto (crédito a preço cheio) */
  faturaSemDesconto: number;
  /** Total da fatura com desconto (crédito a preço repassado) */
  faturaComDesconto: number;
  /** Economia do cliente em R$ (fatura sem desconto − com desconto) */
  economiaCliente: number;
  /** Margem do operador em R$ */
  margemOperador: number;
  /** Consumo total do mês em kWh */
  consumoKwh: number;
  /** Tarifa TE em R$/kWh — linha "Consumo de Energia (TE)" */
  tarifaTe?: number | null;
  /** Tarifa TUSD em R$/kWh — linha "Consumo (TUSD)" */
  tarifaTusd?: number | null;
  /** Bandeira tarifária (ex.: "Verde", "Amarela", "Vermelha Patamar 1") */
  bandeiraTarifaria?: string | null;
  /** Valor da bandeira tarifária em R$ */
  valorBandeira?: number | null;
  /** Taxa de iluminação pública em R$ */
  iluminacaoPublica?: number | null;
  /** Margem do operador em % (opcional, p/ exibição) */
  descontoPercentual?: number | null;
  /** Créditos GD por usina — a preço cheio e a preço repassado */
  usinaBreakdown: UsinaBreakdownItem[];
  /** Leituras do medidor do mês */
  medicoes?: MedicaoInput[];
}

// ─── Tipos de saída ───────────────────────────────────────────────

export type FaturaLineTipo =
  | "consumo_te"
  | "consumo_tusd"
  | "credito_usina"
  | "bandeira"
  | "iluminacao_publica"
  | "custo_disponibilidade"
  | "outros_encargos";

export interface FaturaLineItem {
  tipo: FaturaLineTipo;
  label: string;
  /** kWh da linha (0 p/ linhas de valor fixo) */
  quantidade: number;
  /** R$/kWh ou 0 p/ linhas de valor fixo */
  valorUnitario: number;
  /** Valor da linha (créditos GD são negativos) */
  valorTotal: number;
}

export interface DemonstrativoSection {
  itens: FaturaLineItem[];
  total: number;
}

export interface ResumoEconomia {
  faturaSemDesconto: number;
  faturaComDesconto: number;
  /** Economia em R$ (sem desconto − com desconto) */
  economiaRs: number;
  /** Economia em % sobre a fatura sem desconto */
  economiaPercentual: number;
}

/** Medição já formatada para exibição (strings pt-BR). */
export interface MedicaoRow {
  label: string;
  leituraAnterior: string;
  leituraAtual: string;
  constante: string;
  dias: string;
  consumoRegistrado: string;
}

export interface FaturaPropriaFormatada {
  demonstrativoSemDesconto: DemonstrativoSection;
  demonstrativoComDesconto: DemonstrativoSection;
  resumoEconomia: ResumoEconomia;
  medicoes: MedicaoRow[];
}

// ─── Formatação (delegada ao SSOT) ────────────────────────────────

/**
 * Formata valor monetário pt-BR: "R$ 1.234,56" ("—" p/ null/undefined).
 * Delega ao formatador canônico formatBRL (src/lib/formatters).
 */
export function formatCurrencyBR(value: number | null | undefined): string {
  return formatBRL(value);
}

/**
 * Formata kWh pt-BR: "1.234,6 kWh" ("—" p/ null/undefined).
 * Delega ao formatador canônico formatKwh (src/lib/formatters/index).
 */
export function formatKwhBR(
  value: number | null | undefined,
  decimals = 1
): string {
  return formatKwh(value, decimals);
}

// ─── Montagem do demonstrativo ────────────────────────────────────

function linhaConsumoTe(consumoKwh: number, tarifaTe: number | null | undefined): FaturaLineItem | null {
  if (tarifaTe == null) return null;
  return {
    tipo: "consumo_te",
    label: "Consumo de Energia (TE)",
    quantidade: roundCurrency(consumoKwh),
    valorUnitario: tarifaTe,
    valorTotal: roundCurrency(consumoKwh * tarifaTe),
  };
}

function linhaConsumoTusd(consumoKwh: number, tarifaTusd: number | null | undefined): FaturaLineItem | null {
  if (tarifaTusd == null) return null;
  return {
    tipo: "consumo_tusd",
    label: "Consumo (TUSD)",
    quantidade: roundCurrency(consumoKwh),
    valorUnitario: tarifaTusd,
    valorTotal: roundCurrency(consumoKwh * tarifaTusd),
  };
}

/**
 * Crédito GD por usina — a preço cheio (sem desconto) ou repassado (com desconto).
 * `aPrecoCheio = true` usa compensatedKwh × valorCreditoKwh; senão usa o
 * valorRepassado fornecido (autoritativo). Valor sempre negativo (abate a fatura).
 */
function linhasCreditoUsina(
  breakdown: UsinaBreakdownItem[],
  aPrecoCheio: boolean
): FaturaLineItem[] {
  return breakdown.map((u) => {
    const valorTotal = aPrecoCheio
      ? roundCurrency(u.compensatedKwh * u.valorCreditoKwh)
      : roundCurrency(u.valorRepassado);
    return {
      tipo: "credito_usina",
      label: `Crédito GD — ${u.usinaNome} (${u.regraGd})`,
      quantidade: roundCurrency(u.compensatedKwh),
      valorUnitario: aPrecoCheio ? u.valorCreditoKwh : u.valorRepassadoKwh,
      valorTotal: -Math.abs(valorTotal),
    };
  });
}

function linhaBandeira(
  bandeiraTarifaria: string | null | undefined,
  valorBandeira: number | null | undefined
): FaturaLineItem | null {
  if (valorBandeira == null || valorBandeira <= 0) return null;
  return {
    tipo: "bandeira",
    label: `Bandeira Tarifária (${bandeiraTarifaria ?? "—"})`,
    quantidade: 0,
    valorUnitario: 0,
    valorTotal: roundCurrency(valorBandeira),
  };
}

function linhaIluminacaoPublica(valor: number | null | undefined): FaturaLineItem | null {
  if (valor == null || valor <= 0) return null;
  return {
    tipo: "iluminacao_publica",
    label: "Contribuição Iluminação Pública",
    quantidade: 0,
    valorUnitario: 0,
    valorTotal: roundCurrency(valor),
  };
}

function montarDemonstrativo(
  fatura: FaturaPropriaInput,
  aPrecoCheio: boolean
): DemonstrativoSection {
  const itens: FaturaLineItem[] = [
    linhaConsumoTe(fatura.consumoKwh, fatura.tarifaTe),
    linhaConsumoTusd(fatura.consumoKwh, fatura.tarifaTusd),
    ...linhasCreditoUsina(fatura.usinaBreakdown, aPrecoCheio),
    linhaBandeira(fatura.bandeiraTarifaria, fatura.valorBandeira),
    linhaIluminacaoPublica(fatura.iluminacaoPublica),
  ].filter((l): l is FaturaLineItem => l !== null);

  const total = roundCurrency(
    itens.reduce((acc, item) => acc + item.valorTotal, 0)
  );

  return { itens, total };
}

// ─── Montagem das medições ────────────────────────────────────────

const DASH = "—";

function numeroOuDash(value: number | null | undefined): string {
  return value == null ? DASH : String(Math.round(value));
}

function montarMedicoes(medicoes: MedicaoInput[] | undefined): MedicaoRow[] {
  return (medicoes ?? []).map((m) => ({
    label: m.label,
    leituraAnterior: formatKwhBR(m.leituraAnterior),
    leituraAtual: formatKwhBR(m.leituraAtual),
    constante: numeroOuDash(m.constante),
    dias: numeroOuDash(m.dias),
    consumoRegistrado: formatKwhBR(m.consumoRegistrado),
  }));
}

// ─── API principal ────────────────────────────────────────────────

/**
 * Renderiza a Fatura Própria no padrão do Excel "Azi Dourado - Cond. Absolute.xlsx":
 * demonstrativo sem desconto (crédito a preço cheio), demonstrativo com desconto
 * (crédito a preço repassado), resumo de economia e medições.
 *
 * Função pura — não toca banco, storage nem API.
 */
export function formatFaturaPropria(fatura: FaturaPropriaInput): FaturaPropriaFormatada {
  const demonstrativoSemDesconto = montarDemonstrativo(fatura, true);
  const demonstrativoComDesconto = montarDemonstrativo(fatura, false);

  const economiaRs = roundCurrency(
    fatura.faturaSemDesconto - fatura.faturaComDesconto
  );
  const economiaPercentual =
    fatura.faturaSemDesconto > 0
      ? roundCurrency((economiaRs / fatura.faturaSemDesconto) * 100)
      : 0;

  return {
    demonstrativoSemDesconto,
    demonstrativoComDesconto,
    resumoEconomia: {
      faturaSemDesconto: roundCurrency(fatura.faturaSemDesconto),
      faturaComDesconto: roundCurrency(fatura.faturaComDesconto),
      economiaRs,
      economiaPercentual,
    },
    medicoes: montarMedicoes(fatura.medicoes),
  };
}
