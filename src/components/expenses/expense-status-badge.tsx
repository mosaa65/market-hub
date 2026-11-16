/**
 * Expense unified status badge.
 *
 * Provides a single, clear, unambiguous status badge for every row in the register,
 * preventing duplicate/conflicting stacked badges (e.g. showing "معتمد" and "غير مسدد" together).
 */

import { cn } from "@/lib/utils";
import { toneClasses } from "@/design/styles";
import { useI18n } from "@/lib/i18n";
import { EXPENSE_STATUS_META } from "@/lib/expenses/query-keys";
import type { ExpenseStatus } from "@/lib/expenses/types";
import { Lock } from "lucide-react";

export interface ExpenseStatusBadgeProps {
  status: ExpenseStatus;
  paid?: number;
  total?: number;
  className?: string;
  showLock?: boolean;
}

export function ExpenseStatusBadge({
  status,
  paid,
  total,
  className,
  showLock = false,
}: ExpenseStatusBadgeProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";

  // Single unified calculation if paid and total are provided
  if (paid !== undefined && total !== undefined) {
    const isSettled = total > 0 && paid >= total - 0.005;
    const isPartial = paid > 0 && !isSettled;

    if (isSettled) {
      return (
        <span
          className={cn(
            "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium",
            toneClasses.success.badge,
            className,
          )}
          title={ar ? "مسدد بالكامل" : "Fully paid"}
        >
          {showLock && <Lock className="size-2.5" aria-hidden />}
          {ar ? "مسدد" : "Paid"}
        </span>
      );
    }

    if (isPartial) {
      return (
        <span
          className={cn(
            "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium",
            toneClasses.warning.badge,
            className,
          )}
          title={ar ? "مسدد جزئياً" : "Partially paid"}
        >
          {showLock && <Lock className="size-2.5" aria-hidden />}
          {ar ? "مسدد جزئياً" : "Partial"}
        </span>
      );
    }

    if (status === "POSTED") {
      return (
        <span
          className={cn(
            "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium",
            toneClasses.info.badge,
            className,
          )}
          title={ar ? "مرحّل بالدفاتر (مستحق السداد)" : "Posted payable"}
        >
          {showLock && <Lock className="size-2.5" aria-hidden />}
          {ar ? "مرحّل" : "Posted"}
        </span>
      );
    }
  }

  // Base workflow status
  const meta = EXPENSE_STATUS_META[status] ?? EXPENSE_STATUS_META.DRAFT;
  const label =
    status === "APPROVED"
      ? ar
        ? "معتمد"
        : "Approved"
      : status === "SUBMITTED"
        ? ar
          ? "بانتظار الاعتماد"
          : "Pending"
        : status === "DRAFT"
          ? ar
            ? "مسودة"
            : "Draft"
          : status === "REJECTED"
            ? ar
              ? "مرفوض"
              : "Rejected"
            : status === "CANCELLED"
              ? ar
                ? "ملغي"
                : "Cancelled"
              : status === "PAID"
                ? ar
                  ? "مسدد"
                  : "Paid"
                : status === "CLOSED"
                  ? ar
                    ? "مغلق"
                    : "Closed"
                  : status;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium",
        toneClasses[meta.tone].badge,
        className,
      )}
      title={label}
    >
      {showLock && meta.immutable ? <Lock className="size-2.5" aria-hidden /> : null}
      {label}
    </span>
  );
}

/**
 * Legacy payment badge placeholder.
 * Retained for backwards compatibility if referenced, but renders null when unified badge is in place.
 */
export function ExpensePaymentBadge(_props: {
  paid: number;
  total: number;
  status: ExpenseStatus;
  className?: string;
}) {
  return null;
}
