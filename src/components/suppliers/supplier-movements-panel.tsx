/**
 * سجل حركات المورد — فواتير توريد وسندات صرف ومرتجعات وأرصدة افتتاحية في واجهة واحدة موحدة.
 */

import { useMemo, useState } from "react";
import {
  FileClock,
  Receipt,
  ScaleIcon,
  RotateCcw,
  CheckCircle2,
  Clock,
  AlertCircle,
  Banknote,
} from "lucide-react";
import { money } from "@/lib/format";
import { formatFormalDate } from "@/lib/format-preferences";
import { Ltr } from "@/components/ltr-value";
import type {
  SupplierMovement,
  SupplierMovementKind,
} from "@/lib/statements/adapters/supplier-movements";

type TabKey = "all" | "invoice" | "payment" | "return" | "opening";

const KIND_META: Record<
  SupplierMovementKind,
  { ar: string; en: string; tint: string; icon: typeof Receipt }
> = {
  invoice: {
    ar: "فاتورة شراء",
    en: "Purchase invoice",
    tint: "border-primary/20 bg-primary/10 text-primary",
    icon: Receipt,
  },
  payment: {
    ar: "سند صرف دفعة",
    en: "Payment voucher",
    tint: "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    icon: Banknote,
  },
  return: {
    ar: "مرتجع مشتريات",
    en: "Purchase return",
    tint: "border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-300",
    icon: RotateCcw,
  },
  opening: {
    ar: "رصيد افتتاحي",
    en: "Opening balance",
    tint: "border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-300",
    icon: FileClock,
  },
  adjustment: {
    ar: "تسوية حساب",
    en: "Adjustment",
    tint: "border-purple-500/20 bg-purple-500/10 text-purple-600 dark:text-purple-300",
    icon: ScaleIcon,
  },
};

