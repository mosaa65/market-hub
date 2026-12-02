/**
 * سجل حركات العميل — فواتير وسندات ودفعات مقدمة ورصيد افتتاحي في قائمة واحدة.
 *
 * كان السجل يعرض المشتريات من `sales_invoices` (نقدًا وآجلًا) والمدفوعات من
 * `customer_payments` وحدها، فلا تظهر مبيعات الدفع الفوري في المدفوعات إطلاقًا
 * (لأنها لا تُنشئ سند قبض). النتيجة: «مشتريات» مرتفعة و«مدفوعات» منخفضة
 * ورصيد يبدو مدينًا لعميل خالص.
 *
 * الآن المبالغ كلها من الدفتر (`customer_ledger`) وهو مصدر الحقيقة للأرصدة،
 * والدور (فاتورة/سند/رصيد افتتاحي) من المستند. انظر
 * `src/lib/statements/adapters/customer-movements.ts`.
 */
import { useMemo, useState } from "react";
import { CreditCard, FileClock, Receipt, ScaleIcon, Wallet } from "lucide-react";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { Ltr } from "@/components/ltr-value";
import type { CustomerMovement } from "@/lib/statements/adapters/customer-movements";

type TabKey = "all" | "invoice" | "receipt" | "refund" | "opening";

const KIND_META: Record<
  CustomerMovement["kind"],
  { ar: string; en: string; tint: string; icon: typeof Receipt }
> = {
  invoice: {
    ar: "فاتورة بيع",
    en: "Sales invoice",
    tint: "border-primary/20 bg-primary/10 text-primary",
    icon: Receipt,
  },
  receipt: {
    ar: "سند قبض",
    en: "Receipt",
    tint: "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    icon: CreditCard,
  },
  opening: {
    ar: "رصيد افتتاحي",
    en: "Opening balance",
    tint: "border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-300",
    icon: FileClock,
  },
  refund: {
    ar: "استرداد نقدي",
    en: "Refund",
    tint: "border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-300",
    icon: Wallet,
  },
  adjustment: {
    ar: "تسوية",
    en: "Adjustment",
    tint: "border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-300",
    icon: ScaleIcon,
  },
};

