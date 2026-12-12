/** بطاقة ملخص الفاتورة الأصلية المختارة في شاشة المرتجع. */
import { Calendar, FileText, User } from "lucide-react";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import type { ReturnSourceInvoice } from "@/lib/returns/create-return";
import { PaymentStateBadge } from "./invoice-picker";

export function ReturnInvoiceCard({
  invoice,
  returnsTotal,
  isRtl,
  partyLabel,
  className,
}: {
  invoice: ReturnSourceInvoice;
  returnsTotal: number | null;
  isRtl: boolean;
  partyLabel: string;
  className?: string;
}) {
  const total = Number(invoice.total) || 0;
  const paid = Number(invoice.paid) || 0;
  const open = Math.max(0, Math.round((total - paid) * 100) / 100);
  const cells: { label: string; value: string; tone?: string }[] = [
    { label: isRtl ? "الإجمالي" : "Total", value: money(total) },
    {
      label: isRtl ? "المسدد" : "Paid",
      value: money(paid),
      tone: "text-emerald-600 dark:text-emerald-400",
    },
    {
      label: isRtl ? "المتبقي" : "Open",
      value: money(open),
      tone: open > 0 ? "text-amber-700 dark:text-amber-300" : undefined,
    },
    {
      label: isRtl ? "مرتجع سابق" : "Returned",
      value: returnsTotal == null ? "…" : money(returnsTotal),
    },
  ];

  return (
    <div
      className={cn("rounded-2xl border border-border/80 bg-card px-3 py-2.5 shadow-xs", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <FileText className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-black text-foreground">
                #{toSystemDigits(invoice.invoice_number)}
              </span>
              <PaymentStateBadge state={invoice.payment_state} isArabic={isRtl} />
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <User className="size-3" />
                {partyLabel}:{" "}
                <strong className="font-semibold text-foreground">
                  {invoice.party_name ?? "—"}
                </strong>
              </span>
              <span className="inline-flex items-center gap-1">
                <Calendar className="size-3" />
                {formatFormalDate(invoice.created_at, { isRtl })}
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {cells.map((cell) => (
          <div
            key={cell.label}
            className="rounded-xl border border-border/60 bg-surface-2/40 px-2 py-1.5"
          >
            <span className="block text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
              {cell.label}
            </span>
            <span
              className={`block font-mono text-xs font-bold tabular-nums ${cell.tone ?? "text-foreground"}`}
            >
              {toSystemDigits(cell.value)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
