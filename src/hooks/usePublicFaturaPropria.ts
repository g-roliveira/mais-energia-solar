/**
 * usePublicFaturaPropria — Hooks de consulta pública de "fatura própria"
 * via token público da UC (portal do cliente).
 * §16: Queries only in hooks. §23: staleTime mandatory.
 * Os RPCs resolve_uc_fatura_propria* ainda não estão nos tipos gerados —
 * cast `as any` no nome da função (tipos gerados são de outro agente).
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

const STALE_TIME = 1000 * 60 * 5;

export interface PublicFaturaPropriaMes {
  reference_month: number;
  reference_year: number;
  status: string;
  fatura_com_desconto: number;
}

export interface PublicFaturaPropria {
  id: string;
  uc_id: string;
  reference_month: number;
  reference_year: number;
  status: string;
  fatura_sem_desconto: number;
  fatura_com_desconto: number;
  economia_total: number;
  economia_percentual: number;
  margem_operador: number;
  pdf_file_url: string | null;
  issued_at: string | null;
  paid_at: string | null;
}

export interface PublicFaturaPropriaLineItem {
  tipo: string;
  label: string;
  usina_id: string | null;
  regra_gd: string | null;
  valor_unitario: number;
  quantidade: number;
  valor_total: number;
  ordem: number;
}

export interface PublicFaturaPropriaMedicao {
  label: string;
  leitura_anterior: number | null;
  leitura_atual: number | null;
  constante: number | null;
  dias: number | null;
  consumo_registrado: number | null;
}

export interface PublicFaturaPropriaData {
  fatura: PublicFaturaPropria;
  line_items: PublicFaturaPropriaLineItem[];
  medicoes: PublicFaturaPropriaMedicao[];
}

/**
 * Busca a fatura própria (somente emitida/paga) de uma UC para o mês/ano
 * informado, validando o token público da UC. Retorna `null` quando o token
 * é inválido ou a fatura do período ainda não foi emitida.
 */
export function usePublicFaturaPropria(
  unitId: string | undefined,
  token: string | undefined,
  year: number,
  month: number
) {
  return useQuery({
    queryKey: ["uc_public_fatura_propria", unitId, token, year, month],
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        "resolve_uc_fatura_propria" as any,
        { p_unit_id: unitId!, p_token: token!, p_year: year, p_month: month }
      );
      if (error) throw error;
      const parsed = data as any;
      if (parsed?.error) return null; // invalid_token ou not_found
      return parsed as PublicFaturaPropriaData;
    },
    enabled: !!unitId && !!token && !!year,
    staleTime: STALE_TIME,
  });
}

/**
 * Lista os meses com fatura própria (emitida/paga) disponíveis para a UC.
 * `year` é opcional: quando informado, filtra os meses do ano via `select`
 * (o RPC retorna todos os meses; o cache é compartilhado entre anos).
 */
export function usePublicFaturasPropriasList(
  unitId: string | undefined,
  token: string | undefined,
  year?: number
) {
  return useQuery({
    queryKey: ["uc_public_fatura_propria_meses", unitId, token],
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        "resolve_uc_fatura_propria_meses" as any,
        { p_unit_id: unitId!, p_token: token! }
      );
      if (error) throw error;
      const parsed = data as any;
      if (parsed?.error) return [] as PublicFaturaPropriaMes[];
      return (parsed?.meses ?? []) as PublicFaturaPropriaMes[];
    },
    select: (meses) =>
      year ? meses.filter((m) => m.reference_year === year) : meses,
    enabled: !!unitId && !!token,
    staleTime: STALE_TIME,
  });
}
