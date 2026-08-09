/**
 * FaturaPropriaList — Lista de meses com Fatura Própria no portal público da UC.
 * Cada linha expande o detalhe (FaturaPropriaDetail) inline.
 * §4: Table pattern (mobile cards). §12: Skeleton loading.
 */
import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ChevronDown, FileText, Inbox, AlertCircle } from "lucide-react";
import {
  usePublicFaturasPropriasList,
  type PublicFaturaPropriaMes,
} from "@/hooks/usePublicFaturaPropria";
import { FaturaPropriaDetail } from "./FaturaPropriaDetail";

const MONTHS_FULL = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

const STATUS_CONFIG: Record<string, { label: string; className: string }> = {
  rascunho: { label: "Rascunho", className: "text-warning border-warning/30" },
  emitida: { label: "Emitida", className: "text-info border-info/30" },
  paga: { label: "Paga", className: "text-success border-success/30" },
  cancelada: { label: "Cancelada", className: "text-muted-foreground border-border" },
};

function formatBRL(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "R$ 0,00";
  return `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

interface FaturaPropriaListProps {
  unitId: string;
  token: string;
}

export function FaturaPropriaList({ unitId, token }: FaturaPropriaListProps) {
  const { data, isLoading, isError } = usePublicFaturasPropriasList(unitId, token);
  // Mês selecionado no formato "ano-mes"
  const [selected, setSelected] = useState<string | null>(null);

  const items = useMemo(() => {
    const list: PublicFaturaPropriaMes[] = Array.isArray(data) ? data : [];
    return [...list].sort(
      (a, b) =>
        Number(b.reference_year ?? 0) - Number(a.reference_year ?? 0) ||
        Number(b.reference_month ?? 0) - Number(a.reference_month ?? 0),
    );
  }, [data]);

  if (isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-14 w-full rounded-lg" />)}
      </div>
    );
  }

  if (isError) {
    return (
      <Card className="p-8 text-center">
        <AlertCircle className="w-10 h-10 text-destructive mx-auto mb-3" />
        <p className="text-sm font-medium text-foreground">Não foi possível carregar as faturas próprias</p>
        <p className="text-xs text-muted-foreground mt-1">Tente novamente em instantes.</p>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-2 px-4">
        <CardTitle className="text-sm flex items-center gap-2">
          <FileText className="w-4 h-4 text-primary" /> Faturas Próprias
          <span className="text-xs font-normal text-muted-foreground ml-auto">
            {items.length} {items.length === 1 ? "fatura" : "faturas"}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {items.length === 0 ? (
          <div className="p-8 text-center">
            <Inbox className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">
              Nenhuma fatura própria emitida para esta unidade.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {items.map((item) => {
              const key = `${item.reference_year}-${item.reference_month}`;
              const open = selected === key;
              const status = STATUS_CONFIG[item?.status ?? ""];
              return (
                <div key={key}>
                  <button
                    type="button"
                    onClick={() => setSelected(open ? null : key)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-muted/30 transition-colors"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-muted-foreground shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
                    />
                    <span className="font-medium text-sm text-foreground">
                      {MONTHS_FULL[(item.reference_month ?? 1) - 1]} {item.reference_year}
                    </span>
                    {status && (
                      <Badge variant="outline" className={`text-[10px] ${status.className}`}>
                        {status.label}
                      </Badge>
                    )}
                    <span className="ml-auto font-mono text-sm text-foreground">
                      {item.fatura_com_desconto != null ? formatBRL(item.fatura_com_desconto) : "—"}
                    </span>
                  </button>
                  {open && (
                    <div className="px-2 pb-3 sm:px-4">
                      <FaturaPropriaDetail
                        unitId={unitId}
                        token={token}
                        year={Number(item.reference_year)}
                        month={Number(item.reference_month)}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
