/**
 * رأس شاشة الخزينة: السندات المعتمدة + شريط الأرصدة الرسمية حسب العملة.
 *
 * الأرصدة كلها من دفتر الأستاذ (Y11) على كامل القيود — لا تُشتق أبداً من
 * صفحات السجل المحمّلة. لا يُجمع مبلغان أصليان من عملتين؛ الجمع الوحيد
 * المسموح بين العملات هو القيمة الدفترية بالعملة الأساسية.
 */
import {
  ArrowLeftRight,
  ArrowUpFromLine,
  BookCheck,
  FileSpreadsheet,
  HandCoins,
  Receipt,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CurrencyBadge } from "@/components/treasury/treasury-visuals";

export interface TreasuryCurrencyBalance {
  currencyCode: string;
  originalBalance: number;
  bookValueBase: number;
  currentValueBase: number | null;
  /** عدد الأوعية التي تحمل رصيداً بهذه العملة. */
  vesselCount: number;
}

export interface TreasuryOverviewProps {
  isRtl: boolean;
  baseCurrency: string;
  /** اسم الوعاء الذي ستُسجَّل عليه السندات الجديدة (إن اختير وعاء واحد). */
  presetVesselName?: string | null;
  balances: readonly TreasuryCurrencyBalance[];
  totalBase: number | null;
  totalCurrentBase: number | null;
  asOf: string | null;
  ledgerError: boolean;
  loading: boolean;
  refreshing: boolean;
  activeCurrency?: string | null;
  onCurrencyClick?: (code: string) => void;
  branchOptions?: readonly { id: string; name: string }[];
  branchId?: string;
  onBranchChange?: (id: string) => void;
  onReceipt: () => void;
  onSupplierPayment: () => void;
  onExpense: () => void;
  onTransfer: () => void;
  onRefresh: () => void;
  onStatement: () => void;
}

