/**
 * FaturaPropriaAllocationRunLog — Tabela de execuções (runs) de alocação de
 * faturas próprias: período, status, contadores e resumo JSON colapsável.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useFaturaPropriaAllocationRuns } from "@/hooks/useFaturasProprias";
import { formatDateTime } from "@/lib/dateUtils";
import { formatNumberBR } from "@/lib/formatters";
import { PageHeader } from "@/components/ui-kit/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Collapsible, CollapsibleContent, CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  History, ChevronDown, ChevronRight, ArrowLeft, FileJson, AlertCircle,
} from "lucide-react";

const MONTH_LABELS = [
  "", "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
];

const RUN_STATUS_LABELS: Record<string, string> = {
  running: "Executando",
  completed: "Concluído",
  failed: "Falhou",
};

const RUN_STATUS_CLASSES: Record<string, string> = {
  running: "bg-warning/10 text-warning border-warning/20",
  completed: "bg-success/10 text-success border-success/20",
  failed: "bg-destructive/10 text-destructive border-destructive/20",
};

function pick(row: any, keys: string[]): any {
  for (const k of keys) {
    const v = row?.[k];
    if (v != null) return v;
  }
  return undefined;
}

function getRuns(data: any): any[] {
  if (!data) return [];
  const arr = Array.isArray(data)
    ? data
    : pick(data, ["runs", "data", "rows", "items"]);
  return Array.isArray(arr) ? arr : [];
}

export default function FaturaPropriaAllocationRunLog() {
  const { data = [], isLoading } = useFaturaPropriaAllocationRuns();
  const runs = getRuns(data);
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={History}
        title="Runs de Alocação"
        description="Histórico de execuções da alocação de créditos para faturas próprias"
        actions={
          <Link to="/admin/faturas-proprias">
            <Button variant="outline" size="sm">
              <ArrowLeft className="w-4 h-4 mr-1" /> Fatura Própria
            </Button>
          </Link>
        }
      />

      <Card>
        <CardContent className="pt-4">
          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-lg" />
              ))}
            </div>
          ) : runs.length === 0 ? (
            <div className="text-center py-12">
              <History className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
              <p className="text-sm text-muted-foreground">Nenhuma execução encontrada</p>
              <p className="text-xs text-muted-foreground mt-1">Os runs de alocação aparecerão aqui após a primeira geração de faturas</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableHead className="text-xs font-semibold text-foreground">Mês/Ano</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">Status</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">UCs</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Emitidas</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Erros</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">Iniciado em</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">Concluído em</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">Resumo</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((run: any) => {
                    const id = run?.id ?? run?.run_id;
                    const key = String(id);
                    const st = String(run?.status ?? "running");
                    const resumo = run?.resumo ?? run?.summary;
                    const isOpen = openId === key;
                    return (
                      <TableRow key={key} className="hover:bg-muted/30">
                        <TableCell className="text-sm font-medium">
                          {MONTH_LABELS[Number(run?.reference_month)] || run?.reference_month}/{run?.reference_year}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-xs ${RUN_STATUS_CLASSES[st] || ""}`}>
                            {RUN_STATUS_LABELS[st] || st}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-right font-mono">{formatNumberBR(Number(run?.total_ucs) || 0)}</TableCell>
                        <TableCell className="text-sm text-right font-mono text-success">{formatNumberBR(Number(run?.total_emitidas) || 0)}</TableCell>
                        <TableCell className="text-sm text-right font-mono">
                          {Number(run?.total_erros) > 0 ? (
                            <span className="flex items-center justify-end gap-1 text-destructive">
                              <AlertCircle className="w-3.5 h-3.5" />{formatNumberBR(Number(run?.total_erros))}
                            </span>
                          ) : (
                            <span>{formatNumberBR(0)}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{formatDateTime(run?.started_at)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {st === "running" ? (
                            <span className="text-warning">Em execução...</span>
                          ) : (
                            formatDateTime(run?.completed_at)
                          )}
                        </TableCell>
                        <TableCell>
                          {resumo ? (
                            <Collapsible open={isOpen} onOpenChange={(o) => setOpenId(o ? key : null)}>
                              <CollapsibleTrigger asChild>
                                <Button variant="outline" size="sm" className="h-7">
                                  <FileJson className="w-3.5 h-3.5 mr-1" />
                                  {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                </Button>
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-muted/50 p-3 text-xs font-mono whitespace-pre-wrap text-foreground">
                                  {typeof resumo === "string" ? resumo : JSON.stringify(resumo, null, 2)}
                                </pre>
                              </CollapsibleContent>
                            </Collapsible>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
