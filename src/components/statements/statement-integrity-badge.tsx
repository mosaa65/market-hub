/**
 * StatementIntegrityBadge — شارة فرق التسوية والمطابقة التشخيصية
 *
 * تعرض الفرق الموقّع والمطلق بين رصيد الدفتر (مصدر الحقيقة) والرصيد المخزَّن،
 * مع تصنيف محايد وديناميكي للحالة (دون افتراض أسباب غير مثبتة مثل المرتجعات).
 *
 * إجراءات إعادة الاحتساب تمر بمعاينة مسبقة (dry-run) وتوثيق للسبب، ولا تُنفَّذ
 * تلقائيًا عند الاشتباه بتعاكس الإشارة أو وجود مستندات مفقودة/يتيمة.
 */

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "@/components/ui/sonner";
import { recalcCustomerBalanceFn } from "@/functions/treasury/recalc-customer-balance";
import { fmtAmount, fmtSignedAmount } from "@/lib/statements/format";
import type { StatementIntegrity, StatementIntegrityStatus } from "@/lib/statements/types";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface StatementIntegrityBadgeProps {
  integrity: StatementIntegrity;
  /** مدمج: شارة صغيرة للسطور · موسّع: بطاقة تحذير كاملة */
  variant?: "inline" | "panel";
  className?: string;
  /** عميل الكشف — عند تمريره يتاح زر معاينة إعادة الاحتساب في البطاقة */
  customerId?: string;
  /** يُستدعى بعد نجاح المطابقة لإعادة قراءة الكشف */
  onReconciled?: () => void;
}

/** وصف محايد ودقيق لكل حالة مطابقة — لا يدّعي سببًا لم يُثبت بالبيانات */
export function describeIntegrityStatus(
  status: StatementIntegrityStatus | undefined,
  ar: boolean,
): { label: string; detail: string; requiresAcknowledgement: boolean } {
  switch (status) {
    case "sign_inversion_suspected":
      return {
        label: ar ? "اشتباه تعاكس إشارة" : "Possible sign inversion",
        detail: ar
          ? "رصيد الدفتر والرصيد المخزَّن متعاكسان إشارةً. هذا ليس فرق تقريب؛ يُرجى فحص القيود والافتتاحيات والمستندات وتقارير الأستاذ العام قبل اعتماد أي إعادة احتساب."
          : "Ledger and cached balances have opposite signs. This is not a rounding issue; inspect entries, opening balances, documents, and GL before recalculating.",
        requiresAcknowledgement: true,
      };
    case "ledger_empty":
      return {
        label: ar ? "دفتر فارغ مقابل رصيد مخزَّن" : "Empty ledger vs cached balance",
        detail: ar
          ? "لا توجد قيود في دفتر العميل بينما الرصيد المخزَّن غير صفري. قد يكون السبب ترحيلًا ناقصًا أو رصيدًا افتتاحيًا غير مسجل في الدفتر."
          : "No ledger entries exist while the cached balance is non-zero. Check missing postings or opening balances.",
        requiresAcknowledgement: true,
      };
    case "orphan_reference":
      return {
        label: ar ? "مراجع دفترية يتيمة" : "Orphan ledger references",
        detail: ar
          ? "توجد قيود دفترية تشير إلى مستندات غير موجودة أو غير مكتملة. إعادة الاحتساب لا تُصلح المرجع المفقود."
          : "Some ledger entries point to missing documents. Recalculation will not fix orphan references.",
        requiresAcknowledgement: true,
      };
    case "missing_document_movement":
      return {
        label: ar ? "مستندات بلا حركة دفترية" : "Documents missing ledger entries",
        detail: ar
          ? "توجد مستندات مالية مرتبطة بالطرف دون قيد مقابل في دفتر الذمم. راجع تقرير الاستثناءات قبل أي تعديل."
          : "Financial documents exist without matching ledger postings. Review the exception report first.",
        requiresAcknowledgement: true,
      };
    case "gl_mismatch":
      return {
        label: ar ? "فرق مع دفتر الأستاذ العام" : "GL reconciliation mismatch",
        detail: ar
          ? "صافي دفتر الطرف لا يطابق رصيد الحساب المقابل في دفتر الأستاذ العام — يلزم تدقيق محاسبي."
          : "Sub-ledger balance does not match the control account in the general ledger — accountant audit required.",
        requiresAcknowledgement: true,
      };
    case "cache_mismatch":
    case "unclassified":
    default:
      return {
        label: ar ? "فرق غير مصنف" : "Unclassified discrepancy",
        detail: ar
          ? "فرق غير مصنف — راجع تقرير المطابقة وتفاصيل القيود والمستندات قبل الاعتماد على الرصيد المخزَّن."
          : "Unclassified difference — review the reconciliation report and source entries before trusting the cached balance.",
        requiresAcknowledgement: true,
      };
  }
}