export function TreasuryOverview({
  isRtl,
  baseCurrency,
  presetVesselName,
  balances,
  totalBase,
  totalCurrentBase,
  asOf,
  ledgerError,
  loading,
  refreshing,
  activeCurrency,
  onCurrencyClick,
  branchOptions = [],
  branchId = "all",
  onBranchChange,
  onReceipt,
  onSupplierPayment,
  onExpense,
  onTransfer,
  onRefresh,
  onStatement,
}: TreasuryOverviewProps) {
  const subtitle = presetVesselName
    ? isRtl
      ? `السندات الجديدة ستُسجَّل على: ${presetVesselName}`
      : `New vouchers will use: ${presetVesselName}`
    : isRtl
      ? "الأرصدة الرسمية لكل وعاء وعملة، وسجل كل ما دخل وخرج"
      : "Official balances per vessel and currency, with every movement";
  const fxGap =
    totalBase != null && totalCurrentBase != null && Math.abs(totalCurrentBase - totalBase) > 0.005
      ? totalCurrentBase - totalBase
      : null;

  return (
    <section
      className="min-w-0 space-y-4"
      aria-label={isRtl ? "ملخص الخزينة" : "Treasury overview"}
    >
      <PageHeader
        title={isRtl ? "الصناديق والخزينة" : "Cashboxes & Treasury"}
        subtitle={subtitle}
        actions={
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button
              variant="primary"
              size="lg"
              icon={<Receipt />}
              onClick={onReceipt}
              className="rounded-full text-xs sm:text-sm"
            >
              {isRtl ? "سند قبض" : "Receipt"}
            </Button>
            <Button
              variant="outline"
              size="lg"
              icon={<HandCoins />}
              onClick={onSupplierPayment}
              className="rounded-full text-xs sm:text-sm"
            >
              {isRtl ? "سند صرف مورد" : "Supplier payment"}
            </Button>
            <Button
              variant="outline"
              size="lg"
              icon={<ArrowUpFromLine />}
              onClick={onExpense}
              className="rounded-full text-xs sm:text-sm"
            >
              {isRtl ? "سند مصروف" : "Expense voucher"}
            </Button>
            <Button
              variant="outline"
              size="lg"
              icon={<ArrowLeftRight />}
              onClick={onTransfer}
              className="rounded-full text-xs sm:text-sm"
            >
              {isRtl ? "تحويل مالي" : "Transfer"}
            </Button>
          </div>
        }
      />

      <div className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <BookCheck className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              {isRtl ? "إجمالي الخزينة بالعملة الأساسية" : "Treasury total in base currency"}
              {asOf && (
                <span className="text-muted-foreground/80">
                  · {isRtl ? `حتى ${toSystemDigits(asOf)}` : `as of ${asOf}`}
                </span>
              )}
            </p>
            {loading ? (
              <Skeleton className="mt-1.5 h-8 w-48 rounded-lg" />
            ) : (
              <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 font-mono text-2xl font-black tabular-nums tracking-tight sm:text-3xl">
                {totalBase != null ? money(totalBase, baseCurrency) : "—"}
                {fxGap != null && (
                  <span
                    className={cn(
                      "text-xs font-semibold",
                      fxGap >= 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-rose-600 dark:text-rose-400",
                    )}
                    title={
                      isRtl
                        ? "الفرق بين القيمة الدفترية والقيمة بأسعار الصرف الحالية"
                        : "Difference between book value and value at today's rates"
                    }
                  >
                    {isRtl ? "بسعر اليوم" : "at today's rate"}{" "}
                    {formatSystemNumber(totalCurrentBase ?? 0)} ({fxGap >= 0 ? "+" : ""}
                    {formatSystemNumber(fxGap)})
                  </span>
                )}
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {branchOptions.length > 0 && onBranchChange && (
              <Select value={branchId} onValueChange={onBranchChange}>
                <SelectTrigger
                  className="h-8 w-auto min-w-[8.5rem] rounded-full text-xs"
                  aria-label={isRtl ? "الفرع" : "Branch"}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{isRtl ? "كل الفروع" : "All branches"}</SelectItem>
                  {branchOptions.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="size-8 rounded-full p-0"
              onClick={onRefresh}
              title={isRtl ? "تحديث" : "Refresh"}
              aria-label={isRtl ? "تحديث" : "Refresh"}
            >
              <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="size-8 rounded-full p-0"
              onClick={onStatement}
              title={isRtl ? "الكشف المالي التفصيلي" : "Detailed statement"}
              aria-label={isRtl ? "الكشف المالي التفصيلي" : "Detailed statement"}
            >
              <FileSpreadsheet className="size-4" />
            </Button>
          </div>
        </div>

        {ledgerError ? (
          <p
            role="status"
            className="flex items-center gap-2 px-4 py-3 text-xs text-amber-800 dark:text-amber-300"
          >
            <TriangleAlert className="size-4 shrink-0" />
            {isRtl
              ? "تعذّر تحميل الأرصدة من دفتر الأستاذ. السجل أدناه يعمل، أعد المحاولة بزر التحديث."
              : "Could not load ledger balances. The register below still works; retry with refresh."}
          </p>
        ) : loading ? (
          <div className="flex gap-2 overflow-hidden px-4 py-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14 w-40 shrink-0 rounded-2xl" />
            ))}
          </div>
        ) : balances.length === 0 ? (
          <p className="px-4 py-3 text-xs text-muted-foreground">
            {isRtl ? "لا أرصدة مسجلة في الأوعية بعد." : "No vessel balances recorded yet."}
          </p>
        ) : (
          <div
            className="flex gap-2 overflow-x-auto px-4 py-3 custom-scrollbar scrollbar-x-none"
            role="list"
            aria-label={isRtl ? "الرصيد حسب العملة" : "Balance by currency"}
          >
            {balances.map((b, index) => {
              const active = activeCurrency === b.currencyCode;
              const isBase = b.currencyCode === baseCurrency;
              return (
                <button
                  key={b.currencyCode}
                  type="button"
                  role="listitem"
                  aria-pressed={active}
                  onClick={() => onCurrencyClick?.(b.currencyCode)}
                  style={{ animationDelay: `${Math.min(index, 8) * 50}ms` }}
                  className={cn(
                    "group flex min-w-[10.5rem] shrink-0 items-center gap-2.5 rounded-2xl border px-3 py-2 text-start transition",
                    "animate-in fade-in-0 slide-in-from-bottom-1 fill-mode-both duration-300",
                    active
                      ? "border-primary/60 bg-primary/5 ring-2 ring-primary/20"
                      : "border-border/70 bg-surface/40 hover:border-primary/40 hover:bg-primary/5",
                  )}
                  title={
                    isRtl
                      ? "اضغط لتصفية السجل والأوعية بهذه العملة"
                      : "Click to filter by this currency"
                  }
                >
                  <CurrencyBadge code={b.currencyCode} />
                  <span className="min-w-0">
                    <span
                      className={cn(
                        "block truncate font-mono text-sm font-black tabular-nums",
                        b.originalBalance < 0 && "text-rose-600 dark:text-rose-400",
                      )}
                    >
                      {money(b.originalBalance, b.currencyCode)}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {isBase
                        ? isRtl
                          ? `العملة الأساسية · ${toSystemDigits(b.vesselCount)} وعاء`
                          : `Base currency · ${b.vesselCount} vessels`
                        : `≈ ${money(b.currentValueBase ?? b.bookValueBase, baseCurrency)} · ${toSystemDigits(b.vesselCount)} ${isRtl ? "وعاء" : "vessels"}`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
