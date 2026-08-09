// §16: Queries só em hooks — NUNCA em componentes
// §23: staleTime obrigatório
//
// Hooks para o módulo de Fatura Própria (geração de faturas com GD).
// Contrato das tabelas: supabase/migrations/20260803130000_fatura-propria-tables.sql
//
// TODO: `faturas_proprias`, `fatura_propria_line_items`, `fatura_propria_medicoes`
// e `fatura_propria_allocation_runs` ainda não existem em
// src/integrations/supabase/types.ts (gerenciado por outro agente).
// Enquanto isso, os builders são tipados com `as any` localmente —
// remover os casts quando os tipos forem gerados.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

const STALE_TIME = 1000 * 60 * 5; // 5 min

// ─── Tipos de linha / medição / fatura (contrato da migration) ──────

export interface FaturaPropriaLineItem {
  id: string;
  fatura_propria_id: string;
  tipo:
    | "consumo_te"
    | "consumo_tusd"
    | "credito_usina"
    | "bandeira"
    | "iluminacao_publica"
    | "custo_disponibilidade"
    | "outros_encargos";
  label: string;
  usina_id: string | null;
  regra_gd: string | null;
  valor_unitario: number;
  quantidade: number;
  valor_total: number;
  ordem: number;
}

export interface FaturaPropriaMedicao {
  id: string;
  fatura_propria_id: string;
  label: string;
  leitura_anterior: number | null;
  leitura_atual: number | null;
  constante: number | null;
  dias: number | null;
  consumo_registrado: number | null;
}

/** Fatura Coelba vinculada via FK coelba_invoice_id → unit_invoices(id). */
export interface UnitInvoiceRef {
  id: string;
  energy_consumed_kwh: number | null;
  compensated_kwh: number | null;
  energy_injected_kwh: number | null;
  due_date: string | null;
  bandeira_tarifaria: string | null;
  identifier_extracted: string | null;
  has_file: boolean;
}

export type FaturaPropriaStatus =
  | "rascunho"
  | "emitida"
  | "paga"
  | "cancelada";

export interface FaturaPropriaRow {
  id: string;
  tenant_id: string;
  uc_id: string;
  cliente_id: string | null;
  reference_month: number;
  reference_year: number;
  status: FaturaPropriaStatus;
  fatura_sem_desconto: number;
  fatura_com_desconto: number;
  economia_total: number;
  economia_percentual: number;
  margem_operador: number;
  coelba_invoice_id: string | null;
  recebimento_id: string | null;
  pdf_file_url: string | null;
  issued_at: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
  unit_invoices?: UnitInvoiceRef | null;
  fatura_propria_line_items?: FaturaPropriaLineItem[];
  fatura_propria_medicoes?: FaturaPropriaMedicao[];
}

export interface FaturasPropriasParams {
  ucId?: string;
  year?: number;
  month?: number;
  status?: string;
}

/** Lista faturas próprias — mais recentes primeiro (ano/mês desc). */
export function useFaturasProprias(params?: FaturasPropriasParams) {
  return useQuery({
    queryKey: ["faturas-proprias", params],
    queryFn: async () => {
      // TODO: remover cast `as any` quando types.ts tiver as tabelas do módulo
      let q = (supabase.from("faturas_proprias" as any) as any)
        .select("*, unit_invoices!coelba_invoice_id(*)")
        .order("reference_year", { ascending: false })
        .order("reference_month", { ascending: false });

      if (params?.ucId) q = q.eq("uc_id", params.ucId);
      if (params?.year) q = q.eq("reference_year", params.year);
      if (params?.month) q = q.eq("reference_month", params.month);
      if (params?.status && params.status !== "all")
        q = q.eq("status", params.status);

      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as FaturaPropriaRow[];
    },
    staleTime: STALE_TIME,
  });
}

