import { useCallback, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, RefreshCw, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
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

export const Route = createFileRoute("/_app/fx-revaluation")({
  head: () => ({ meta: [{ title: "إعادة تقييم فروق العملة — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="advanced_accounting">
      <FxRevaluationPage />
    </ModuleGuard>
  ),
});

type RevaluationItem = {
  account_code: string;
  account_name: string;
  account_type: string | null;
  side: "ASSET" | "LIABILITY";
  unclassified: boolean;
  partner_type: string | null;
  partner_id: string | null;
  currency_code: string;
  foreign_balance: number;
  old_rate: number;
  new_rate: number;
  base_before: number;
  base_after: number;
  gain_loss: number;
};

type Preview = {
  revaluationDate: string;
  baseCurrency: string;
  items: RevaluationItem[];
  totalGain: number;
  totalLoss: number;
  net: number;
  missingRateCurrencies: string[];
};

function FxRevaluationPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState("");

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await nestApi.currency.previewRevaluation(date || null);
      setPreview({
        revaluationDate: res.revaluationDate,
        baseCurrency: res.baseCurrency,
        items: res.items ?? [],
        totalGain: res.totalGain,
        totalLoss: res.totalLoss,
        net: res.net,
        missingRateCurrencies: res.missingRateCurrencies ?? [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPreview(null);
    } finally {
      setLoading(false);
    }
  }, [date]);

  const handlePost = useCallback(async () => {
    if (!preview || preview.items.length === 0) return;
    if (preview.totalGain === 0 && preview.totalLoss === 0) {
      toast.error(
        isAr ? "لا توجد فروقات لإعادة التقييم (كل الفروقات صفر)" : "No differences to revalue",
      );
      return;
    }
    setPosting(true);
    try {
      const res = await nestApi.currency.postRevaluation({
        revaluationDate: preview.revaluationDate,
        notes: notes.trim() || null,
        items: preview.items.map((i) => ({
          account_code: i.account_code,
          partner_type: i.partner_type,
          partner_id: i.partner_id,
          currency_code: i.currency_code,
          foreign_balance: i.foreign_balance,
          old_rate: i.old_rate,
          new_rate: i.new_rate,
        })),
      });
      toast.success(
        isAr
          ? `تم اعتماد إعادة التقييم — ربح ${money(res.totalGain)} / خسارة ${money(res.totalLoss)}${res.autoReversalDate ? ` — يُعكس تلقائياً بتاريخ ${res.autoReversalDate}` : ""}`
          : `Revaluation posted — gain ${money(res.totalGain)} / loss ${money(res.totalLoss)}${res.autoReversalDate ? ` — auto-reversed on ${res.autoReversalDate}` : ""}`,
      );
      if (res.unclassifiedAccounts?.length) {
        toast.warning(
          isAr
            ? `حسابات غير مصنّفة عُوملت كأصل: ${res.unclassifiedAccounts.join("، ")}`
            : `Unclassified accounts treated as asset: ${res.unclassifiedAccounts.join(", ")}`,
        );
      }
      setNotes("");
      await loadPreview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPosting(false);
    }
  }, [preview, notes, isAr, loadPreview]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <PageHeader
        title={isAr ? "إعادة تقييم فروق العملة" : "FX Revaluation"}
        subtitle={
          isAr
            ? "معاينة واعتماد أرباح وخسائر فروق العملة غير المحققة على الأرصدة الأجنبية (4913/5711)"
            : "Preview and post unrealized FX gain/loss on foreign balances (4913/5711)"
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto p-4 custom-scrollbar">
        <div className="mx-auto w-full max-w-[1200px] space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border/60 bg-card p-3">
            <div className="space-y-1">
              <Label className="text-xs">{isAr ? "تاريخ إعادة التقييم" : "Revaluation date"}</Label>
              <Input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="h-9 w-44"
              />
            </div>
            <Button className="h-9 gap-1" onClick={() => void loadPreview()} disabled={loading}>
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              {isAr ? "معاينة" : "Preview"}
            </Button>
            <div className="flex-1" />
            <Button
              className="h-9 gap-1"
              variant="default"
              onClick={() => void handlePost()}
              disabled={
                posting ||
                !preview ||
                preview.items.length === 0 ||
                (preview.totalGain === 0 && preview.totalLoss === 0)
              }
            >
              <CheckCircle2 className="size-4" />
              {isAr ? "اعتماد وترحيل القيد" : "Post entry"}
            </Button>
          </div>

          {error && (
            <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              {isAr ? "تعذر تحميل المعاينة: " : "Could not load preview: "}
              {error}
            </div>
          )}

          {preview && (
            <>
              {preview.missingRateCurrencies.length > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-semibold">
                      {isAr
                        ? "تنبيه: توجد عملات بدون سعر صرف مسجل لهذا التاريخ"
                        : "Warning: missing exchange rates for this date"}
                    </p>
                    <p className="mt-0.5 text-xs">
                      {isAr
                        ? `تم استثناء الأرصدة بهذه العملات من المعاينة حتى يُضاف سعر الصرف: ${preview.missingRateCurrencies.join("، ")}`
                        : `Balances in these currencies were skipped until rates are added: ${preview.missingRateCurrencies.join(", ")}`}
                    </p>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-border/60 bg-card p-3">
                  <p className="text-xs text-muted-foreground">
                    {isAr ? "إجمالي الأرباح غير المحققة" : "Total unrealized gains"}
                  </p>
                  <p className="mt-1 text-lg font-bold text-emerald-600">
                    {money(preview.totalGain)}
                  </p>
                </div>
                <div className="rounded-xl border border-border/60 bg-card p-3">
                  <p className="text-xs text-muted-foreground">
                    {isAr ? "إجمالي الخسائر غير المحققة" : "Total unrealized losses"}
                  </p>
                  <p className="mt-1 text-lg font-bold text-rose-600">{money(preview.totalLoss)}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-card p-3">
                  <p className="text-xs text-muted-foreground">{isAr ? "الصافي" : "Net"}</p>
                  <p
                    className={`mt-1 text-lg font-bold ${preview.net >= 0 ? "text-emerald-600" : "text-rose-600"}`}
                  >
                    {money(preview.net)}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-border/60 bg-card p-3">
                <Label className="text-xs">{isAr ? "ملاحظات (اختياري)" : "Notes (optional)"}</Label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 h-9"
                  placeholder={isAr ? "مثال: تقييم نهاية ديسمبر 2026" : "e.g. Dec 2026 period-end"}
                />
              </div>

              {preview.items.length === 0 ? (
                <div className="rounded-xl border border-border/60 bg-card p-8 text-center text-sm text-muted-foreground">
                  {isAr
                    ? "لا توجد أرصدة بعملات أجنبية تحتاج إعادة تقييم في هذا التاريخ."
                    : "No foreign-currency balances to revalue on this date."}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border/60 bg-card">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{isAr ? "الحساب" : "Account"}</TableHead>
                        <TableHead>{isAr ? "النوع" : "Side"}</TableHead>
                        <TableHead>{isAr ? "العملة" : "Ccy"}</TableHead>
                        <TableHead className="text-end">
                          {isAr ? "الرصيد الأجنبي" : "Foreign bal."}
                        </TableHead>
                        <TableHead className="text-end">
                          {isAr ? "السعر القديم" : "Old rate"}
                        </TableHead>
                        <TableHead className="text-end">
                          {isAr ? "السعر الجديد" : "New rate"}
                        </TableHead>
                        <TableHead className="text-end">{isAr ? "الفرق" : "Diff"}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.items.map((it, i) => (
                        <TableRow
                          key={`${it.account_code}-${it.currency_code}-${it.partner_id ?? ""}-${i}`}
                        >
                          <TableCell className="text-xs">
                            {it.account_code} — {it.account_name}
                            {it.unclassified && (
                              <span className="ms-1 inline-flex items-center gap-1 rounded bg-amber-500/10 px-1 text-[10px] font-bold text-amber-700">
                                <AlertTriangle className="size-3" />
                                {isAr ? "غير مصنّف" : "unclassified"}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            {it.side === "LIABILITY"
                              ? isAr
                                ? "التزام"
                                : "Liability"
                              : isAr
                                ? "أصل"
                                : "Asset"}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{it.currency_code}</TableCell>
                          <TableCell className="text-end font-mono text-xs">
                            {it.foreign_balance}
                          </TableCell>
                          <TableCell className="text-end font-mono text-xs">
                            {it.old_rate}
                          </TableCell>
                          <TableCell className="text-end font-mono text-xs">
                            {it.new_rate}
                          </TableCell>
                          <TableCell
                            className={`text-end font-mono text-xs ${it.gain_loss >= 0 ? "text-emerald-600" : "text-rose-600"}`}
                          >
                            {money(it.gain_loss)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </>
          )}

          {!preview && !loading && !error && (
            <div className="rounded-xl border border-border/60 bg-card p-8 text-center text-sm text-muted-foreground">
              {isAr
                ? "اختر التاريخ ثم اضغط «معاينة» لعرض الأرصدة الأجنبية والفروق المتوقعة."
                : "Pick a date then press Preview to see foreign balances and expected differences."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
