/**
 * تحذير صحة بيانات الخزينة (بند E2-أ).
 *
 * يظهر عند فشل تحميل الكشف كاملاً أو أي مصدر من مصادره، بدل عرض رصيد ناقص
 * بثقة. الأرصدة المعروضة مع هذا التحذير قد لا تشمل حركات المصدر الفاشل.
 */
import { AlertTriangle, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { CashSourceFailure } from "@/lib/statements/adapters/cash-source-health";

interface TreasurySourceWarningProps {
  isRtl: boolean;
  /** خطأ تحميل الكشف كاملاً. */
  loadError?: unknown;
  failedSources?: readonly CashSourceFailure[];
  balancesIncomplete?: boolean;
  retrying?: boolean;
  onRetry: () => void;
}

export function TreasurySourceWarning({
  isRtl,
  loadError,
  failedSources = [],
  balancesIncomplete = false,
  retrying = false,
  onRetry,
}: TreasurySourceWarningProps) {
  if (!loadError && failedSources.length === 0) return null;

  const fatal = Boolean(loadError);
  const title = fatal
    ? isRtl
      ? "تعذّر تحميل حركات الخزينة"
      : "Treasury movements could not be loaded"
    : balancesIncomplete
      ? isRtl
        ? "الأرصدة المعروضة قد تكون ناقصة"
        : "Displayed balances may be incomplete"
      : isRtl
        ? "بعض البيانات المساندة لم تُحمَّل"
        : "Some supporting data did not load";
  const detail = fatal
    ? isRtl
      ? "لا تعتمد على أي رصيد في هذه الشاشة حتى تنجح إعادة المحاولة."
      : "Do not rely on any balance on this screen until a retry succeeds."
    : balancesIncomplete
      ? isRtl
        ? "تعذّر تحميل مصادر حركات التالية، فلا تشملها الأرصدة والإجماليات:"
        : "These movement sources failed to load and are not included in balances and totals:"
      : isRtl
        ? "المبالغ سليمة، لكن قد تظهر بعض الأسماء ناقصة:"
        : "Amounts are complete, but some names may be missing:";
  const fatalMessage =
    loadError instanceof Error ? loadError.message : loadError ? String(loadError) : "";

  return (
    <div
      role="alert"
      className={
        fatal || balancesIncomplete
          ? "rounded-xl border border-destructive/40 bg-destructive/5 px-3.5 py-3 text-xs text-destructive"
          : "rounded-xl border border-amber-500/40 bg-amber-500/5 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200"
      }
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-bold">{title}</p>
          <p>{detail}</p>
          {fatal ? (
            fatalMessage ? (
              <p className="opacity-80">{fatalMessage}</p>
            ) : null
          ) : (
            <ul className="list-disc space-y-0.5 ps-4">
              {failedSources.map((source) => (
                <li key={source.key}>
                  <span className="font-semibold">{source.label}</span>
                  <span className="opacity-80"> — {source.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0 gap-1.5"
          disabled={retrying}
          onClick={onRetry}
        >
          <RefreshCw className={retrying ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden />
          {isRtl ? "إعادة المحاولة" : "Retry"}
        </Button>
      </div>
    </div>
  );
}
