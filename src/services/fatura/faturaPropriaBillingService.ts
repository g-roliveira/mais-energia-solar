import { supabase } from "@/integrations/supabase/client";
import { addDays, addMonths } from "date-fns";

// Contrato da tabela `faturas_proprias` — supabase/migrations/20260803130000_fatura-propria-tables.sql
// TODO: remover casts `as any` quando types.ts tiver as tabelas do módulo (gerenciado por outro agente).
interface FaturaPropriaMin {
  id: string;
  cliente_id: string | null;
  uc_id: string;
  fatura_com_desconto: number;
  status: string;
}

/**
 * Cria um recebimento (conta corrente) a partir de uma fatura própria.
 *
 * Fluxo:
 *  1. Carrega a fatura própria (id, cliente_id, uc_id, valor, status)
 *  2. Insere o recebimento (tenant_id implícito via default da coluna/RLS)
 *  3. Insere as parcelas (vencimento: hoje + 10 dias + (i-1) meses)
 *  4. Vincula o recebimento de volta na fatura própria (recebimento_id)
 *
 * Retorna o id do recebimento criado.
 */
export async function createRecebimentoFromFaturaPropria(
  faturaPropriaId: string,
  options?: { numeroParcelas?: number }
): Promise<{ recebimentoId: string }> {
  // 1. Carrega a fatura própria
  const { data: fatura, error: faturaErr } = await (
    supabase.from("faturas_proprias" as any) as any
  )
    .select("id, cliente_id, uc_id, fatura_com_desconto, status")
    .eq("id", faturaPropriaId)
    .maybeSingle();

  if (faturaErr) throw faturaErr;

  const faturaRow = fatura as FaturaPropriaMin | null;
  if (!faturaRow) {
    throw new Error("Fatura própria não encontrada.");
  }

  if (faturaRow.status !== "emitida" && faturaRow.status !== "rascunho") {
    throw new Error(
      `Fatura própria no status "${faturaRow.status}" não pode gerar recebimento (somente 'emitida' ou 'rascunho').`
    );
  }

  const valorTotal = Number(faturaRow.fatura_com_desconto ?? 0);
  if (valorTotal <= 0) {
    throw new Error("Fatura própria sem valor a cobrar (fatura_com_desconto inválido).");
  }

  const numeroParcelas = Math.max(1, options?.numeroParcelas ?? 1);

  // 2. Insere o recebimento
  // tenant_id fica implícito via default da coluna + RLS
  // `origem` e `fatura_propria_id` ainda não existem em types.ts — cast as any
  const { data: recebimento, error: recErr } = await supabase
    .from("recebimentos")
    .insert({
      cliente_id: faturaRow.cliente_id ?? null,
      unit_id: faturaRow.uc_id,
      valor_total: valorTotal,
      numero_parcelas: numeroParcelas,
      forma_pagamento_acordada: "boleto",
      data_acordo: new Date().toISOString(),
      status: "pendente",
      origem: "fatura_propria",
      fatura_propria_id: faturaPropriaId,
    } as any)
    .select("id")
    .single();

  if (recErr) throw recErr;
  const recebimentoId = recebimento.id;

  // 3. Insere as parcelas (1..N)
  // Valor base arredondado em centavos; a última parcela absorve a sobra.
  const valorBase = Math.round((valorTotal / numeroParcelas) * 100) / 100;
  const hoje = new Date();

  const parcelas = Array.from({ length: numeroParcelas }, (_, idx) => {
    const i = idx + 1;
    const ehUltima = i === numeroParcelas;
    const valor = ehUltima
      ? Math.round((valorTotal - valorBase * (numeroParcelas - 1)) * 100) / 100
      : valorBase;
    const vencimento = addMonths(addDays(hoje, 10), i - 1);

    return {
      recebimento_id: recebimentoId,
      numero_parcela: i,
      valor,
      data_vencimento: formatDateLocal(vencimento),
      status: "pendente",
    };
  });

  const { error: parcErr } = await supabase.from("parcelas").insert(parcelas);
  if (parcErr) throw parcErr;

  // 4. Vincula o recebimento na fatura própria (link reverso)
  const { error: linkErr } = await (
    supabase.from("faturas_proprias" as any) as any
  )
    .update({ recebimento_id: recebimentoId })
    .eq("id", faturaPropriaId);

  if (linkErr) throw linkErr;

  return { recebimentoId };
}

/** Formata a data no fuso local como YYYY-MM-DD (evita desvio de UTC no toISOString). */
function formatDateLocal(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}
