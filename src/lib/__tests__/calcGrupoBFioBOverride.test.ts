import { describe, it, expect } from "vitest";
import {
  calcGrupoB,
  resolveFioBForYear,
  type TariffComponentes,
  type CustoDisponibilidade,
} from "../calcGrupoB";

// ──────────────────────────────────────────────────────────────────────────────
// calcGrupoB — Fio B override (fioBPercentCobradoOverride)
// O override do banco (fio_b_escalonamento) deve substituir a tabela hardcoded
// de escalonamento por ano (Lei 14.300).
// ──────────────────────────────────────────────────────────────────────────────

const TARIFF: TariffComponentes = {
  te_kwh: 0.376,
  tusd_fio_b_kwh: 0.76,
  origem: "ANEEL",
  precisao: "exato",
};

const CUSTO_DISP: CustoDisponibilidade = { monofasico: 0, bifasico: 0, trifasico: 0 };

const BASE = {
  regra: "GD_II" as const,
  fase: "monofasico" as const,
  geracao_mensal_kwh: 1000,
  consumo_mensal_kwh: 1000,
  tariff: TARIFF,
  custo_disponibilidade: CUSTO_DISP,
};

describe("calcGrupoB — override de Fio B cobrado", () => {
  it("fioBPercentCobradoOverride 0.75 com ano 2026 → fio_b_percent_cobrado = 0.75 (não 0.60)", () => {
    const r = calcGrupoB({ ...BASE, ano: 2026, fioBPercentCobradoOverride: 0.75 });

    // Override vence a tabela hardcoded (2026 = 0.60)
    expect(r.fio_b_percent_cobrado).toBe(0.75);
    expect(r.regra_nao_modelada).toBe(false);
    // 0.376 + 0.76 × (1 − 0.75) = 0.376 + 0.19 = 0.566
    expect(r.valor_credito_kwh).toBeCloseTo(0.566, 6);
    expect(r.valor_credito_breakdown.fio_b_compensado).toBeCloseTo(0.19, 6);
  });

  it("fioBPercentCobradoOverride 0 → Fio B 100% compensado para GD_II", () => {
    const r = calcGrupoB({ ...BASE, ano: 2026, fioBPercentCobradoOverride: 0 });

    expect(r.fio_b_percent_cobrado).toBe(0);
    // 0.376 + 0.76 × 1.0 = 1.136 — equivalente ao crédito cheio do GD_I
    expect(r.valor_credito_kwh).toBeCloseTo(1.136, 6);
    expect(r.valor_credito_breakdown.fio_b_compensado).toBeCloseTo(0.76, 6);
    // Sem alerta de "100% cobrado" (alerta só quando compensação = 0)
    expect(r.alertas.some((a) => a.includes("100% cobrado"))).toBe(false);
  });

  it("resolveFioBForYear: override > tabela > null (2029+)", () => {
    expect(resolveFioBForYear(2026, 0.75)).toBe(0.75);       // override
    expect(resolveFioBForYear(2026, null)).toBe(0.60);       // tabela
    expect(resolveFioBForYear(2027, undefined)).toBe(0.75);  // tabela
    expect(resolveFioBForYear(2029, undefined)).toBeNull();  // regra nova
    expect(resolveFioBForYear(2029, 0.5)).toBe(0.5);         // override resgata 2029+
  });
});