export function CustomerMovementsPanel({
  movements,
  isAr,
  emptyHint,
}: {
  movements: CustomerMovement[];
  isAr: boolean;
  emptyHint?: string;
}) {
  const [tab, setTab] = useState<TabKey>("all");

  const counts = useMemo(
    () => ({
      all: movements.length,
      invoice: movements.filter((row) => row.kind === "invoice").length,
      receipt: movements.filter((row) => row.kind === "receipt").length,
      refund: movements.filter((row) => row.kind === "refund").length,
      opening: movements.filter((row) => row.kind === "opening").length,
    }),
    [movements],
  );

  const shown = useMemo(() => {
    if (tab === "all") return movements;
    if (tab === "invoice") return movements.filter((row) => row.kind === "invoice");
    if (tab === "receipt") return movements.filter((row) => row.kind === "receipt");
    if (tab === "refund") return movements.filter((row) => row.kind === "refund");
    return movements.filter((row) => row.kind === "opening");
  }, [movements, tab]);

  const tabs: Array<{ key: TabKey; ar: string; en: string; count: number }> = [
    { key: "all", ar: "الكل", en: "All", count: counts.all },
    { key: "invoice", ar: "فواتير", en: "Invoices", count: counts.invoice },
    { key: "receipt", ar: "سندات", en: "Receipts", count: counts.receipt },
    // يظهر التبويب فقط عند وجود استرداد فعلي حتى لا يضيف ضوضاء.
    ...(counts.refund > 0
      ? [{ key: "refund" as const, ar: "استرداد", en: "Refunds", count: counts.refund }]
      : []),
    { key: "opening", ar: "رصيد افتتاحي", en: "Opening", count: counts.opening },
  ];

  if (movements.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border/80 py-14 text-center text-xs text-muted-foreground">
        {emptyHint ?? (isAr ? "لا توجد حركات مسجلة لهذا العميل حتى الآن" : "No records yet")}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-1 rounded-xl border border-border/70 bg-card p-0.5">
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
            const isReceipt = item.kind === "receipt";
            const isRefund = item.kind === "refund";
            const movementSign =
              isRefund || (item.kind === "opening" && item.credit > item.debit) ? "−" : "+";
            const movementAmountClass =
              isRefund || (item.kind === "opening" && item.credit > item.debit)
                ? "text-rose-600 dark:text-rose-300"
                : "text-emerald-600 dark:text-emerald-300";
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

            return (
              <article
                key={item.id}
                className={`overflow-hidden rounded-2xl border bg-card ${
                  isInvoice ? "border-border/80" : "border-emerald-500/25 bg-emerald-500/[0.03]"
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
                      <p className="truncate text-sm font-bold text-foreground">
                        {meta[isAr ? "ar" : "en"]}
                        {item.reference ? (
                          <span className="ms-2 font-mono text-[11px] text-muted-foreground">
                            {item.reference}
                          </span>
                        ) : null}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        <Ltr>{formatFormalDate(item.occurredAt, { isRtl: isAr })}</Ltr>
                      </p>
                    </div>
                  </div>
                  {isInvoice ? (
                    <span
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusTone}`}
                    >
                      {statusText}
                    </span>
                  ) : (
                    <span
                      className={`shrink-0 font-mono text-sm font-black tabular-nums ${movementAmountClass}`}
                    >
                      {movementSign}
                      <Ltr>{money(item.amount)}</Ltr>
                    </span>
                  )}
                </div>

                <div className="border-t border-border/50 bg-muted/10 px-4 py-2.5 text-xs">
                  {isInvoice && item.invoice ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">
                          {isAr ? "إجمالي الفاتورة:" : "Total:"}
                        </span>
                        <span className="font-mono font-black text-foreground">
                          <Ltr>{money(item.invoice.total)}</Ltr>
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono text-[11px]">
                        <span className="text-emerald-600 dark:text-emerald-300">
                          {isAr ? "مسدد:" : "Paid:"}{" "}
                          <b>
                            <Ltr>{money(item.invoice.paid)}</Ltr>
                          </b>
                        </span>
                        <span className="text-muted-foreground/40">•</span>
                        <span className="text-amber-600 dark:text-amber-300">
                          {isAr ? "متبقي:" : "Due:"}{" "}
                          <b>
                            <Ltr>{money(item.invoice.remaining)}</Ltr>
                          </b>
                        </span>
                      </div>
                    </div>
                  ) : isReceipt && item.appliedInvoices && item.appliedInvoices.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-bold text-muted-foreground">
                        {isAr
                          ? "الفواتير التي سُددت بهذا السند:"
                          : "Invoices settled by this receipt:"}
                      </p>
                      <div className="space-y-1 rounded-xl border border-border/60 bg-background/80 p-2">
                        {item.appliedInvoices.map((inv) => (
                          <div
                            key={`${inv.invoiceId}-${inv.invoiceNumber}`}
                            className="flex items-center justify-between text-[11px]"
                          >
                            <span className="flex items-center gap-1 font-mono font-bold text-foreground">
                              <Receipt className="size-3 text-primary" />
                              {isAr ? "فاتورة" : "Invoice"} {inv.invoiceNumber}
                            </span>
                            <span className="font-mono font-bold text-emerald-600 dark:text-emerald-300">
                              <Ltr>{money(inv.amount)}</Ltr>
                            </span>
                          </div>
                        ))}
                      </div>
                      {item.retainedCredit > 0 && (
                        <p className="rounded-lg bg-sky-500/10 px-2 py-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                          {isAr
                            ? `${toSystemDigits(money(item.retainedCredit))} بقي رصيداً دائناً للعميل بعد السداد.`
                            : `${toSystemDigits(money(item.retainedCredit))} kept as customer credit.`}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[10px] text-muted-foreground">
                        {item.tenderBreakdown
                          ? item.tenderBreakdown
                          : (item.description ?? meta[isAr ? "ar" : "en"])}
                      </span>
                      <span className={`font-mono text-xs font-bold ${movementAmountClass}`}>
                        <Ltr>{money(item.amount)}</Ltr>
                      </span>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
