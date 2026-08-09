import { describe, it, expect } from "vitest";
import {
  priceCreditForFaturaPropria,
  consolidateFaturaPropria,
  type CreditPricingInput,
} from "../creditPricingEngine";
import type { TariffComponentes, CustoDisponibilidade } from "../calcGrupoB";

// ──────────────────────────────────────────────────────────────────────────────
// creditPricingEngine — Precificação do crédito GD para fatura própria
// Fixture base: tarifa Coelba (TE 0.376 + Fio B 0.76), margem do operador 20%
// (repassa 80% ao cliente), custo de disponibilidade zero (sem truncamento da
// compensação no calcGrupoB, já que o kWh alocado vem do banco).
// ──────────────────────────────────────────────────────────────────────────────

const TARIFF: TariffComponentes = {
  te_kwh: 0.376,
  tusd_fio_b_kwh: 0.76,
  origem: "ANEEL",
  precisao: "exato",
};

const CUSTO_DISP: CustoDisponibilidade = { monofasico: 0, bifasico: 0, trifasico: 0 };

const BASE_INPUT = {
  tariff: TARIFF,
  fase: "monofasico" as const,
  custoDisponibilidade: CUSTO_DISP,
  margemPercent: 20,
};

function price(overrides: Partial<CreditPricingInput>): ReturnType<typeof priceCreditForFaturaPropria> {
  return priceCreditForFaturaPropria({ ...BASE_INPUT, ...overrides } as CreditPricingInput);
}

describe("priceCreditForFaturaPropria", () => {
  it("GD1 usina: crédito cheio TE + Fio B (valor_credito_kwh = te + fio_b)", () => {
    const r = price({ regraGd: "GD_I", compensatedKwh: 3289, ano: 2026 });

    // 0.376 + 0.76 = 1.136 R$/kWh
    expect(r.valorCreditoKwh).toBeCloseTo(1.136, 6);
    expect(r.calcResult.valor_credito_breakdown.fio_b_compensado).toBeCloseTo(0.76, 6);
    expect(r.fioBPercentCobrado).toBe(0.60); // escalonamento do ano — GD I ignora na prática
    expect(r.calcResult.regra_aplicada).toBe("GD_I");

    // 3289 × 1.136 = 3736.304 → 3736.30 (fatura própria real da Coelba)
    expect(r.valorCreditoTotal).toBeCloseTo(3736.3, 2);
    // margem 20%: repassa 80% → 0.9088 R$/kWh
    expect(r.valorRepassadoKwh).toBeCloseTo(0.9088, 6);
    expect(r.valorRepassado).toBeCloseTo(2989.04, 2); // 3289 × 0.9088 = 2989.0432
    expect(r.margemOperador).toBeCloseTo(747.26, 2);  // 3736.30 − 2989.04
  });

  it("GD1 usina: match exato da fatura Coelba (injetada 3289 × 1.13598 = 3736.24)", () => {
    // A fatura real usa 1.13598 R$/kWh (fio_b ≈ 0.75998) → total 3736.24
    const tariffReal: TariffComponentes = { ...TARIFF, tusd_fio_b_kwh: 0.75998 };
    const r = priceCreditForFaturaPropria({
      ...BASE_INPUT,
      regraGd: "GD_I",
      compensatedKwh: 3289,
      ano: 2026,
      tariff: tariffReal,
    });

    expect(r.valorCreditoKwh).toBeCloseTo(1.13598, 6);
    expect(r.valorCreditoTotal).toBeCloseTo(3736.24, 2); // 3289 × 1.13598 = 3736.23822
  });

  it("GD2 usina ano 2026: Fio B 60% cobrado → 40% compensado", () => {
    const r = price({ regraGd: "GD_II", compensatedKwh: 1000, ano: 2026 });

    expect(r.fioBPercentCobrado).toBe(0.60);
    // 0.376 + 0.76 × 0.40 = 0.68 R$/kWh
    expect(r.valorCreditoKwh).toBeCloseTo(0.68, 6);
    expect(r.calcResult.valor_credito_breakdown.fio_b_compensado).toBeCloseTo(0.304, 6);

    // margem 20% → repassado 0.68 × 0.8 = 0.544 R$/kWh
    expect(r.valorRepassadoKwh).toBeCloseTo(0.544, 6);
    expect(r.valorCreditoTotal).toBeCloseTo(680, 2);
    expect(r.valorRepassado).toBeCloseTo(544, 2);
    expect(r.margemOperador).toBeCloseTo(136, 2);
  });

  it("GD2 ano 2027 com override 0.75: usa o override (0.75 = tabela, sem surpresa)", () => {
    const r = price({ regraGd: "GD_II", compensatedKwh: 1000, ano: 2027, fioBPercentCobradoOverride: 0.75 });

    expect(r.fioBPercentCobrado).toBe(0.75);
    // 0.376 + 0.76 × 0.25 = 0.566 R$/kWh
    expect(r.valorCreditoKwh).toBeCloseTo(0.566, 6);
    expect(r.valorRepassadoKwh).toBeCloseTo(0.4528, 6);
  });

  it("GD2 com override 0.75 sobrepõe o ano hardcoded (ano 2026 → 0.75, não 0.60)", () => {
    const r = price({ regraGd: "GD_II", compensatedKwh: 1000, ano: 2026, fioBPercentCobradoOverride: 0.75 });

    expect(r.fioBPercentCobrado).toBe(0.75); // tabela 2026 seria 0.60
    expect(r.valorCreditoKwh).toBeCloseTo(0.566, 6);
  });

  it("GD2 ano 2029 sem override: regra nova não modelada → fallback 90% cobrado", () => {
    const r = price({ regraGd: "GD_II", compensatedKwh: 1000, ano: 2029 });

    expect(r.fioBPercentCobrado).toBeNull();
    expect(r.calcResult.regra_nao_modelada).toBe(true);
    expect(r.calcResult.alertas.join(" ")).toContain("não modelada");
    // fallback conservador: 0.90 cobrado → 0.10 compensado → 0.376 + 0.076 = 0.452
    expect(r.valorCreditoKwh).toBeCloseTo(0.452, 6);
    expect(r.calcResult.fio_b_percent_cobrado).toBeNull();
  });

  it("compensatedKwh = 0: créditos zerados e margem zero", () => {
    const r = price({ regraGd: "GD_II", compensatedKwh: 0, ano: 2026 });

    // preço por kWh continua calculado, mas totais zeram
    expect(r.valorCreditoKwh).toBeCloseTo(0.68, 6);
    expect(r.valorCreditoTotal).toBe(0);
    expect(r.valorRepassado).toBe(0);
    expect(r.margemOperador).toBe(0);
    expect(r.calcResult.energia_compensada_kwh).toBe(0);
  });

  it("arredonda valores monetários para 2 casas", () => {
    const r = price({ regraGd: "GD_I", compensatedKwh: 7, ano: 2026 });

    // 7 × 1.136 = 7.952 → 7.95 (round-half-away via Math.round)
    expect(r.valorCreditoTotal).toBe(7.95);
    // 7 × 0.9088 = 6.3616 → 6.36
    expect(r.valorRepassado).toBe(6.36);
    expect(r.margemOperador).toBe(1.59); // 7.95 − 6.36
  });
});

