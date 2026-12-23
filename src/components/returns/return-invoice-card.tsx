/**
 * بطاقة ملخص الفاتورة الأصلية المختارة في شاشة المرتجع — شريط واحد مدمج:
 * أيقونة طريقة السداد الدائرية + الرقم + صورة الطرف واسمه + التاريخ والوقت،
 * ثم أرقام الفاتورة كرقائق صغيرة في السطر نفسه على الشاشات الواسعة وتحته على
 * الجوال، حتى تبقى أكبر مساحة ممكنة لأسطر الأصناف.
 */
import { CalendarClock } from "lucide-react";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { formatFormalDateTime, toSystemDigits } from "@/lib/format-preferences";
import type { ReturnSourceInvoice } from "@/lib/returns/create-return";
import { PartyAvatar } from "@/components/commerce/party-picker";
import {
  SettlementKindAvatar,
  SettlementKindBadge,
} from "@/components/documents/settlement-kind-avatar";
import { invoiceSettlementKind } from "@/components/documents/settlement-kind-visual";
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
  const kind = invoiceSettlementKind(invoice.payment_method, invoice.payment_state);
  const when = formatFormalDateTime(invoice.created_at, { isRtl });
  const partyName = invoice.party_name ?? "—";

  const cells: { label: string; value: string; tone: string }[] = [
    { label: isRtl ? "الإجمالي" : "Total", value: money(total), tone: "text-foreground" },
    {
      label: isRtl ? "المسدد" : "Paid",
      value: money(paid),
      tone: "text-emerald-600 dark:text-emerald-400",
    },
    {
      label: isRtl ? "المتبقي" : "Open",
      value: money(open),
      tone: open > 0 ? "text-amber-600 dark:text-amber-300" : "text-muted-foreground",
    },
    {
      label: isRtl ? "مرتجع سابق" : "Returned",
      value: returnsTotal == null ? "…" : money(returnsTotal),
      tone: returnsTotal ? "text-rose-600 dark:text-rose-300" : "text-muted-foreground",
    },
  ];

  return (
    <div
      className={cn(
        "rounded-2xl border border-border/80 bg-card px-3 py-2 shadow-xs animate-in fade-in-0 slide-in-from-top-1 duration-200",
        className,
      )}
    >
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <SettlementKindAvatar kind={kind} isRtl={isRtl} />
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="font-mono text-sm font-black text-foreground">
                {toSystemDigits(invoice.invoice_number)}
              </span>
              <SettlementKindBadge kind={kind} isRtl={isRtl} />
              {invoice.payment_state === "partial" && (
                <PaymentStateBadge state="partial" isArabic={isRtl} />
              )}
            </div>
            <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
              <PartyAvatar name={partyName} className="size-4 text-[8px]" />
              <span className="sr-only">{partyLabel}:</span>
              <strong className="min-w-0 truncate font-semibold text-foreground">
                {partyName}
              </strong>
              <span aria-hidden className="text-border">
                •
              </span>
              <CalendarClock className="size-3 shrink-0" />
              <span className="shrink-0 font-mono tabular-nums" dir="ltr">
                {when.date}
              </span>
              {when.time && (
                <span className="shrink-0 font-mono tabular-nums opacity-75" dir="ltr">
                  {when.time}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1 lg:flex lg:shrink-0 lg:gap-1.5">
          {cells.map((cell) => (
            <div
              key={cell.label}
              className="min-w-0 rounded-xl border border-border/60 bg-surface-2/40 px-2 py-1 lg:min-w-[5.5rem]"
            >
              <span className="block truncate text-[9px] font-bold text-muted-foreground">
                {cell.label}
              </span>
              <span
                className={cn(
                  "block truncate font-mono text-[11px] font-bold tabular-nums",
                  cell.tone,
                )}
              >
                {toSystemDigits(cell.value)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
