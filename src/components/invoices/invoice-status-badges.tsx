import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  getDocumentStatusMeta,
  getPaymentStatusMeta,
  type InvoiceDocumentStatus,
  type InvoicePaymentStatus,
  type InvoiceStatusBreakdown,
} from "@/lib/invoices/invoice-status";
import { cn } from "@/lib/utils";

interface StatusBadgeProps {
  lang: "ar" | "en";
  size?: "sm" | "md";
  className?: string;
}

export function InvoiceDocumentStatusBadge({
  status,
  lang,
  size = "sm",
  className,
}: StatusBadgeProps & { status: InvoiceDocumentStatus }) {
  const meta = getDocumentStatusMeta(status, lang);
  const Icon =
    status === "partial_return" || status === "fully_returned"
      ? RotateCcw
      : status === "cancelled"
        ? XCircle
        : status === "draft"
          ? FileText
          : ShieldCheck;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-semibold",
        size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs",
        meta.badgeClass,
        className,
      )}
    >
      <Icon className={size === "sm" ? "size-3" : "size-3.5"} />
      <span>{meta.label}</span>
    </span>
  );
}

export function InvoicePaymentStatusBadge({
  status,
  lang,
  size = "sm",
  className,
}: StatusBadgeProps & { status: InvoicePaymentStatus }) {
  const meta = getPaymentStatusMeta(status, lang);
  const Icon =
    status === "paid"
      ? CheckCircle2
      : status === "partial"
        ? Clock
        : status === "closed_by_return"
          ? RotateCcw
          : status === "cancelled"
            ? XCircle
            : status === "unpaid"
              ? AlertCircle
              : FileText;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-semibold",
        size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs",
        meta.badgeClass,
        className,
      )}
    >
      <Icon className={size === "sm" ? "size-3" : "size-3.5"} />
      <span>{meta.label}</span>
    </span>
  );
}

/**
 * Renders independent document/return status and payment status badges together
 * for cards, list rows, and drawers.
 *
 * When `showConfirmedDocumentBadge` is false (recommended for compact cards/lists),
 * a regular confirmed invoice with no returns shows only its payment status badge,
 * whereas partial or full returns always render their explicit return badge alongside payment.
 */
export function InvoiceDualStatusBadges({
  breakdown,
  lang,
  size = "sm",
  showConfirmedDocumentBadge = false,
  className,
}: {
  breakdown: Pick<InvoiceStatusBreakdown, "documentStatus" | "paymentStatus">;
  lang: "ar" | "en";
  size?: "sm" | "md";
  showConfirmedDocumentBadge?: boolean;
  className?: string;
}) {
  const { documentStatus, paymentStatus } = breakdown;
  const isDraftOrCancelled = documentStatus === "draft" || documentStatus === "cancelled";

  if (isDraftOrCancelled) {
    return (
      <div className={cn("inline-flex flex-wrap items-center gap-1.5", className)}>
        <InvoiceDocumentStatusBadge status={documentStatus} lang={lang} size={size} />
      </div>
    );
  }

  const showDocumentBadge =
    showConfirmedDocumentBadge ||
    documentStatus === "partial_return" ||
    documentStatus === "fully_returned";

  return (
    <div className={cn("inline-flex flex-wrap items-center gap-1.5", className)}>
      {showDocumentBadge && (
        <InvoiceDocumentStatusBadge status={documentStatus} lang={lang} size={size} />
      )}
      <InvoicePaymentStatusBadge status={paymentStatus} lang={lang} size={size} />
    </div>
  );
}
