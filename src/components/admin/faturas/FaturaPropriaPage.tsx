/**
 * FaturaPropriaPage — Fatura própria: geração (preview + emissão) e gestão.
 *
 * Fluxo: seleciona mês/ano → "Gerar Faturas (Preview)" → tabela de preview
 * com emissão individual ("Emitir") ou total ("Emitir tudo") → lista de
 * faturas emitidas com badges de status e cancelamento.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGenerateFaturaPropria,
  useFaturasProprias,
  useCancelFaturaPropria,
} from "@/hooks/useFaturasProprias";
import { formatBRL, formatNumberBR } from "@/lib/formatters";
import { formatDate } from "@/lib/dateUtils";
import { PageHeader } from "@/components/ui-kit/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ReceiptText, Loader2, Sparkles, Send, XCircle, History,
  CheckCircle2, TrendingUp, Wallet, Users,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";

const MONTH_LABELS = [
  "", "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
];

const FATURA_STATUS_LABELS: Record<string, string> = {
  rascunho: "Rascunho",
  emitida: "Emitida",
  paga: "Paga",
  cancelada: "Cancelada",
};

const FATURA_STATUS_CLASSES: Record<string, string> = {
  rascunho: "bg-warning/10 text-warning border-warning/20",
  emitida: "bg-info/10 text-info border-info/20",
  paga: "bg-success/10 text-success border-success/20",
  cancelada: "bg-destructive/10 text-destructive border-destructive/20",
};

const PREVIEW_STATUS_LABELS: Record<string, string> = {
  ok: "OK",
  pronto: "Pronto",
  pendente: "Pendente",
  erro: "Erro",
  aviso: "Aviso",
};

const PREVIEW_STATUS_CLASSES: Record<string, string> = {
  ok: "bg-success/10 text-success border-success/20",
  pronto: "bg-success/10 text-success border-success/20",
  pendente: "bg-warning/10 text-warning border-warning/20",
  erro: "bg-destructive/10 text-destructive border-destructive/20",
  aviso: "bg-warning/10 text-warning border-warning/20",
};

/** First non-null value among candidate keys — tolera snake_case/camelCase/nested shapes. */
function pick(row: any, keys: string[]): any {
  for (const k of keys) {
    const v = row?.[k];
    if (v != null) return v;
  }
  return undefined;
}

