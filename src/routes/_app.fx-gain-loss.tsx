import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { ModuleGuard } from "@/lib/modules";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { nestApi } from "@/lib/api/nest-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export const Route = createFileRoute("/_app/fx-gain-loss")({
  head: () => ({ meta: [{ title: "فروقات العملة — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <FxGainLossPage />
    </ModuleGuard>
  ),
});

type FxLine = {
  entryId: string;
  entryNumber: string;
  entryDate: string;
  accountCode: string;
  accountNameAr: string;
  debit: number;
  credit: number;
  memo: string | null;
  sourceType: string | null;
};

function FxGainLossPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [lines, setLines] = useState<FxLine[]>([]);
  const [totals, setTotals] = useState({ totalGain: 0, totalLoss: 0, net: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await nestApi.reports.getFxGainLoss({
        from: from || null,
        to: to || null,
      });
      setLines(res.lines ?? []);
      setTotals(res.totals ?? { totalGain: 0, totalLoss: 0, net: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setLines([]);
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = useMemo(() => lines, [lines]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <PageHeader
        title={isAr ? "فروقات العملة" : "FX Gain & Loss"}
        subtitle={
          isAr
            ? "أرباح وخسائر فروق العملة المحققة (4913/5711) من القيود المُرحّلة"
            : "Realized FX gain/loss (4913/5711) from posted journal entries"
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto p-4 custom-scrollbar">
        <div className="mx-auto w-full max-w-[1200px] space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border/60 bg-card p-3">
            <div className="space-y-1">
              <Label className="text-xs">{isAr ? "من تاريخ" : "From"}</Label>
              <Input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="h-9 w-40"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{isAr ? "إلى تاريخ" : "To"}</Label>
              <Input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="h-9 w-40"
              />
            </div>
            <Button className="h-9 gap-1" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              {isAr ? "تحديث" : "Refresh"}
            </Button>
          </div>

          {/* Totals */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border/60 bg-card p-3">
              <p className="text-xs text-muted-foreground">
                {isAr ? "إجمالي الأرباح" : "Total Gains"}
              </p>
              <p className="mt-1 text-lg font-bold text-emerald-600">{money(totals.totalGain)}</p>
            </div>
            <div className="rounded-xl border border-border/60 bg-card p-3">
              <p className="text-xs text-muted-foreground">
                {isAr ? "إجمالي الخسائر" : "Total Losses"}
              </p>
              <p className="mt-1 text-lg font-bold text-rose-600">{money(totals.totalLoss)}</p>
            </div>
            <div className="rounded-xl border border-border/60 bg-card p-3">
              <p className="text-xs text-muted-foreground">{isAr ? "الصافي" : "Net"}</p>
              <p
                className={`mt-1 text-lg font-bold ${totals.net >= 0 ? "text-emerald-600" : "text-rose-600"}`}
              >
                {money(totals.net)}
              </p>
            </div>
          </div>

          {error ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              {isAr ? "تعذر تحميل التقرير: " : "Could not load report: "}
              {error}
            </div>
          ) : loading ? (
            <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
              <RefreshCw className="size-4 animate-spin" />
              {isAr ? "جارٍ التحميل…" : "Loading…"}
            </div>
          ) : rows.length === 0 ? (
            <div className="rounded-xl border border-border/60 bg-card p-8 text-center text-sm text-muted-foreground">
              {isAr
                ? "لا توجد فروقات عملة مسجّلة في هذه الفترة."
                : "No FX gain/loss recorded in this period."}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border/60 bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{isAr ? "التاريخ" : "Date"}</TableHead>
                    <TableHead>{isAr ? "رقم القيد" : "Entry #"}</TableHead>
                    <TableHead>{isAr ? "الحساب" : "Account"}</TableHead>
                    <TableHead>{isAr ? "البيان" : "Memo"}</TableHead>
                    <TableHead className="text-end">{isAr ? "مدين" : "Debit"}</TableHead>
                    <TableHead className="text-end">{isAr ? "دائن" : "Credit"}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r, i) => (
                    <TableRow key={`${r.entryId}-${r.accountCode}-${i}`}>
                      <TableCell className="font-mono text-xs">{r.entryDate}</TableCell>
                      <TableCell className="font-mono text-xs">{r.entryNumber}</TableCell>
                      <TableCell className="text-xs">
                        {r.accountCode} — {r.accountNameAr}
                      </TableCell>
                      <TableCell className="max-w-[280px] truncate text-xs text-muted-foreground">
                        {r.memo ?? "—"}
                      </TableCell>
                      <TableCell className="text-end font-mono text-xs">
                        {r.debit ? money(r.debit) : "—"}
                      </TableCell>
                      <TableCell className="text-end font-mono text-xs">
                        {r.credit ? money(r.credit) : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