describe("consolidateFaturaPropria", () => {
  it("2 usinas (GD1 + GD2) + consumo + taxas: totais da fatura própria", () => {
    const gd1 = price({ regraGd: "GD_I", compensatedKwh: 1000, ano: 2026 });
    // 1000 × 1.136 = 1136.00 cheio; repassado 908.80; margem 227.20
    const gd2 = price({ regraGd: "GD_II", compensatedKwh: 500, ano: 2026 });
    // 500 × 0.68 = 340.00 cheio; repassado 272.00; margem 68.00

    const result = consolidateFaturaPropria({
      consumoTeKwh: 1200,
      consumoTusdKwh: 1200,
      tarifaTe: 0.5,
      tarifaTusd: 0.2,
      custoDisponibilidadeRs: 50,
      bandeiraRs: 10,
      iluminacaoPublicaRs: 15,
      creditos: [gd1, gd2],
    });

    // fatura_sem_desconto = consumo (600 + 240) + taxas (50 + 10 + 15)
    expect(result.faturaSemDesconto).toBeCloseTo(915, 2);
    // fatura_com_desconto = sem − Σ repassado (908.80 + 272.00) → crédito cobre a fatura
    expect(result.faturaComDesconto).toBeCloseTo(-265.8, 2);
    // economia_cliente = Σ repassado
    expect(result.economiaCliente).toBeCloseTo(1180.8, 2);
    // margem_operador = Σ (cheio − repassado) = 227.20 + 68.00
    expect(result.margemOperador).toBeCloseTo(295.2, 2);
  });

  it("sem créditos: faturaComDesconto = faturaSemDesconto, economia zero", () => {
    const result = consolidateFaturaPropria({
      consumoTeKwh: 100,
      consumoTusdKwh: 100,
      tarifaTe: 0.5,
      tarifaTusd: 0.2,
      custoDisponibilidadeRs: 50,
      bandeiraRs: 10,
      iluminacaoPublicaRs: 15,
      creditos: [],
    });

    expect(result.faturaSemDesconto).toBeCloseTo(145, 2);   // 70 + 75
    expect(result.faturaComDesconto).toBeCloseTo(145, 2);
    expect(result.economiaCliente).toBe(0);
    expect(result.margemOperador).toBe(0);
  });
});