export function StatementIntegrityBadge({
  integrity,
  variant = "inline",
  className,
  customerId,
  onReconciled,
}: StatementIntegrityBadgeProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const [reconciling, setReconciling] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [reasonInput, setReasonInput] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);

  const effectiveStatus: StatementIntegrityStatus =
    integrity.status ??
    (integrity.ledgerBalance * (integrity.cachedBalance ?? 0) < 0
      ? "sign_inversion_suspected"
      : "unclassified");

  const statusMeta = describeIntegrityStatus(effectiveStatus, ar);
  const requiresAck = statusMeta.requiresAcknowledgement;
  const trimmedReason = reasonInput.trim();
  const canSubmit =
    Boolean(customerId) &&
    !reconciling &&
    trimmedReason.length >= 4 &&
    (!requiresAck || acknowledged);

  async function executeReconcile() {
    if (!canSubmit || !customerId) return;
    setReconciling(true);
    try {
      const res = await recalcCustomerBalanceFn({
        data: {
          customerId,
          reason: trimmedReason,
          type: "recalculation",
        },
      });
      const result = ((res as { result?: Record<string, unknown> })?.result ?? {}) as {
        difference?: number;
        changed?: boolean;
        status?: string;
      };
      if (result.status === "broken_documents") {
        toast.warning(
          ar
            ? "تم تحديث الرصيد المخزَّن، لكن ما تزال هناك مستندات مالية مفقودة أو يتيمة — راجع المحاسب"
            : "Cached balance updated, but missing or orphan financial documents remain — review with accountant",
        );
      } else if (result.changed) {
        toast.success(
          ar
            ? "تم تحديث الرصيد المخزَّن ليطابق دفتر العميل وسُجّل السبب في التدقيق"
            : "Cached balance updated to match the customer ledger and logged for audit",
        );
      } else {
        toast.info(ar ? "الرصيد مطابق أصلًا" : "Balance already reconciled");
      }
      setPreviewOpen(false);
      setReasonInput("");
      setAcknowledged(false);
      onReconciled?.();
    } catch (error) {
      toast.error((error as Error)?.message ?? (ar ? "تعذّرت المطابقة" : "Reconciliation failed"));
    } finally {
      setReconciling(false);
    }
  }

  // لا فرق → لا شيء يُعرض في النمط المدمج، وتأكيد صغير في النمط الموسّع
  if (!integrity.hasGap) {
    if (variant === "inline") return null;
    return (
      <div
        className={cn(
          "flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-xs text-emerald-600",
          className,
        )}
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span>
          {ar
            ? "مطابقة تامة: رصيد الدفتر يساوي الرصيد المخزَّن"
            : "Fully reconciled: ledger matches cached balance"}
        </span>
      </div>
    );
  }

  const difference = integrity.difference ?? 0;
  const signedDiff = fmtSignedAmount(difference);
  const absDiff = fmtAmount(Math.abs(difference));
  const ledger = fmtAmount(integrity.ledgerBalance);
  const cached = fmtAmount(integrity.cachedBalance ?? 0);
  const isSignInversion =
    effectiveStatus === "sign_inversion_suspected" || integrity.signInversionSuspected === true;

  const tooltipText = ar
    ? `${statusMeta.label} · الدفتر: ${ledger} · المخزَّن: ${cached} · الفرق الموقَّع: ${signedDiff} (المقدار: ${absDiff})`
    : `${statusMeta.label} · Ledger: ${ledger} · Cached: ${cached} · Signed diff: ${signedDiff} (abs: ${absDiff})`;

  if (variant === "inline") {
    return (
      <TooltipProvider delayDuration={150}>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className={cn(
                "inline-flex cursor-help items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                isSignInversion
                  ? "border-rose-500/45 bg-rose-500/10 text-rose-600"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-600",
                className,
              )}
            >
              {isSignInversion ? (
                <ShieldAlert className="h-3 w-3 shrink-0" />
              ) : (
                <AlertTriangle className="h-3 w-3 shrink-0" />
              )}
              <span dir="ltr">{signedDiff}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
            {tooltipText}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  const toneBorder = isSignInversion
    ? "border-rose-500/45 bg-rose-500/5"
    : "border-amber-500/40 bg-amber-500/5";
  const toneText = isSignInversion ? "text-rose-700" : "text-amber-700";

  return (
    <div className={cn("rounded-xl border p-3.5 text-xs", toneBorder, className)}>
      <div className="flex items-start gap-2.5">
        {isSignInversion ? (
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
        ) : (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className={cn("flex flex-wrap items-center gap-2 font-semibold", toneText)}>
            <span>
              {ar
                ? "تنبيه تسوية: يوجد فرق بين رصيد الدفتر والرصيد المخزَّن"
                : "Reconciliation warning: ledger and cached balance differ"}
            </span>
            <span
              className={cn(
                "rounded-md border px-1.5 py-0.5 text-[10px] font-bold",
                isSignInversion
                  ? "border-rose-500/35 bg-rose-500/10 text-rose-700"
                  : "border-amber-500/35 bg-amber-500/10 text-amber-700",
              )}
            >
              {statusMeta.label}
            </span>
          </div>

          <div
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]",
              toneText,
            )}
          >
            <span>
              {ar ? "رصيد الدفتر" : "Ledger"}: <b dir="ltr">{ledger}</b>
            </span>
            <span className="opacity-40">|</span>
            <span>
              {ar ? "المخزَّن" : "Cached"}: <b dir="ltr">{cached}</b>
            </span>
            <span className="opacity-40">|</span>
            <span>
              {ar ? "الفرق (دفتر − مخزَّن)" : "Diff (ledger − cached)"}:{" "}
              <b dir="ltr">{signedDiff}</b>{" "}
              <span className="opacity-75">
                ({ar ? "المقدار" : "abs"}: <span dir="ltr">{absDiff}</span>)
              </span>
            </span>
          </div>

          {(integrity.entryCount !== undefined ||
            integrity.totalLedgerDebit !== undefined ||
            integrity.totalLedgerCredit !== undefined) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-muted-foreground">
              {integrity.entryCount !== undefined && (
                <span>
                  {ar ? "عدد القيود الدفترية" : "Ledger rows"}: <b>{integrity.entryCount}</b>
                </span>
              )}
              {integrity.totalLedgerDebit !== undefined && (
                <span>
                  {ar ? "مجموع المدين" : "Total debit"}:{" "}
                  <b dir="ltr">{fmtAmount(integrity.totalLedgerDebit)}</b>
                </span>
              )}
              {integrity.totalLedgerCredit !== undefined && (
                <span>
                  {ar ? "مجموع الدائن" : "Total credit"}:{" "}
                  <b dir="ltr">{fmtAmount(integrity.totalLedgerCredit)}</b>
                </span>
              )}
              {integrity.orphanCount ? (
                <span className="text-rose-600">
                  {ar ? "مراجع يتيمة" : "Orphans"}: <b>{integrity.orphanCount}</b>
                </span>
              ) : null}
              {integrity.missingDocumentCount ? (
                <span className="text-rose-600">
                  {ar ? "مستندات بلا قيد" : "Unposted docs"}:{" "}
                  <b>{integrity.missingDocumentCount}</b>
                </span>
              ) : null}
            </div>
          )}

          <div className={cn("flex items-start gap-1.5 pt-0.5 text-[11px] opacity-90", toneText)}>
            <Info className="mt-0.5 h-3 w-3 shrink-0" />
            <span>{statusMeta.detail}</span>
          </div>

          {customerId && !previewOpen && (
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className={cn(
                "mt-1.5 inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition",
                isSignInversion
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20",
              )}
            >
              <RefreshCw className="h-3 w-3" />
              {ar
                ? "معاينة إعادة احتساب الرصيد المخزَّن (لا تكتب فورًا)"
                : "Preview balance recalculation (dry-run)"}
            </button>
          )}

          {customerId && previewOpen && (
            <div className="mt-2 space-y-2 rounded-lg border border-border/70 bg-background/80 p-3 text-[11px] text-foreground">
              <div className="font-semibold">
                {ar
                  ? "معاينة قبل التعديل — تحديث الرصيد المخزَّن لا يُصلح القيود الناقصة أو المعكوسة"
                  : "Pre-write preview — updating cached balance does not fix missing or inverted entries"}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono">
                <span>
                  {ar ? "قبل (المخزَّن)" : "Before (cached)"}: <b dir="ltr">{cached}</b>
                </span>
                <span>
                  {ar ? "بعد (صافي الدفتر)" : "After (ledger)"}: <b dir="ltr">{ledger}</b>
                </span>
                <span>
                  {ar ? "التغيير" : "Change"}: <b dir="ltr">{signedDiff}</b>
                </span>
              </div>
              <label className="block space-y-1">
                <span className="text-muted-foreground">
                  {ar
                    ? "سبب المطابقة (مطلوب لسجل التدقيق):"
                    : "Reconciliation reason (required for audit log):"}
                </span>
                <input
                  type="text"
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  placeholder={
                    ar
                      ? "مثال: بعد مراجعة القيود والمستندات تم تأكيد صافي الدفتر"
                      : "e.g. Verified ledger entries and source documents"
                  }
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:border-primary"
                />
              </label>
              {requiresAck && (
                <label className="flex items-start gap-2 text-[11px] text-rose-700">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(e) => setAcknowledged(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    {ar
                      ? "أُقرّ أنني راجعت تفاصيل الدفتر والمستندات وأتحمل مسؤولية تحديث الرصيد المخزَّن فقط."
                      : "I acknowledge I reviewed ledger entries and documents and authorize updating the cached balance only."}
                  </span>
                </label>
              )}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void executeReconcile()}
                  disabled={!canSubmit}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
                >
                  {reconciling ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3 w-3" />
                  )}
                  {ar ? "تأكيد تحديث الرصيد المخزَّن" : "Confirm cached balance update"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewOpen(false);
                    setAcknowledged(false);
                  }}
                  disabled={reconciling}
                  className="rounded-md border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-muted"
                >
                  {ar ? "إلغاء" : "Cancel"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * شارة اشتقاق البيانات — تُوضّح عندما تُجمَع الحركات من مصادر مستندية
 * (مثل سجل الخزينة المشتق) بدل دفتر أستاذ فرعي مستقل.
 */
function DerivedDataBadge({ className }: { className?: string }) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            className={cn(
              "inline-flex cursor-help items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-600",
              className,
            )}
          >
            <Info className="h-3 w-3 shrink-0" />
            {ar ? "بيانات مُشتقّة من المستندات" : "Derived from documents"}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-xs leading-relaxed">
          {ar
            ? "هذه الحركات مجمَّعة من جداول المستندات والمدفوعات المصدرية. تحقّق من مصدر كل صف ومرجعه قبل المطابقة النهائية."
            : "These movements are compiled from source document and payment tables. Check each row's source and reference during reconciliation."}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * شارة نوع المصدر — تُوضّح من أين جاءت الأرقام.
 */
export function SourceBadge({
  derived,
  hasSourceData,
  className,
}: {
  derived: boolean;
  hasSourceData: boolean;
  className?: string;
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";

  if (!hasSourceData) {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-full border border-muted-foreground/25 bg-surface-2 px-2 py-0.5 text-[10px] text-muted-foreground",
          className,
        )}
      >
        <Info className="h-3 w-3 shrink-0" />
        {ar ? "لا توجد حركات" : "No movements"}
      </span>
    );
  }

  return derived ? (
    <DerivedDataBadge className={className} />
  ) : (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600",
        className,
      )}
    >
      <CheckCircle2 className="h-3 w-3 shrink-0" />
      {ar ? "من دفتر الحساب" : "From ledger"}
    </span>
  );
}
