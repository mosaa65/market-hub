"use client";

/**
 * تعديل سند قبض (عميل) أو سند صرف (مورد) بعد اعتماده.
 *
 * الواجهة هي نفس نموذج الإضافة `PartyVoucherForm` (نفس الترتيب والشكل والتنقل)،
 * مع المكونات التي يحتاجها التعديل: بطاقة الطرف ورصيده، الفواتير المسددة،
 * موانع التعديل المالي، تفاصيل الشيك، المرجع، سبب التعديل، أثر التعديل، وسجل المراجعات.
 *
 * منهج الترحيل لا يتغير (يتولاه الخادم): لا يُحذف القيد الأصلي، بل يُعكس بقيد عكسي
 * ثم يُعاد الترحيل بقيد جديد مع إعادة توزيع المبلغ على الفواتير وإعادة احتساب رصيد
 * الطرف. رقم السند لا يتغير، وكل تعديل يُحفظ كمراجعة مع سببه ولقطة قبل/بعد.
 *
 * قواعد الإرسال حتى لا يُسجَّل تعديل مالي غير مقصود:
 *   • الحقول المالية تُرسل فقط عند تغيّرها فعلاً، والطريقة تُرسل فقط عند تغيير الطريقة.
 *   • الطرف والفاتورة المرتبطة لا يتغيران من هذا النموذج.
 *   • عند وجود موانع مالية تُقفل الحقول المالية ويبقى البيان قابلاً للتعديل.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  FileText,
  Hash,
  History,
  Landmark,
  Loader2,
  PencilLine,
  ShieldCheck,
  User,
  Wallet,
} from "lucide-react";
import { VortexDrawerDialog } from "@/components/vortex-ui";
import { VoucherRevisionBadge } from "@/components/vouchers/voucher-display";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import {
  PartyVoucherForm,
  toNumberOrNull,
  useVoucherSettlement,
} from "@/components/vouchers/party-voucher-form";
import { toast } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { money } from "@/lib/format";
import { formatRevisionVersion, toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";
import {
  executeEditCustomerPayment,
  executeEditSupplierPayment,
  fetchVoucherEditContext,
  fetchVoucherRevisions,
} from "@/lib/api/treasury-bridge";

export interface VoucherEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentType: "customer_payment" | "supplier_payment";
  documentId: string | null;
  onSaved?: () => void;
}

type Snapshot = Record<string, any>;

function sameNum(a: number | null | undefined, b: number | null | undefined) {
  return Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 0.005;
}

const norm = (v: unknown) => String(v ?? "").trim();
const dateOnly = (v: unknown) => String(v ?? "").slice(0, 10);

const fieldClass =
  "h-10 w-full rounded-xl border border-border bg-card px-3 text-xs font-medium text-foreground transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:cursor-not-allowed disabled:opacity-60";

export function VoucherEditDialog({
  open,
  onOpenChange,
  documentType,
  documentId,
  onSaved,
}: VoucherEditDialogProps) {
  const queryClient = useQueryClient();
  const isCustomer = documentType === "customer_payment";
  const payment = useVoucherSettlement(isCustomer ? "customer_receipt" : "supplier_payment", {
    editing: true,
  });
  const { settlement, setSettlement, resolveMethodId } = payment;

  const contextQuery = useQuery({
    queryKey: ["voucher-edit-context", documentType, documentId],
    queryFn: () => fetchVoucherEditContext(documentType, documentId!),
    enabled: open && !!documentId,
    staleTime: 0,
    gcTime: 0,
  });
  const revisionsQuery = useQuery({
    queryKey: ["voucher-revisions", documentType, documentId],
    queryFn: () => fetchVoucherRevisions(documentType, documentId!),
    enabled: open && !!documentId,
  });

  const ctx = contextQuery.data;
  const snap = React.useMemo<Snapshot>(() => (ctx?.snapshot ?? {}) as Snapshot, [ctx]);
  const partyId: string | null = (isCustomer ? snap.customerId : snap.supplierId) ?? null;
  const partyName = String((isCustomer ? snap.customerName : snap.supplierName) ?? "—");

  // رصيد الطرف الحالي (يتضمن أثر هذا السند بمبلغه الأصلي)
  const balanceQuery = useQuery({
    queryKey: ["voucher-edit-party-balance", documentType, partyId],
    enabled: open && !!partyId,
    staleTime: 0,
    queryFn: async () => {
      const res = isCustomer
        ? await supabase.from("customers").select("balance").eq("id", partyId!).maybeSingle()
        : await supabase.from("suppliers").select("balance").eq("id", partyId!).maybeSingle();
      if (res.error) throw res.error;
      return Number((res.data as { balance?: number | null } | null)?.balance ?? 0);
    },
  });

  const [amount, setAmount] = React.useState("");
  const [paymentDate, setPaymentDate] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [editReason, setEditReason] = React.useState("");
  const [chequeNumber, setChequeNumber] = React.useState("");
  const [chequeBank, setChequeBank] = React.useState("");
  const [chequeDueDate, setChequeDueDate] = React.useState("");
  const [chequeDrawer, setChequeDrawer] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);

  // القيم الأصلية كما حفظها الخادم
  const original = React.useMemo(() => {
    const s = snap;
    return {
      amount: Number(s.amount ?? 0),
      date: dateOnly(s.paymentDate),
      methodKey: String((isCustomer ? s.paymentMethodId || s.method : s.paymentMethod) || "cash"),
      legacyMethod: String((isCustomer ? s.method : s.paymentMethod) || "cash"),
      cashboxId: (s.cashboxId as string | null) ?? null,
      bankAccountId: (s.bankAccountId as string | null) ?? null,
      reference: norm(s.paymentReference),
      notes: norm(isCustomer ? s.note : s.notes),
      chequeNumber: norm(s.cheque?.chequeNumber),
      chequeBank: norm(s.cheque?.bankName),
      chequeDueDate: dateOnly(s.cheque?.dueDate),
      chequeDrawer: norm(s.cheque?.drawer),
    };
  }, [snap, isCustomer]);

  // تعبئة النموذج من لقطة السند عند كل فتح/تحميل
  React.useEffect(() => {
    if (!open || !ctx) return;
    setAmount(original.amount ? String(original.amount) : "");
    setPaymentDate(original.date || todayKey());
    setNotes(original.notes);
    setChequeNumber(original.chequeNumber);
    setChequeBank(original.chequeBank);
    setChequeDueDate(original.chequeDueDate);
    setChequeDrawer(original.chequeDrawer);
    setEditReason("");
    setShowHistory(false);
    setSettlement({
      method: original.legacyMethod,
      paymentMethodId: original.methodKey,
      cashboxId: original.cashboxId,
      bankAccountId: original.bankAccountId,
      reference: original.reference,
      paymentReference: original.reference || null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ctx]);

  React.useEffect(() => {
    if (!open) setSaving(false);
  }, [open]);

  const financialLocked = !ctx?.canEdit || !ctx?.canEditFinancial;
  const amountValue = toNumberOrNull(amount) ?? 0;
  const isCheque = payment.legacyMethod === "cheque" || payment.methodId === "cheque";
  const methodChanged = !!ctx && payment.methodId !== resolveMethodId(original.methodKey);
  const reference = norm(settlement.reference);

  const chequeChanged =
    isCustomer &&
    isCheque &&
    (norm(chequeNumber) !== original.chequeNumber ||
      norm(chequeBank) !== original.chequeBank ||
      chequeDueDate !== original.chequeDueDate ||
      norm(chequeDrawer) !== original.chequeDrawer);

  const financialChanged =
    !!ctx &&
    (!sameNum(amountValue, original.amount) ||
      paymentDate !== original.date ||
      methodChanged ||
      (settlement.cashboxId ?? null) !== original.cashboxId ||
      (settlement.bankAccountId ?? null) !== original.bankAccountId ||
      chequeChanged);
  const descriptiveChanged =
    !!ctx && (norm(notes) !== original.notes || (isCustomer && reference !== original.reference));
  const hasChanges = financialChanged || descriptiveChanged;
  const reasonValid = norm(editReason).length >= 3;
  const missingReference = isCustomer && financialChanged && payment.needsReference && !reference;
  const missingCheque = isCustomer && financialChanged && isCheque && !norm(chequeNumber);

  const blockReason: string | null = !ctx
    ? null
    : !ctx.canEdit
      ? "تعديل السندات مسموح فقط للمالك أو المدير أو المحاسب"
      : financialChanged && financialLocked
        ? "التعديل المالي غير متاح لهذا السند"
        : amountValue <= 0
          ? "أدخل مبلغاً أكبر من الصفر"
          : !hasChanges
            ? "لم تُجرِ أي تغيير على السند بعد"
            : missingReference
              ? "أدخل رقم المرجع لطريقة الدفع المختارة"
              : missingCheque
                ? "رقم الشيك مطلوب"
                : !reasonValid
                  ? "اكتب سبب التعديل (3 أحرف على الأقل)"
                  : null;
  const canSubmit = !!ctx && !blockReason && !saving;

  // رصيد الطرف بعد التعديل = الرصيد الحالي + المبلغ الأصلي − المبلغ الجديد
  const currentBalance = balanceQuery.data;
  const balanceAfter =
    currentBalance == null ? null : currentBalance + original.amount - amountValue;
  const partyWord = isCustomer ? "العميل" : "المورد";
  const balancePreview =
    balanceAfter == null || !ctx
      ? null
      : balanceAfter > 0.001
        ? {
            label: isCustomer ? "المتبقي على العميل بعد التعديل" : "المتبقي للمورد بعد التعديل",
            value: balanceAfter,
            tone: "due" as const,
          }
        : balanceAfter < -0.001
          ? {
              label: isCustomer
                ? "رصيد دائن للعميل بعد التعديل"
                : "رصيد مدفوع مقدماً للمورد بعد التعديل",
              value: balanceAfter,
              tone: "credit" as const,
            }
          : {
              label: `يُسوّى رصيد ${partyWord} بالكامل`,
              value: 0,
              tone: "settled" as const,
            };

  const allocations: Array<{ invoiceId: string; invoiceNumber?: string; amount: number }> =
    Array.isArray(snap.allocations) ? snap.allocations : [];
  const linkedInvoice =
    isCustomer && snap.invoiceId
      ? allocations.find((a) => a.invoiceId === snap.invoiceId)
      : undefined;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctx || !documentId) return;
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    setSaving(true);
    try {
      const reason = norm(editReason);
      const res = isCustomer
        ? await executeEditCustomerPayment({
            paymentId: documentId,
            expectedRevision: ctx.revision,
            editReason: reason,
            ...(financialChanged
              ? {
                  amount: amountValue,
                  paymentDate,
                  ...(methodChanged
                    ? { method: payment.methodId, paymentMethodId: payment.methodId }
                    : {}),
                  cashboxId: settlement.cashboxId ?? null,
                  bankAccountId: settlement.bankAccountId ?? null,
                  ...(isCheque
                    ? {
                        chequeNumber: norm(chequeNumber) || null,
                        chequeBank: norm(chequeBank) || null,
                        chequeDueDate: chequeDueDate || null,
                        chequeDrawer: norm(chequeDrawer) || null,
                      }
                    : {}),
                }
              : {}),
            paymentReference: reference || null,
            note: norm(notes) || null,
          })
        : await executeEditSupplierPayment({
            paymentId: documentId,
            expectedRevision: ctx.revision,
            editReason: reason,
            ...(financialChanged
              ? {
                  amount: amountValue,
                  paymentDate,
                  ...(methodChanged ? { paymentMethod: payment.legacyMethod } : {}),
                  cashboxId: settlement.cashboxId ?? null,
                  bankAccountId: settlement.bankAccountId ?? null,
                }
              : {}),
            notes: norm(notes) || null,
          });

      toast.success(
        res.editKind === "financial"
          ? `تم تعديل السند ${toSystemDigits(ctx.documentNumber)}: عُكس القيد الأصلي وأُعيد الترحيل — النسخة الحالية ${formatRevisionVersion(res.revision)}`
          : `تم حفظ تعديل بيانات السند ${toSystemDigits(ctx.documentNumber)} — النسخة الحالية ${formatRevisionVersion(res.revision)}`,
      );
      for (const key of [
        "voucher-edit-context",
        "voucher-revisions",
        "voucher-edit-party-balance",
        "customers",
        "customer",
        "customer-ledger",
        "suppliers",
        "supplier",
        "payments",
        "treasury",
        "treasury-registers",
        "treasury-register-ledger",
        "cash-statement",
        "sales-invoices",
        "purchase-invoices",
        "payment-reminders",
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      onSaved?.();
      onOpenChange(false);
    } catch (err: unknown) {
      toast.error(err instanceof Error && err.message ? err.message : "تعذر تعديل السند");
    } finally {
      setSaving(false);
    }
  };

  const title = isCustomer ? "تعديل سند قبض" : "تعديل سند صرف";
  const revisions = revisionsQuery.data ?? [];

  return (
    <VortexDrawerDialog
      open={open}
      onOpenChange={(o) => !saving && onOpenChange(o)}
      size="md"
      title={
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate">{title}</span>
          {ctx && (
            <span
              className={cn(
                "shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-xs font-bold [unicode-bidi:isolate]",
                isCustomer
                  ? "border-primary/20 bg-primary/10 text-primary"
                  : "border-rose-500/20 bg-rose-500/10 text-rose-700 dark:text-rose-300",
              )}
            >
              {toSystemDigits(ctx.documentNumber)}
            </span>
          )}
          {ctx && <VoucherRevisionBadge revision={ctx.revision} showOriginal />}
        </div>
      }
      subtitle={
        ctx
          ? `رقم السند لا يتغير، والتعديل المالي يعكس القيد ويعيد ترحيله — النسخة الحالية ${formatRevisionVersion(ctx.revision)}`
          : "رقم السند لا يتغير، والتعديل المالي يعكس القيد ويعيد ترحيله"
      }
      icon={
        <div
          className={cn(
            "grid size-10 place-items-center rounded-2xl shadow-md",
            isCustomer ? "bg-foreground text-background" : "bg-rose-600 text-white",
          )}
        >
          <PencilLine className="size-5" />
        </div>
      }
    >
      {contextQuery.isLoading && (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
          جارٍ تحميل بيانات السند...
        </div>
      )}

      {contextQuery.isError && (
        <div className="my-2 rounded-2xl border border-destructive/40 bg-destructive/5 p-3 text-xs font-semibold text-destructive">
          {(contextQuery.error as Error)?.message || "تعذر تحميل بيانات السند"}
        </div>
      )}

      {ctx && (
        <PartyVoucherForm
          kind={isCustomer ? "customer_receipt" : "supplier_payment"}
          onSubmit={handleSubmit}
          onCancel={() => onOpenChange(false)}
          lockFinancial={financialLocked}
          hideMethodReference={!isCustomer}
          autoFocusAmount
          header={
            <div className="space-y-2">
              {/* بطاقة الطرف — ثابتة في التعديل */}
              <div className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-background/80 px-2.5 py-2 shadow-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <PartyAvatar name={partyName} className="size-8 text-xs" />
                  <div className="min-w-0">
                    <span className="block truncate text-xs font-bold text-foreground">
                      {partyName}
                    </span>
                    <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                      <User className="size-3" aria-hidden />
                      {isCustomer ? "العميل" : "المورد / المستفيد"}
                      <span aria-hidden>·</span>
                      النسخة {formatRevisionVersion(ctx.revision)}
                    </span>
                  </div>
                </div>
                {currentBalance != null && (
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-bold tabular-nums shadow-2xs [unicode-bidi:isolate]",
                      currentBalance < 0
                        ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                    )}
                    title={
                      isCustomer
                        ? currentBalance < 0
                          ? "رصيد دائن للعميل"
                          : "مستحق على العميل"
                        : currentBalance < 0
                          ? "مدفوع مقدماً للمورد"
                          : "مستحق للمورد"
                    }
                  >
                    <Wallet className="size-3 opacity-70" aria-hidden />
                    {currentBalance < 0 ? (isCustomer ? "دائن " : "مقدم ") : ""}
                    {money(Math.abs(currentBalance))}
                  </span>
                )}
              </div>

              {/* الفواتير التي يسددها السند حالياً */}
              {allocations.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-border/60 bg-muted/30 px-2.5 py-2 text-[11px]">
                  <span className="flex items-center gap-1 font-bold text-muted-foreground">
                    <FileText className="size-3.5" aria-hidden />
                    يسدد حالياً:
                  </span>
                  {allocations.map((a) => (
                    <span
                      key={a.invoiceId}
                      className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-background px-1.5 py-0.5 font-semibold"
                    >
                      <span className="font-mono [unicode-bidi:isolate]">
                        {toSystemDigits(String(a.invoiceNumber ?? "—"))}
                      </span>
                      <span className="font-mono text-muted-foreground tabular-nums [unicode-bidi:isolate]">
                        {money(a.amount)}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              {!ctx.canEdit && (
                <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-2.5 text-[11px] font-semibold text-destructive">
                  تعديل السندات مسموح فقط للمالك أو المدير أو المحاسب
                </div>
              )}

              {ctx.canEdit && ctx.financialBlockers.length > 0 && (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px]">
                  <div className="mb-1 flex items-center gap-1.5 font-bold text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="size-3.5" aria-hidden />
                    التعديل المالي غير متاح — يمكن تعديل البيان فقط
                  </div>
                  <ul className="list-disc space-y-0.5 ps-5 text-amber-800 dark:text-amber-300">
                    {ctx.financialBlockers.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          }
          amount={amount}
          onAmountChange={setAmount}
          quickFill={
            !sameNum(amountValue, original.amount)
              ? { label: "المبلغ الأصلي", amount: original.amount }
              : null
          }
          amountHint={
            isCustomer && !financialLocked && !sameNum(amountValue, original.amount) ? (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {linkedInvoice
                  ? `السند مرتبط بالفاتورة ${toSystemDigits(String(linkedInvoice.invoiceNumber ?? ""))}؛ يُسدَّد متبقيها أولاً ثم الفواتير الأقدم، وأي فائض يصبح رصيداً دائناً للعميل.`
                  : "يُعاد توزيع المبلغ على فواتير العميل المفتوحة من الأقدم، وأي فائض يصبح رصيداً دائناً."}
              </p>
            ) : !isCustomer && !financialLocked && !sameNum(amountValue, original.amount) ? (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                يُعاد توزيع المبلغ على فواتير المشتريات المفتوحة للمورد من الأقدم.
              </p>
            ) : null
          }
          balancePreview={balancePreview}
          payment={payment}
          date={paymentDate}
          onDateChange={setPaymentDate}
          notes={notes}
          onNotesChange={setNotes}
          extraFields={
            <div className="space-y-3">
              {/* تفاصيل الشيك (سند القبض فقط) */}
              {isCustomer && isCheque && (
                <section className="space-y-2 rounded-2xl border border-border/70 bg-card p-2.5">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <Landmark className="size-3.5 text-primary" aria-hidden />
                    بيانات الشيك
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      data-form-nav
                      value={chequeNumber}
                      onChange={(e) => setChequeNumber(e.target.value)}
                      disabled={financialLocked || saving}
                      placeholder="رقم الشيك *"
                      aria-label="رقم الشيك"
                      dir="ltr"
                      className={cn(fieldClass, "font-mono placeholder:font-sans")}
                    />
                    <input
                      data-form-nav
                      value={chequeBank}
                      onChange={(e) => setChequeBank(e.target.value)}
                      disabled={financialLocked || saving}
                      placeholder="البنك المسحوب عليه"
                      aria-label="البنك"
                      className={fieldClass}
                    />
                    <input
                      data-form-nav
                      value={chequeDrawer}
                      onChange={(e) => setChequeDrawer(e.target.value)}
                      disabled={financialLocked || saving}
                      placeholder="اسم الساحب (اختياري)"
                      aria-label="اسم الساحب"
                      className={fieldClass}
                    />
                    <div className="min-w-0 space-y-1">
                      <span className="flex items-center gap-1 text-[10px] font-semibold text-muted-foreground">
                        <CalendarClock className="size-3" aria-hidden />
                        تاريخ الاستحقاق
                      </span>
                      <PosDatePicker
                        value={chequeDueDate || paymentDate}
                        onChange={setChequeDueDate}
                        lang="ar"
                        label="تاريخ استحقاق الشيك"
                        compactMobile={false}
                        navField
                        disabled={financialLocked || saving}
                        className="w-full"
                      />
                    </div>
                  </div>
                </section>
              )}

              {/* المرجع للطرق التي لا يعرض المنتقي مرجعها (سند القبض فقط) */}
              {isCustomer && !payment.needsReference && (
                <div className="min-w-0 space-y-1.5">
                  <label className="flex items-center gap-1 text-xs font-bold text-foreground">
                    <Hash className="size-3.5 text-primary" aria-hidden />
                    رقم المرجع / الحوالة (اختياري)
                  </label>
                  <input
                    data-form-nav
                    value={settlement.reference ?? ""}
                    onChange={(e) =>
                      setSettlement((cur) => ({ ...cur, reference: e.target.value }))
                    }
                    disabled={saving}
                    dir="ltr"
                    placeholder="—"
                    className={cn(fieldClass, "font-mono")}
                  />
                </div>
              )}

              {/* سبب التعديل */}
              <div className="min-w-0 space-y-1.5">
                <label className="flex items-center justify-between text-xs font-bold text-foreground">
                  <span>سبب التعديل</span>
                  <span className="text-[10px] font-bold text-destructive">مطلوب</span>
                </label>
                <input
                  type="text"
                  data-form-nav
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  disabled={saving || !ctx.canEdit}
                  maxLength={500}
                  placeholder="مثال: خطأ في المبلغ المدخل / تغيير الصندوق المستلم..."
                  aria-required
                  className={cn(
                    fieldClass,
                    editReason.length > 0 && !reasonValid && "border-destructive",
                  )}
                />
              </div>

              {/* أثر التعديل */}
              {hasChanges && (
                <div
                  className={cn(
                    "flex items-start gap-2 rounded-2xl border p-2.5 text-[11px] leading-relaxed",
                    financialChanged
                      ? "border-primary/30 bg-primary/5"
                      : "border-emerald-500/30 bg-emerald-500/5",
                  )}
                >
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <div>
                    {financialChanged ? (
                      <>
                        <b>تعديل مالي</b> — سيُعكس القيد الأصلي (
                        <span className="font-mono [unicode-bidi:isolate]">
                          {money(original.amount)}
                        </span>
                        ) ويُرحَّل قيد جديد بمبلغ{" "}
                        <span className="font-mono [unicode-bidi:isolate]">
                          {money(amountValue)}
                        </span>
                        ، ويُعاد توزيع السداد على الفواتير وتحديث رصيد {partyWord}.
                        {financialLocked && (
                          <span className="mt-1 block font-bold text-destructive">
                            هذا السند لا يقبل التعديل المالي؛ أعد الحقول المالية لقيمها الأصلية.
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <b>تعديل وصفي</b> — لن يتأثر القيد المحاسبي ولا الأرصدة ولا الفواتير.
                      </>
                    )}
                  </div>
                </div>
              )}

              {blockReason && hasChanges && ctx.canEdit && (
                <p className="text-[11px] font-semibold text-muted-foreground">{blockReason}</p>
              )}

              {/* سجل المراجعات */}
              <div className="rounded-2xl border border-border/60">
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center justify-between px-3 py-2 text-xs font-bold"
                  onClick={() => setShowHistory((v) => !v)}
                  aria-expanded={showHistory}
                >
                  <span className="flex items-center gap-2">
                    <History className="size-4" aria-hidden />
                    سجل التعديلات ({toSystemDigits(String(revisions.length))})
                  </span>
                  <span className="text-muted-foreground">{showHistory ? "−" : "+"}</span>
                </button>
                {showHistory && (
                  <div className="space-y-2 border-t border-border/60 p-2.5">
                    {revisionsQuery.isLoading && (
                      <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />
                    )}
                    {!revisionsQuery.isLoading && revisions.length === 0 && (
                      <p className="text-[11px] text-muted-foreground">
                        لم يُعدَّل هذا السند من قبل
                      </p>
                    )}
                    {revisions.map((r) => (
                      <div key={r.id} className="rounded-xl bg-muted/50 p-2 text-[11px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold">
                            النسخة {formatRevisionVersion(r.revision_number)} —{" "}
                            {r.edit_kind === "financial" ? "مالي (عكس وإعادة ترحيل)" : "وصفي"}
                          </span>
                          <span className="text-muted-foreground">
                            {toSystemDigits(new Date(r.edited_at).toLocaleString("ar"))}
                            {r.edited_by_name ? ` — ${r.edited_by_name}` : ""}
                          </span>
                        </div>
                        <p className="mt-1">{r.edit_reason}</p>
                        {!sameNum(r.before_snapshot?.amount, r.after_snapshot?.amount) && (
                          <p className="mt-1 text-muted-foreground">
                            المبلغ:{" "}
                            <span className="font-mono [unicode-bidi:isolate]">
                              {money(Number(r.before_snapshot?.amount ?? 0))}
                            </span>{" "}
                            ←{" "}
                            <span className="font-mono [unicode-bidi:isolate]">
                              {money(Number(r.after_snapshot?.amount ?? 0))}
                            </span>
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          }
          submitLabel={financialChanged ? "حفظ التعديل وإعادة الترحيل" : "حفظ التعديل"}
          submittingLabel={financialChanged ? "جارٍ العكس وإعادة الترحيل..." : "جارٍ الحفظ..."}
          submitIcon={<PencilLine className="size-4 shrink-0" aria-hidden />}
          isSubmitting={saving}
          disabled={!canSubmit}
        />
      )}
    </VortexDrawerDialog>
  );
}
