/**
 * FaturaPropriaDetail — Detalhe de uma Fatura Própria no portal público da UC.
 * Segue o padrão do demonstrativo do Excel "Azi Dourado":
 * duas colunas (SEM DESCONTO × COM DESCONTO), resumo com economia em destaque,
 * créditos por usina (regime GD1/GD2) e medições.
 * §4: Table pattern. §12: Skeleton loading. §27: KPI pattern.
 */
import { useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  FileText, Receipt, Gauge, AlertCircle, Inbox, TrendingDown,
} from "lucide-react";
import {
  usePublicFaturaPropria,
  type PublicFaturaPropriaLineItem,
  type PublicFaturaPropriaMedicao,
} from "@/hooks/usePublicFaturaPropria";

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

const REGIME_CONFIG: Record<string, { label: string; className: string }> = {
  GD_I: { label: "GD1", className: "border-primary/30 text-primary" },
  GD_II: { label: "GD2", className: "border-success/30 text-success" },
  GD_III: { label: "GD3", className: "border-warning/30 text-warning" },
};

function formatBRL(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "R$ 0,00";
  return `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatNum(value: number | null | undefined, digits = 1): string {
  if (value == null) return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("pt-BR", { maximumFractionDigits: digits });
}

function creditLabel(item: PublicFaturaPropriaLineItem): string {
  if (item.tipo !== "credito_usina") return item.label || "—";
  // Label da linha de crédito já carrega o nome da usina ("Crédito — Usina X");
  // fallback defensivo caso venha vazio.
  return item.label || "Crédito de usina";
}

interface FaturaPropriaDetailProps {
  unitId: string;
  token: string;
  year: number;
  month: number;
}

export function FaturaPropriaDetail({ unitId, token, year, month }: FaturaPropriaDetailProps) {
  const { data, isLoading, isError } = usePublicFaturaPropria(unitId, token, year, month);

  const raw = data as any;
  const fatura = raw?.fatura ?? null;
  const lineItems: PublicFaturaPropriaLineItem[] = Array.isArray(raw?.line_items)
    ? (raw.line_items as PublicFaturaPropriaLineItem[])
    : [];
  const medicoes: PublicFaturaPropriaMedicao[] = Array.isArray(raw?.medicoes)
    ? (raw.medicoes as PublicFaturaPropriaMedicao[])
    : [];

  const periodLabel = `${MONTHS_FULL[(month - 1 + 12) % 12]} ${year}`;

  const orderedItems = useMemo(
    () => [...lineItems].sort((a, b) => (Number(a?.ordem) || 0) - (Number(b?.ordem) || 0)),
    [lineItems],
  );

  const creditRows = orderedItems.filter((i) => i?.tipo === "credito_usina");
  const otherRows = orderedItems.filter((i) => i?.tipo !== "credito_usina");

  // O desconto (margem do operador) incide apenas sobre os créditos de usina.
  // Distribui a economia total proporcionalmente entre as linhas de crédito.
  const creditDiscountRatio = useMemo(() => {
    const semDesconto = Number(fatura?.fatura_sem_desconto ?? 0);
    const comDesconto = Number(fatura?.fatura_com_desconto ?? 0);
    const otherTotal = otherRows.reduce((acc, i) => acc + (Number(i?.valor_total) || 0), 0);
    const creditFull = creditRows.reduce((acc, i) => acc + (Number(i?.valor_total) || 0), 0);
    if (creditFull <= 0) return 1;
    const creditDiscounted = Math.max(comDesconto - otherTotal, 0);
    return Math.min(creditDiscounted / creditFull, 1);
  }, [fatura, creditRows, otherRows]);

  const semDesconto = Number(fatura?.fatura_sem_desconto ?? 0);
  const comDesconto = Number(fatura?.fatura_com_desconto ?? 0);
  const economia = Number(fatura?.economia_total ?? (semDesconto - comDesconto));
  const economiaPct = Number(
    fatura?.economia_percentual ?? (semDesconto > 0 ? (economia / semDesconto) * 100 : 0),
  );

  const status = STATUS_CONFIG[fatura?.status ?? ""];

  // Early returns AFTER all hooks
  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-36 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-28 w-full rounded-lg" />
      </div>
    );
  }

  if (isError) {
    return (
      <Card className="p-8 text-center">
        <AlertCircle className="w-10 h-10 text-destructive mx-auto mb-3" />
        <p className="text-sm font-medium text-foreground">Não foi possível carregar a fatura própria</p>
        <p className="text-xs text-muted-foreground mt-1">Tente novamente em instantes ou fale com seu consultor.</p>
      </Card>
    );
  }

  // Fatura do período ainda não emitida (o RPC retorna null)
  if (!fatura && lineItems.length === 0 && medicoes.length === 0) {
    return (
      <Card className="p-8 text-center">
        <Inbox className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
        <p className="text-sm text-muted-foreground">Nenhuma fatura própria emitida para {periodLabel}.</p>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-2 px-4">
        <CardTitle className="text-sm flex items-center gap-2 flex-wrap">
          <FileText className="w-4 h-4 text-primary shrink-0" />
          <span>Fatura Própria — {periodLabel}</span>
          {status && (
            <Badge variant="outline" className={`text-[10px] ml-auto ${status.className}`}>
              {status.label}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0 pb-3">
        {/* ═══ DEMONSTRATIVO: SEM DESCONTO × COM DESCONTO ═══ */}
        {orderedItems.length > 0 && (
          <div>
            {/* Desktop */}
            <div className="hidden sm:block overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableHead className="font-semibold text-foreground">Item</TableHead>
                    <TableHead className="font-semibold text-foreground text-right">SEM DESCONTO</TableHead>
                    <TableHead className="font-semibold text-foreground text-right">COM DESCONTO</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {orderedItems.map((item, idx) => {
                    const isCredit = item?.tipo === "credito_usina";
                    const sem = Number(item?.valor_total ?? 0);
                    const com = isCredit ? sem * creditDiscountRatio : sem;
                    return (
                      <TableRow key={item?.label ?? idx} className="hover:bg-muted/30">
                        <TableCell className="text-sm">{creditLabel(item)}</TableCell>
                        <TableCell className="text-right font-mono text-sm">{formatBRL(sem)}</TableCell>
                        <TableCell className="text-right font-mono text-sm text-success">{formatBRL(com)}</TableCell>
                      </TableRow>
                    );
                  })}
                  <TableRow className="bg-muted/30 hover:bg-muted/30">
                    <TableCell className="text-xs font-semibold text-foreground">Total</TableCell>
                    <TableCell className="text-right font-mono text-sm font-semibold text-foreground">
                      {formatBRL(semDesconto)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm font-semibold text-success">
                      {formatBRL(comDesconto)}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>

            {/* Mobile */}
            <div className="sm:hidden divide-y divide-border">
              {orderedItems.map((item, idx) => {
                const isCredit = item?.tipo === "credito_usina";
                const sem = Number(item?.valor_total ?? 0);
                const com = isCredit ? sem * creditDiscountRatio : sem;
                return (
                  <div key={item?.label ?? idx} className="p-3 space-y-1.5">
                    <p className="text-sm font-medium text-foreground">{creditLabel(item)}</p>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Sem desconto</span>
                        <span className="font-mono">{formatBRL(sem)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Com desconto</span>
                        <span className="font-mono text-success">{formatBRL(com)}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
              <div className="p-3 flex items-center justify-between bg-muted/30">
                <span className="text-xs font-semibold text-foreground">Total</span>
                <div className="flex items-center gap-3 text-xs font-mono">
                  <span className="font-semibold text-foreground">{formatBRL(semDesconto)}</span>
                  <span className="font-semibold text-success">{formatBRL(comDesconto)}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ═══ RESUMO ═══ */}
        <div className="border-t border-border p-3 sm:p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl border border-border bg-muted/20 p-3">
            <p className="text-[11px] text-muted-foreground font-medium">Fatura sem desconto</p>
            <p className="text-base font-bold font-mono text-foreground mt-0.5">{formatBRL(semDesconto)}</p>
          </div>
          <div className="rounded-xl border border-border bg-muted/20 p-3">
            <p className="text-[11px] text-muted-foreground font-medium">Fatura com desconto</p>
            <p className="text-base font-bold font-mono text-foreground mt-0.5">{formatBRL(comDesconto)}</p>
          </div>
          <div className="rounded-xl border border-success/40 bg-success/[0.05] p-3">
            <p className="text-[11px] text-muted-foreground font-medium flex items-center gap-1">
              <TrendingDown className="w-3 h-3 text-success" /> Economia
            </p>
            <p className="text-base font-bold font-mono text-success mt-0.5">{formatBRL(economia)}</p>
          </div>
          <div className="rounded-xl border border-success/40 bg-success/[0.05] p-3">
            <p className="text-[11px] text-muted-foreground font-medium">Economia %</p>
            <p className="text-base font-bold font-mono text-success mt-0.5">{economiaPct.toFixed(1)}%</p>
          </div>
        </div>

        {/* ═══ CRÉDITOS POR USINA ═══ */}
        {creditRows.length > 0 && (
          <div className="border-t border-border p-3 sm:p-4">
            <h3 className="text-xs font-semibold text-foreground flex items-center gap-1.5 mb-2">
              <Receipt className="w-3.5 h-3.5 text-primary" /> Créditos por Usina
            </h3>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableHead className="font-semibold text-foreground">Usina</TableHead>
                    <TableHead className="font-semibold text-foreground">Regime</TableHead>
                    <TableHead className="font-semibold text-foreground text-right">kWh</TableHead>
                    <TableHead className="font-semibold text-foreground text-right">R$/kWh</TableHead>
                    <TableHead className="font-semibold text-foreground text-right">Valor</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {creditRows.map((item, idx) => {
                    const regime = REGIME_CONFIG[item?.regra_gd ?? ""];
                    return (
                      <TableRow key={item?.label ?? idx} className="hover:bg-muted/30">
                        <TableCell className="text-sm font-medium text-foreground">
                          {creditLabel(item)}
                        </TableCell>
                        <TableCell>
                          {regime ? (
                            <Badge variant="outline" className={`text-[10px] ${regime.className}`}>
                              {regime.label}
                            </Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {formatNum(item?.quantidade)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {item?.valor_unitario != null
                            ? `R$ ${Number(item.valor_unitario).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
                            : "—"}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm text-success">
                          {formatBRL(item?.valor_total)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {/* ═══ MEDIÇÕES ═══ */}
        {medicoes.length > 0 && (
          <div className="border-t border-border p-3 sm:p-4">
            <h3 className="text-xs font-semibold text-foreground flex items-center gap-1.5 mb-2">
              <Gauge className="w-3.5 h-3.5 text-info" /> Medições
            </h3>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableHead className="font-semibold text-foreground">Label</TableHead>
                    <TableHead className="font-semibold text-foreground text-right">Leitura anterior</TableHead>
                    <TableHead className="font-semibold text-foreground text-right">Leitura atual</TableHead>
                    <TableHead className="font-semibold text-foreground text-right">Dias</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {medicoes.map((med, idx) => (
                    <TableRow key={med?.label ?? idx} className="hover:bg-muted/30">
                      <TableCell className="text-sm font-medium text-foreground">{med?.label ?? "—"}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{formatNum(med?.leitura_anterior, 1)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{formatNum(med?.leitura_atual, 1)}</TableCell>
                      <TableCell className="text-right font-mono text-sm">{formatNum(med?.dias, 0)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