/** Detalhe de uma fatura própria: linhas do demonstrativo + medições. */
export function useFaturaPropriaById(id: string, enabled = true) {
  return useQuery({
    queryKey: ["faturas-proprias", "detalhe", id],
    queryFn: async () => {
      // TODO: remover cast `as any` quando types.ts tiver as tabelas do módulo
      const { data, error } = await (
        supabase.from("faturas_proprias" as any) as any
      )
        .select(
          `*,
          fatura_propria_line_items(*),
          fatura_propria_medicoes(*)`
        )
        .eq("id", id)
        .single();
      if (error) throw error;
      return data as FaturaPropriaRow | null;
    },
    staleTime: STALE_TIME,
    enabled: !!id && enabled,
  });
}

// ─── Geração (edge function) ──────────────────────────────────────

export interface GenerateFaturaPropriaParams {
  reference_year: number;
  reference_month: number;
  preview_only?: boolean;
  uc_ids?: string[];
  create_recebimento?: boolean;
  margem_default_percent?: number;
}

/**
 * Resultado da edge function `generate-fatura-propria`.
 * Contrato provisório — ajustar quando a função for publicada.
 */
export interface GenerateFaturaPropriaResult {
  success?: boolean;
  message?: string;
  faturas?: FaturaPropriaRow[];
  preview?: unknown;
}

/** Gera (ou pré-visualiza) faturas próprias via edge function. */
export function useGenerateFaturaPropria() {
  const queryClient = useQueryClient();

  return useMutation<GenerateFaturaPropriaResult, Error, GenerateFaturaPropriaParams>({
    mutationFn: async (params) => {
      const { data, error } = await supabase.functions.invoke(
        "generate-fatura-propria",
        { body: params }
      );
      if (error) throw error;
      return data as GenerateFaturaPropriaResult;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["faturas-proprias"] });
      toast.success("Fatura(s) própria(s) gerada(s) com sucesso");
    },
    onError: (err) => {
      toast.error("Erro ao gerar fatura própria", { description: err.message });
    },
  });
}

// ─── Runs de alocação (auditoria) ────────────────────────────────

export interface FaturaPropriaAllocationRun {
  id: string;
  tenant_id: string;
  reference_year: number;
  reference_month: number;
  status: "running" | "completed" | "failed";
  total_ucs: number;
  total_emitidas: number;
  total_erros: number;
  resumo: Record<string, unknown> | null;
  started_at: string;
  completed_at: string | null;
  triggered_by: string | null;
  notes: string | null;
}

/** Histórico de execuções de alocação — mais recente primeiro. */
export function useFaturaPropriaAllocationRuns() {
  return useQuery({
    queryKey: ["faturas-proprias", "allocation-runs"],
    queryFn: async () => {
      // TODO: remover cast `as any` quando types.ts tiver as tabelas do módulo
      const { data, error } = await (
        supabase.from("fatura_propria_allocation_runs" as any) as any
      )
        .select("*")
        .order("started_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as FaturaPropriaAllocationRun[];
    },
    staleTime: STALE_TIME,
  });
}

// ─── Cancelamento ─────────────────────────────────────────────────

/**
 * Cancela uma fatura própria — somente a partir de 'rascunho'/'emitida'
 * (o filtro `in` impede cancelamento de 'paga'/'cancelada' no próprio SQL).
 */
export function useCancelFaturaPropria() {
  const queryClient = useQueryClient();

  return useMutation<FaturaPropriaRow, Error, string>({
    mutationFn: async (id: string) => {
      // TODO: remover cast `as any` quando types.ts tiver as tabelas do módulo
      const { data, error } = await (
        supabase.from("faturas_proprias" as any) as any
      )
        .update({ status: "cancelada" })
        .eq("id", id)
        .in("status", ["rascunho", "emitida"])
        .select("*")
        .single();
      if (error) throw error;
      return data as FaturaPropriaRow;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["faturas-proprias"] });
      toast.success("Fatura cancelada");
    },
    onError: (err) => {
      toast.error("Erro ao cancelar fatura", { description: err.message });
    },
  });
}
