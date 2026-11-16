/**
 * Expense summary cards — unified VortexMetricCard standard.
 *
 * Uses the system-wide VortexMetricCard component for visual and behavioral
 * consistency across all modules (Purchases, Sales, Customers, Expenses).
 */

import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { useI18n } from "@/lib/i18n";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import type { ExpenseSummary } from "@/lib/expenses/types";
import { AlertTriangle, CheckCircle2, Clock, Receipt } from "lucide-react";

/** A locally-built zero summary so cards have stable content immediately. */
const EMPTY_SUMMARY: ExpenseSummary = {
  period_total: 0,
  posted_total: 0,
  paid_total: 0,
  outstanding_total: 0,
  pending_total: 0,
  draft_total: 0,
  total_count: 0,
  pending_count: 0,
  unpaid_count: 0,
  partial_count: 0,
  paid_count: 0,
  draft_count: 0,
  overdue_count: 0,
  overdue_total: 0,
};

export type ExpenseSummaryFilterKey =
  | "period_total"
  | "paid_total"
  | "outstanding_total"
  | "pending_total"
  | "posted_total";

export function ExpenseSummaryCards({
  summary,
  loading,
  onSelect,
  activeKey,
}: {
  summary: ExpenseSummary | undefined;
  loading?: boolean;
  /** Clicking a card applies the matching filter. */
  onSelect?: (card: ExpenseSummaryFilterKey) => void;
  activeKey?: ExpenseSummaryFilterKey | null;
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const data = summary ?? EMPTY_SUMMARY;

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
      {/* 1. إجمالي المصروفات */}
      <VortexMetricCard
        title={ar ? "إجمالي المصروفات" : "Total Expenses"}
        value={toSystemDigits(money(data.period_total))}
        subtitle={`${toSystemDigits(String(data.total_count || 0))} ${ar ? "مصروف مسجل" : "records"}`}
        icon={<Receipt className="size-5" />}
        iconClassName="bg-primary/10 text-primary border border-primary/20"
        badge={ar ? "الإجمالي" : "Total"}
        onClick={onSelect ? () => onSelect("period_total") : undefined}
        highlight={activeKey === "period_total"}
        className={onSelect ? "cursor-pointer" : undefined}
      />

      {/* 2. المدفوع نقداً */}
      <VortexMetricCard
        title={ar ? "المدفوع نقداً" : "Paid to Date"}
        value={toSystemDigits(money(data.paid_total))}
        subtitle={`${toSystemDigits(String(data.paid_count || 0))} ${ar ? "مسدد بالكامل" : "settled"}`}
        icon={<CheckCircle2 className="size-5" />}
        iconClassName="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
        badge={ar ? "مسدد" : "Settled"}
        onClick={onSelect ? () => onSelect("paid_total") : undefined}
        highlight={activeKey === "paid_total"}
        className={onSelect ? "cursor-pointer" : undefined}
      />

      {/* 3. المستحق وغير المسدد */}
      <VortexMetricCard
        title={ar ? "المستحق وغير المسدد" : "Outstanding Due"}
        value={toSystemDigits(money(data.outstanding_total))}
        subtitle={`${toSystemDigits(String(data.unpaid_count + data.partial_count || 0))} ${ar ? "بانتظار السداد" : "unpaid"}${
          data.overdue_count > 0 ? ` (${data.overdue_count} ${ar ? "متأخر" : "overdue"})` : ""
        }`}
        icon={<AlertTriangle className="size-5" />}
        iconClassName="bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
        badge={ar ? "التزامات" : "Payables"}
        onClick={onSelect ? () => onSelect("outstanding_total") : undefined}
        highlight={activeKey === "outstanding_total"}
        className={onSelect ? "cursor-pointer" : undefined}
      />

      {/* 4. بانتظار الاعتماد */}
      <VortexMetricCard
        title={ar ? "بانتظار الاعتماد" : "Pending Approvals"}
        value={toSystemDigits(money(data.pending_total))}
        subtitle={`${toSystemDigits(String(data.pending_count || 0))} ${ar ? "قيد المراجعة" : "pending review"}`}
        icon={<Clock className="size-5" />}
        iconClassName="bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
        badge={ar ? "قيد الاعتماد" : "Pending"}
        onClick={onSelect ? () => onSelect("pending_total") : undefined}
        highlight={activeKey === "pending_total"}
        className={onSelect ? "cursor-pointer" : undefined}
      />
    </div>
  );
}