function num(row: any, keys: string[]): number {
  const v = pick(row, keys);
  if (v == null || v === "") return NaN;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

/** Normaliza o resultado da geração (preview ou emissão) em array de linhas. */
function getPreviewRows(data: any): any[] {
  if (!data) return [];
  const arr = Array.isArray(data)
    ? data
    : pick(data, ["previews", "rows", "items", "data", "faturas", "preview"]);
  return Array.isArray(arr) ? arr : [];
}

function faturaUCName(f: any): string {
  return f?.uc_nome ?? f?.uc?.nome ?? f?.units_consumidoras?.nome ?? "—";
}
function faturaUCCodigo(f: any): string {
  return f?.uc_codigo ?? f?.uc?.codigo_uc ?? f?.units_consumidoras?.codigo_uc ?? "";
}
function faturaCliente(f: any): string {
  return f?.cliente_nome ?? f?.cliente?.nome ?? f?.clientes?.nome ?? "—";
}

export default function FaturaPropriaPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const genMut = useGenerateFaturaPropria();
  const cancelMut = useCancelFaturaPropria();

  // Período padrão: mês anterior
  const prevMonth = useMemo(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth() - 1, 1);
  }, []);
  const [year, setYear] = useState(prevMonth.getFullYear());
  const [month, setMonth] = useState(prevMonth.getMonth() + 1); // 1-12
  const [margemInput, setMargemInput] = useState("");
  const [previews, setPreviews] = useState<any[] | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);

  const years = useMemo(() => {
    const now = new Date().getFullYear();
    return Array.from({ length: 5 }, (_, i) => now - 3 + i);
  }, []);

  const margemPercent = margemInput.trim() !== "" && Number.isFinite(Number(margemInput))
    ? Number(margemInput)
    : undefined;

  // Faturas do período selecionado (filtro server-side via hook)
  const { data: periodFaturas = [], isLoading: loadingFaturas } = useFaturasProprias({ year, month });
  const emitidas = periodFaturas.filter((f) => f.status === "emitida");

  // KPIs (período selecionado, status emitida)
  const totalEmitidas = emitidas.length;
  const totalEconomia = emitidas.reduce((s, f) => s + (Number(f?.economia_total) || 0), 0);
  const totalAReceber = emitidas.reduce((s, f) => s + (Number(f?.fatura_com_desconto) || 0), 0);

  function invalidateFaturas() {
    qc.invalidateQueries({ queryKey: ["faturas-proprias"] });
    qc.invalidateQueries({ queryKey: ["faturas-proprias", "allocation-runs"] });
  }

  function buildVars(previewOnly: boolean, ucIds?: string[]): any {
    const vars: any = {
      reference_year: year,
      reference_month: month,
      preview_only: previewOnly,
    };
    if (margemPercent != null) vars.margem_default_percent = margemPercent;
    if (ucIds && ucIds.length > 0) vars.uc_ids = ucIds;
    return vars;
  }

  async function handlePreview() {
    try {
      const result = await genMut.mutateAsync(buildVars(true));
      const rows = getPreviewRows(result);
      setPreviews(rows);
      if (rows.length === 0) {
        toast({ title: "Nenhuma fatura para gerar", description: "Nenhuma UC com dados para o período selecionado." });
      } else {
        toast({ title: "Preview gerado", description: `${rows.length} fatura(s) encontrada(s) para ${MONTH_LABELS[month]}/${year}.` });
      }
    } catch (err: any) {
      setPreviews(null);
      toast({ title: "Erro ao gerar preview", description: err?.message || "Tente novamente.", variant: "destructive" });
    }
  }

  async function handleEmitAll() {
    try {
      const result = await genMut.mutateAsync(buildVars(false));
      const rows = getPreviewRows(result);
      const emitted = rows.length;
      invalidateFaturas();
      toast({
        title: "Emissão concluída",
        description: emitted > 0 ? `${emitted} fatura(s) emitida(s).` : "Processamento finalizado.",
      });
    } catch (err: any) {
      toast({ title: "Erro na emissão", description: err?.message || "Tente novamente.", variant: "destructive" });
    }
  }

  async function handleEmitOne(row: any) {
    const ucId = row?.uc_id ?? row?.ucId;
    if (!ucId) {
      toast({ title: "UC não identificada", description: "Linha de preview sem uc_id.", variant: "destructive" });
      return;
    }
    try {
      await genMut.mutateAsync(buildVars(false, [ucId]));
      invalidateFaturas();
      toast({ title: "Fatura emitida", description: `Fatura da UC ${faturaUCCodigo(row) || ucId} emitida com sucesso.` });
    } catch (err: any) {
      toast({ title: "Erro na emissão", description: err?.message || "Tente novamente.", variant: "destructive" });
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={ReceiptText}
        title="Fatura Própria"
        description="Geração de faturas com desconto por créditos de GD e gestão de emissão"
        actions={
          <Link to="/admin/faturas-proprias/runs">
            <Button variant="outline" size="sm">
              <History className="w-4 h-4 mr-1" /> Runs de Alocação
            </Button>
          </Link>
        }
      />

      {/* KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-l-[3px] border-l-info bg-card shadow-sm">
          <CardContent className="flex items-center gap-4 p-5">
            <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-info/10 text-info shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <p className="text-2xl font-bold tracking-tight text-foreground leading-none">{totalEmitidas}</p>
              <p className="text-sm text-muted-foreground mt-1">Emitidas ({MONTH_LABELS[month]}/{year})</p>
            </div>
          </CardContent>
        </Card>
        <Card className="border-l-[3px] border-l-success bg-card shadow-sm">
          <CardContent className="flex items-center gap-4 p-5">
            <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-success/10 text-success shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <p className="text-2xl font-bold tracking-tight text-foreground leading-none">{formatBRL(totalEconomia)}</p>
              <p className="text-sm text-muted-foreground mt-1">Economia total</p>
            </div>
          </CardContent>
        </Card>
        <Card className="border-l-[3px] border-l-primary bg-card shadow-sm">
          <CardContent className="flex items-center gap-4 p-5">
            <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-primary/10 text-primary shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <p className="text-2xl font-bold tracking-tight text-foreground leading-none">{formatBRL(totalAReceber)}</p>
              <p className="text-sm text-muted-foreground mt-1">Total a receber</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Gerar faturas */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <Sparkles className="w-4 h-4" /> Gerar Faturas
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Mês</Label>
              <Select value={String(month)} onValueChange={(v) => { setMonth(Number(v)); setPreviews(null); }}>
                <SelectTrigger className="w-[130px] h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MONTH_LABELS.slice(1).map((label, i) => (
                    <SelectItem key={i + 1} value={String(i + 1)}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Ano</Label>
              <Select value={String(year)} onValueChange={(v) => { setYear(Number(v)); setPreviews(null); }}>
                <SelectTrigger className="w-[110px] h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {years.map((y) => (
                    <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Margem padrão (%)</Label>
              <Input
                type="number"
                min={0}
                max={100}
                step="0.01"
                placeholder="Ex.: 5"
                value={margemInput}
                onChange={(e) => setMargemInput(e.target.value)}
                className="h-9 w-[140px]"
              />
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={handlePreview} disabled={genMut.isPending} variant="outline">
                {genMut.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Sparkles className="w-4 h-4 mr-1" />}
                Gerar Faturas (Preview)
              </Button>
              <Button size="sm" onClick={handleEmitAll} disabled={genMut.isPending || !previews || previews.length === 0}>
                {genMut.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Send className="w-4 h-4 mr-1" />}
                Emitir tudo
              </Button>
            </div>
          </div>

          {/* Preview table */}
          {previews && previews.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableHead className="text-xs font-semibold text-foreground">UC</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">Cliente</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Consumo kWh</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Créditos R$</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Fatura sem desconto</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Fatura com desconto</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Economia</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">Status</TableHead>
                    <TableHead className="w-[80px] text-right" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {previews.map((row: any, idx: number) => {
                    const consumo = num(row, ["consumo_kwh", "consumoKwh", "consumo", "energia_kwh"]);
                    const creditos = num(row, ["creditos_r", "creditosR", "creditos", "creditos_reais"]);
                    const semDesconto = num(row, ["fatura_sem_desconto", "faturaSemDesconto", "total_sem_desconto"]);
                    const comDesconto = num(row, ["fatura_com_desconto", "faturaComDesconto", "total", "total_com_desconto", "valor"]);
                    const economia = num(row, ["economia_r", "economiaR", "economia", "economia_total"]);
                    const economiaPct = num(row, ["economia_percentual", "economiaPct", "percentual"]);
                    const st = String(pick(row, ["status", "preview_status"]) ?? "ok");
                    return (
                      <TableRow key={row?.uc_id ?? row?.ucId ?? idx} className="hover:bg-muted/30">
                        <TableCell className="text-sm font-medium">
                          <span className="font-medium text-foreground block truncate max-w-[200px]">{faturaUCName(row)}</span>
                          <span className="text-xs text-muted-foreground font-mono">{faturaUCCodigo(row)}</span>
                        </TableCell>
                        <TableCell className="text-sm">
                          <div className="flex items-center gap-2">
                            <Users className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                            <span className="truncate max-w-[180px]">{faturaCliente(row)}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-right font-mono">{Number.isFinite(consumo) ? `${formatNumberBR(consumo)}` : "—"}</TableCell>
                        <TableCell className="text-sm text-right font-mono">{Number.isFinite(creditos) ? formatBRL(creditos) : "—"}</TableCell>
                        <TableCell className="text-sm text-right font-mono">{Number.isFinite(semDesconto) ? formatBRL(semDesconto) : "—"}</TableCell>
                        <TableCell className="text-sm text-right font-mono font-semibold">{Number.isFinite(comDesconto) ? formatBRL(comDesconto) : "—"}</TableCell>
                        <TableCell className="text-sm text-right font-mono">
                          {Number.isFinite(economia) ? (
                            <>
                              <span className="text-success">{formatBRL(economia)}</span>
                              {Number.isFinite(economiaPct) && (
                                <span className="text-xs text-muted-foreground ml-1">({formatNumberBR(economiaPct)}%)</span>
                              )}
                            </>
                          ) : "—"}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-xs ${PREVIEW_STATUS_CLASSES[st] || ""}`}>
                            {PREVIEW_STATUS_LABELS[st] || st}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8"
                            disabled={genMut.isPending}
                            onClick={() => handleEmitOne(row)}
                          >
                            {genMut.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                            <span className="ml-1 hidden sm:inline">Emitir</span>
                          </Button>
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

      {/* Faturas emitidas */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <ReceiptText className="w-4 h-4" /> Faturas do período ({MONTH_LABELS[month]}/{year})
            {periodFaturas.length > 0 && (
              <span className="text-xs font-normal text-muted-foreground">({periodFaturas.length})</span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loadingFaturas ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-lg" />
              ))}
            </div>
          ) : periodFaturas.length === 0 ? (
            <div className="text-center py-10">
              <ReceiptText className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
              <p className="text-sm text-muted-foreground">Nenhuma fatura emitida no período</p>
              <p className="text-xs text-muted-foreground mt-1">Gere um preview acima e emita as faturas desejadas</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableHead className="text-xs font-semibold text-foreground">Cliente</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">UC</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Fatura s/ desconto</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Fatura c/ desconto</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Economia</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground text-right">Margem operador</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">Status</TableHead>
                    <TableHead className="text-xs font-semibold text-foreground">Emitida em</TableHead>
                    <TableHead className="w-[80px] text-right" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {periodFaturas.map((f: any) => {
                    const st = String(f?.status ?? "rascunho");
                    const semDesconto = Number(f?.fatura_sem_desconto) || 0;
                    const comDesconto = Number(f?.fatura_com_desconto) || 0;
                    const economia = Number(f?.economia_total) || 0;
                    const pct = Number(f?.economia_percentual) || 0;
                    const margem = Number(f?.margem_operador) || 0;
                    const cancelable = st === "rascunho" || st === "emitida";
                    return (
                      <TableRow key={f?.id} className="hover:bg-muted/30">
                        <TableCell className="text-sm font-medium">
                          <div className="flex items-center gap-2">
                            <Users className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                            <span className="truncate max-w-[180px]">{faturaCliente(f)}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">
                          <span className="font-medium text-foreground block truncate max-w-[200px]">{faturaUCName(f)}</span>
                          <span className="text-xs text-muted-foreground font-mono">{faturaUCCodigo(f)}</span>
                        </TableCell>
                        <TableCell className="text-sm text-right font-mono">{formatBRL(semDesconto)}</TableCell>
                        <TableCell className="text-sm text-right font-mono font-semibold">{formatBRL(comDesconto)}</TableCell>
                        <TableCell className="text-sm text-right font-mono">
                          <span className="text-success">{formatBRL(economia)}</span>
                          {pct > 0 && <span className="text-xs text-muted-foreground ml-1">({formatNumberBR(pct)}%)</span>}
                        </TableCell>
                        <TableCell className="text-sm text-right font-mono">{formatBRL(margem)}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className={`text-xs ${FATURA_STATUS_CLASSES[st] || ""}`}>
                            {FATURA_STATUS_LABELS[st] || st}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{f?.issued_at ? formatDate(f.issued_at) : "—"}</TableCell>
                        <TableCell className="text-right">
                          {cancelable && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 text-destructive hover:text-destructive"
                              disabled={cancelMut.isPending}
                              onClick={() => setCancelId(f?.id)}
                            >
                              <XCircle className="w-3.5 h-3.5 mr-1" />
                              <span className="hidden sm:inline">Cancelar</span>
                            </Button>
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

      {/* Cancel confirmation */}
      <AlertDialog open={!!cancelId} onOpenChange={(o) => !o && setCancelId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar fatura?</AlertDialogTitle>
            <AlertDialogDescription>
              A fatura será marcada como cancelada. Esta ação pode não ser reversível.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!cancelId) return;
                cancelMut
                  .mutateAsync(cancelId)
                  .catch(() => {})
                  .finally(() => setCancelId(null));
              }}
            >
              {cancelMut.isPending ? "Cancelando..." : "Cancelar fatura"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