export function SupplierMovementsPanel({
  movements,
  isAr,
  emptyHint,
}: {
  movements: SupplierMovement[];
  isAr: boolean;
  emptyHint?: string;
}) {
  const [tab, setTab] = useState<TabKey>("all");

  const counts = useMemo(
    () => ({
      all: movements.length,
      invoice: movements.filter((row) => row.kind === "invoice").length,
      payment: movements.filter((row) => row.kind === "payment").length,
      return: movements.filter((row) => row.kind === "return").length,
      opening: movements.filter((row) => row.kind === "opening" || row.kind === "adjustment")
        .length,
    }),
    [movements],
  );

  const shown = useMemo(() => {
    if (tab === "all") return movements;
    if (tab === "invoice") return movements.filter((row) => row.kind === "invoice");
    if (tab === "payment") return movements.filter((row) => row.kind === "payment");
    if (tab === "return") return movements.filter((row) => row.kind === "return");
    return movements.filter((row) => row.kind === "opening" || row.kind === "adjustment");
  }, [movements, tab]);

  const tabs: Array<{ key: TabKey; ar: string; en: string; count: number }> = [
    { key: "all", ar: "الكل", en: "All", count: counts.all },
    { key: "invoice", ar: "فواتير الشراء", en: "Purchases", count: counts.invoice },
    { key: "payment", ar: "سندات الصرف والمدفوعات", en: "Payments", count: counts.payment },
    ...(counts.return > 0
      ? [{ key: "return" as const, ar: "المرتجعات", en: "Returns", count: counts.return }]
      : []),
    ...(counts.opening > 0
      ? [
          {
            key: "opening" as const,
            ar: "رصيد افتتاحي وتسويات",
            en: "Opening & Adjustments",
            count: counts.opening,
          },
        ]
      : []),
  ];

  if (movements.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border/80 py-14 text-center text-xs text-muted-foreground">
        {emptyHint ?? (isAr ? "لا توجد حركات مسجلة لهذا المورد حتى الآن" : "No records yet")}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* شريط تبويبات التصفية */}
      <div className="flex flex-wrap items-center justify-start gap-1 rounded-xl border border-border/70 bg-card p-1">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
              tab === item.key
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {isAr ? item.ar : item.en} ({item.count})
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/80 py-10 text-center text-xs text-muted-foreground">
          {isAr ? "لا توجد حركات في هذا التصنيف" : "No movements in this category"}
        </div>
      ) : (
        <div className="space-y-2.5">
          {shown.map((item) => {
            const meta = KIND_META[item.kind];
            const Icon = meta.icon;
            const isInvoice = item.kind === "invoice";
            const isPayment = item.kind === "payment";
            const isReturn = item.kind === "return";

            const statusTone =
              item.paymentStatus === "paid"
                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                : item.paymentStatus === "partial"
                  ? "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-300"
                  : item.paymentStatus === "zero"
                    ? "border-border bg-muted text-muted-foreground"
                    : "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300";

            const statusText =
              item.paymentStatus === "paid"
                ? isAr
                  ? "مسددة بالكامل"
                  : "Paid"
                : item.paymentStatus === "partial"
                  ? isAr
                    ? "مسددة جزئياً"
                    : "Partially paid"
                  : item.paymentStatus === "zero"
                    ? isAr
                      ? "صفرية"
                      : "Zero"
                    : isAr
                      ? "غير مسددة"
                      : "Unpaid";

            const statusIcon =
              item.paymentStatus === "paid" ? (
                <CheckCircle2 className="size-3 text-emerald-600 dark:text-emerald-300" />
              ) : item.paymentStatus === "partial" ? (
                <Clock className="size-3 text-amber-600 dark:text-amber-300" />
              ) : (
                <AlertCircle className="size-3 text-rose-600 dark:text-rose-300" />
              );

            return (
              <article
                key={item.id}
                className={`overflow-hidden rounded-2xl border bg-card transition hover:border-primary/40 ${
                  isInvoice
                    ? "border-border/80"
                    : isPayment
                      ? "border-emerald-500/25 bg-emerald-500/[0.02]"
                      : isReturn
                        ? "border-sky-500/25 bg-sky-500/[0.02]"
                        : "border-purple-500/25 bg-purple-500/[0.02]"
                }`}
              >
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={`grid size-10 shrink-0 place-items-center rounded-xl border ${meta.tint}`}
                    >
                      <Icon className="size-4.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-bold text-foreground">
                          {meta[isAr ? "ar" : "en"]}
                        </p>
                        {item.reference ? (
                          <span className="font-mono text-xs font-semibold text-primary">
                            {item.reference}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        <Ltr>{formatFormalDate(item.occurredAt, { isRtl: isAr })}</Ltr>
                        {item.paymentMethod && (
                          <span className="ms-2 inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                            {item.paymentMethod}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {isInvoice ? (
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusTone}`}
                      >
                        {statusIcon}
                        {statusText}
                      </span>
                    </div>
                  ) : (
                    <div className="text-end">
                      <span className="shrink-0 font-mono text-sm font-black tabular-nums text-emerald-600 dark:text-emerald-300">
                        −<Ltr>{money(item.amount)}</Ltr>
                      </span>
                      <p className="text-[10px] text-muted-foreground">
                        {isPayment
                          ? isAr
                            ? "سداد يُخفّض المستحق"
                            : "Paid / Reduces due"
                          : isReturn
                            ? isAr
                              ? "مرتجع يُخفّض المستحق"
                              : "Return / Reduces due"
                            : isAr
                              ? "تسوية"
                              : "Adjustment"}
                      </p>
                    </div>
                  )}
                </div>

                {/* تفاصيل إضافية أسفل الحركة */}
                {isInvoice && item.invoice && (
                  <div className="border-t border-border/50 bg-muted/10 px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">
                          {isAr ? "إجمالي الفاتورة:" : "Invoice Total:"}
                        </span>
                        <span className="font-mono font-black text-foreground">
                          <Ltr>{money(item.invoice.total)}</Ltr>
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono text-[11px]">
                        <span className="text-emerald-600 dark:text-emerald-300">
                          {isAr ? "المسدد:" : "Paid:"}{" "}
                          <b>
                            <Ltr>{money(item.invoice.paid)}</Ltr>
                          </b>
                        </span>
                        <span className="text-muted-foreground/40">•</span>
                        <span
                          className={
                            item.invoice.remaining > 0
                              ? "text-amber-600 dark:text-amber-300 font-bold"
                              : "text-muted-foreground"
                          }
                        >
                          {isAr ? "المتبقي:" : "Due:"}{" "}
                          <b>
                            <Ltr>{money(item.invoice.remaining)}</Ltr>
                          </b>
                        </span>
                      </div>
                    </div>
                    {item.description && (
                      <p className="mt-1 text-[11px] text-muted-foreground italic">
                        {item.description}
                      </p>
                    )}
                  </div>
                )}

                {isPayment && item.payment?.notes && (
                  <div className="border-t border-border/50 bg-muted/10 px-4 py-2 text-xs text-muted-foreground">
                    <span className="font-semibold">{isAr ? "ملاحظة: " : "Note: "}</span>
                    {item.payment.notes}
                  </div>
                )}

                {isReturn && item.returnItem?.note && (
                  <div className="border-t border-border/50 bg-muted/10 px-4 py-2 text-xs text-muted-foreground">
                    <span className="font-semibold">{isAr ? "سبب الإرجاع: " : "Reason: "}</span>
                    {item.returnItem.note}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
