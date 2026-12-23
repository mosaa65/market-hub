import { useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowLeftRight,
  Building2,
  CreditCard,
  FileSpreadsheet,
  HandCoins,
  Receipt,
  RefreshCw,
  Scale,
  Wallet,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { VortexMetricCard } from "@/components/vortex-ui";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

/**
 * شبكة مرنة تتمدد بطاقاتها لتملأ عرض الصف كاملًا (لا تبقى خانة فارغة):
 * ٣ بطاقات تملأ الصف كما تفعل بطاقات الوارد/الصادر/الصافي، وأي بطاقات زائدة
 * تلتف إلى صف جديد وتتمدد بدورها.
 */
const FLUID_ROW = "flex flex-wrap gap-3";
const FLUID_ITEM = "min-w-[9.5rem] flex-1 basis-[9.5rem] sm:min-w-[14rem] sm:basis-56";

/** ظهور متدرج ناعم للبطاقات من الأسفل للأعلى. */
const RISE_IN = "animate-in fade-in-0 slide-in-from-bottom-2 fill-mode-both duration-500";
const riseDelay = (index: number) => ({ animationDelay: `${Math.min(index, 8) * 60}ms` });

interface TreasuryVessel {
  vId: string;
  kind: "cashbox" | "bank" | "wallet";
  name: string;
  isDefault?: boolean | null;
}

export interface TreasuryOverviewProps {
  isRtl: boolean;
  currencySymbol: string;
  totals: { inflow: number; outflow: number; net: number; count: number };
  currencyBalances?: readonly (readonly [string, number])[];
  vessels: readonly TreasuryVessel[];
  vesselStats: ReadonlyMap<string, { inflow: number; outflow: number; count: number }>;
  selectedVesselId: string;
  loading: boolean;
  loadingVessels: boolean;
  refreshing: boolean;
  onSelectVessel: (id: string) => void;
  onReceipt: () => void;
  onSupplierPayment: () => void;
  onExpense: () => void;
  onTransfer: () => void;
  onRefresh: () => void;
  onStatement: () => void;
}

/** Presentation only: amounts and filtering remain owned by the register. */
export function TreasuryOverview({
  isRtl,
  currencySymbol,
  totals,
  currencyBalances = [],
  vessels,
  vesselStats,
  selectedVesselId,
  loading,
  loadingVessels,
  refreshing,
  onSelectVessel,
  onReceipt,
  onSupplierPayment,
  onExpense,
  onTransfer,
  onRefresh,
  onStatement,
}: TreasuryOverviewProps) {
  const [showAllVessels, setShowAllVessels] = useState(false);
  const selectedVessel = vessels.find((vessel) => vessel.vId === selectedVesselId);
  const visibleVessels = showAllVessels
    ? vessels
    : vessels.filter((vessel, index) => index < 4 || vessel.vId === selectedVesselId);
  const subtitle = selectedVessel
    ? isRtl
      ? `السندات الجديدة ستُسجَّل على: ${selectedVessel.name}`
      : `New vouchers will use: ${selectedVessel.name}`
    : isRtl
      ? "إدارة الأوعية المالية ومتابعة السندات من مكان واحد"
      : "Manage financial vessels and vouchers in one place";

  return (
    <section
      className="min-w-0 space-y-5"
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
      <div
        className={FLUID_ROW}
        aria-label={isRtl ? "إجماليات الحركات المعروضة" : "Displayed movement totals"}
      >
        {[
          {
            key: "in",
            title: isRtl ? "إجمالي الوارد" : "Total inflow",
            value: totals.inflow,
            icon: <ArrowDownToLine />,
            tone: "success",
            subtitle: isRtl ? "حسب التصفية الحالية" : "Current filters",
          },
          {
            key: "out",
            title: isRtl ? "إجمالي الصادر" : "Total outflow",
            value: totals.outflow,
            icon: <ArrowUpFromLine />,
            tone: "danger",
            subtitle: isRtl ? "حسب التصفية الحالية" : "Current filters",
          },
          {
            key: "net",
            title: isRtl ? "الصافي حسب السجل" : "Net per register",
            value: totals.net,
            icon: <Scale />,
            tone: totals.net >= 0 ? "info" : "warning",
            subtitle: isRtl ? "الوارد ناقص الصادر" : "Inflow minus outflow",
          },
        ].map((card, index) => (
          <div key={card.key} className={cn(FLUID_ITEM, RISE_IN)} style={riseDelay(index)}>
            <VortexMetricCard
              title={card.title}
              value={card.value}
              type="currency"
              currency={currencySymbol}
              icon={card.icon}
              tone={card.tone}
              loading={loading}
              animateValue
              tinted
              subtitle={card.subtitle}
              className="h-full"
            />
          </div>
        ))}
      </div>
      {currencyBalances.length > 0 && (
        <section
          className="space-y-2"
          aria-label={isRtl ? "الرصيد حسب العملة" : "Balance by currency"}
        >
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <h2 className="text-sm font-semibold">
              {isRtl ? "الرصيد حسب العملة" : "Balance by currency"}{" "}
              <span className="ms-1 text-xs text-muted-foreground">
                ({toSystemDigits(currencyBalances.length)})
              </span>
            </h2>
            <span className="text-xs text-muted-foreground">
              {isRtl ? "الحركات المعروضة" : "Displayed movements"}
            </span>
          </div>
          <div className={FLUID_ROW}>
            {currencyBalances.map(([code, balance], index) => (
              <div key={code} className={cn(FLUID_ITEM, RISE_IN)} style={riseDelay(index)}>
                <VortexMetricCard
                  title={code}
                  value={balance}
                  currency={code}
                  type="currency"
                  icon={<Wallet />}
                  tone={balance < 0 ? "warning" : "info"}
                  loading={loading}
                  animateValue
                  tinted
                  subtitle={
                    isRtl ? "صافي الحركة بالعملة الأصلية" : "Net movement in original currency"
                  }
                  className="h-full"
                />
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="space-y-3" aria-label={isRtl ? "الأوعية المالية" : "Financial vessels"}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">
              {isRtl ? "الأوعية المالية" : "Financial vessels"}{" "}
              <span className="ms-1 text-xs text-muted-foreground">
                ({toSystemDigits(vessels.length)})
              </span>
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {isRtl
                ? "اختر وعاءً لتصفية السجل وتوجيه السندات الجديدة"
                : "Select a vessel to filter the register and direct new vouchers"}
            </p>
          </div>
          {selectedVesselId !== "all" && (
            <Button variant="ghost" size="sm" onClick={() => onSelectVessel("all")}>
              {isRtl ? "إلغاء التحديد" : "Clear selection"}
            </Button>
          )}
        </div>
        {loadingVessels ? (
          <p
            role="status"
            className="flex items-center gap-2 rounded-2xl border border-border/60 bg-surface/50 px-4 py-3 text-xs text-muted-foreground"
          >
            <span className="size-1.5 animate-pulse rounded-full bg-primary/60" />
            {isRtl ? "جارٍ تجهيز الأوعية المالية…" : "Preparing financial vessels…"}
          </p>
        ) : vessels.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
            {isRtl
              ? "لا توجد أوعية مالية نشطة. أضف صندوقًا أو حسابًا من إعدادات المنشأة."
              : "No active financial vessels. Add a cashbox or account in company settings."}
          </p>
        ) : (
          <div className={FLUID_ROW}>
            {visibleVessels.map((vessel, index) => {
              const stats = vesselStats.get(vessel.vId) ?? { inflow: 0, outflow: 0, count: 0 };
              const selected = selectedVesselId === vessel.vId;
              const label =
                vessel.kind === "cashbox"
                  ? isRtl
                    ? "صندوق"
                    : "Cashbox"
                  : vessel.kind === "bank"
                    ? isRtl
                      ? "حساب بنكي"
                      : "Bank"
                    : isRtl
                      ? "محفظة"
                      : "Wallet";
              return (
                <button
                  key={vessel.vId}
                  type="button"
                  aria-pressed={selected}
                  aria-label={vessel.name}
                  onClick={() => onSelectVessel(selected ? "all" : vessel.vId)}
                  style={riseDelay(index)}
                  className={cn(
                    FLUID_ITEM,
                    RISE_IN,
                    "rounded-2xl text-start outline-offset-4 transition focus-visible:outline-2 focus-visible:outline-primary sm:rounded-3xl",
                    selected && "ring-2 ring-primary/50",
                  )}
                >
                  <VortexMetricCard
                    title={vessel.name}
                    value={stats.inflow - stats.outflow}
                    currency={currencySymbol}
                    type="currency"
                    subtitle={`${isRtl ? "وارد" : "In"} ${formatSystemNumber(stats.inflow)} · ${isRtl ? "صادر" : "Out"} ${formatSystemNumber(stats.outflow)}`}
                    badge={vessel.isDefault ? `${label} · ${isRtl ? "افتراضي" : "Default"}` : label}
                    icon={
                      vessel.kind === "cashbox" ? (
                        <Wallet />
                      ) : vessel.kind === "bank" ? (
                        <Building2 />
                      ) : (
                        <CreditCard />
                      )
                    }
                    tone={
                      vessel.kind === "cashbox"
                        ? "success"
                        : vessel.kind === "bank"
                          ? "info"
                          : "warning"
                    }
                    highlight={selected}
                    loading={loading}
                    animateValue
                    tinted
                    className="h-full"
                  />
                </button>
              );
            })}
          </div>
        )}
        {vessels.length > 4 && (
          <Button variant="ghost" size="sm" onClick={() => setShowAllVessels(!showAllVessels)}>
            {showAllVessels
              ? isRtl
                ? "إظهار أقل"
                : "Show fewer"
              : isRtl
                ? "عرض كل الأوعية"
                : "Show all vessels"}
          </Button>
        )}
      </section>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-border/60 pt-3">
        <span className="text-xs text-muted-foreground">
          {isRtl
            ? `${toSystemDigits(totals.count)} حركة حسب التصفية الحالية`
            : `${toSystemDigits(totals.count)} movements with current filters`}
        </span>
        <div className="flex shrink-0 gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={isRtl ? "تحديث الخزينة" : "Refresh treasury"}
            title={isRtl ? "تحديث" : "Refresh"}
            onClick={onRefresh}
            disabled={refreshing}
          >
            <RefreshCw className={cn(refreshing && "animate-spin")} />
          </Button>
          <Button variant="outline" size="sm" icon={<FileSpreadsheet />} onClick={onStatement}>
            {isRtl ? "الكشف التفصيلي" : "Detailed statement"}
          </Button>
        </div>
      </div>
    </section>
  );
}
