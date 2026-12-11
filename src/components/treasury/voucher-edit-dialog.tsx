"use client";

/**
 * حوار تعديل سند قبض (عميل) أو سند صرف (مورد) بعد اعتماده.
 *
 * يتبع نفس منهج تعديل الفواتير: لا يُحذف القيد الأصلي، بل يُعكس بقيد عكسي ثم
 * يُعاد الترحيل بقيد جديد مع إعادة توزيع المبلغ على الفواتير. رقم السند لا يتغير،
 * وكل تعديل يُحفظ كمراجعة مع سببه ولقطة قبل/بعد.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, History, Loader2, PencilLine, ShieldCheck } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AmountInput } from "@/components/ui/amount-input";
import { DynamicPaymentSelector } from "@/components/ui/payment-method";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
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

function sameNum(a: number | null | undefined, b: number | null | undefined) {
  return Math.abs(Number(a ?? 0) - Number(b ?? 0)) < 0.005;
}

export function VoucherEditDialog({
  open,
  onOpenChange,
  documentType,
  documentId,
  onSaved,
}: VoucherEditDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { currencySymbol } = useCompanyCurrency();
  const queryClient = useQueryClient();
  const isCustomer = documentType === "customer_payment";

  const contextQuery = useQuery({
    queryKey: ["voucher-edit-context", documentType, documentId],
    queryFn: () => fetchVoucherEditContext(documentType, documentId!),
    enabled: open && !!documentId,
    staleTime: 0,
  });
  const revisionsQuery = useQuery({
    queryKey: ["voucher-revisions", documentType, documentId],
    queryFn: () => fetchVoucherRevisions(documentType, documentId!),
    enabled: open && !!documentId,
  });

  const ctx = contextQuery.data;
  const snap = (ctx?.snapshot ?? {}) as Record<string, any>;

  const [amount, setAmount] = React.useState<number | null>(null);
  const [paymentDate, setPaymentDate] = React.useState("");
  const [method, setMethod] = React.useState("cash");
  const [settlement, setSettlement] = React.useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [reference, setReference] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [editReason, setEditReason] = React.useState("");
  const [chequeNumber, setChequeNumber] = React.useState("");
  const [chequeBank, setChequeBank] = React.useState("");
  const [chequeDueDate, setChequeDueDate] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);

  // تعبئة النموذج من اللقطة الحالية للسند
  React.useEffect(() => {
    if (!ctx) return;
    const s = ctx.snapshot as Record<string, any>;
    const m = String((isCustomer ? s.paymentMethodId || s.method : s.paymentMethod) || "cash");
    setAmount(Number(s.amount ?? 0));
    setPaymentDate(String(s.paymentDate ?? "").slice(0, 10));
    setMethod(m);
    setSettlement({
      method: m,
      paymentMethodId: m,
      cashboxId: s.cashboxId ?? null,
      bankAccountId: s.bankAccountId ?? null,
      reference: s.paymentReference ?? null,
    });
    setReference(String(s.paymentReference ?? ""));
    setNotes(String((isCustomer ? s.note : s.notes) ?? ""));
    setChequeNumber(String(s.cheque?.chequeNumber ?? ""));
    setChequeBank(String(s.cheque?.bankName ?? ""));
    setChequeDueDate(String(s.cheque?.dueDate ?? "").slice(0, 10));
    setEditReason("");
  }, [ctx, isCustomer]);

  const financialLocked = !ctx?.canEditFinancial;
  const isCheque = method === "cheque" || settlement.paymentMethodId === "cheque";
  const originalMethod = String(
    (isCustomer ? snap.paymentMethodId || snap.method : snap.paymentMethod) || "cash",
  );

  const financialChanged =
    !!ctx &&
    (!sameNum(amount, snap.amount) ||
      paymentDate !== String(snap.paymentDate ?? "").slice(0, 10) ||
      (settlement.paymentMethodId || method) !== originalMethod ||
      (settlement.cashboxId ?? null) !== (snap.cashboxId ?? null) ||
      (settlement.bankAccountId ?? null) !== (snap.bankAccountId ?? null) ||
      (isCustomer &&
        isCheque &&
        (chequeNumber.trim() !== String(snap.cheque?.chequeNumber ?? "") ||
          chequeBank.trim() !== String(snap.cheque?.bankName ?? "") ||
          chequeDueDate !== String(snap.cheque?.dueDate ?? "").slice(0, 10))));
  const descriptiveChanged =
    !!ctx &&
    (notes.trim() !== String((isCustomer ? snap.note : snap.notes) ?? "").trim() ||
      (isCustomer && reference.trim() !== String(snap.paymentReference ?? "").trim()));
  const reasonValid = editReason.trim().length >= 3;
  const canSubmit =
    !!ctx?.canEdit &&
    (financialChanged || descriptiveChanged) &&
    reasonValid &&
    !(financialChanged && financialLocked) &&
    !!amount &&
    amount > 0 &&
    !saving;

  const handleSubmit = async () => {
    if (!ctx || !documentId) return;
    if (isCustomer && isCheque && financialChanged && !chequeNumber.trim()) {
      toast.error(isAr ? "رقم الشيك مطلوب" : "Cheque number is required");
      return;
    }
    setSaving(true);
    try {
      const methodId = settlement.paymentMethodId || method;
      const res = isCustomer
        ? await executeEditCustomerPayment({
            paymentId: documentId,
            expectedRevision: ctx.revision,
            editReason: editReason.trim(),
            ...(financialChanged
              ? {
                  amount: Number(amount),
                  paymentDate,
                  method: methodId,
                  paymentMethodId: methodId,
                  cashboxId: settlement.cashboxId ?? null,
                  bankAccountId: settlement.bankAccountId ?? null,
                  chequeNumber: isCheque ? chequeNumber.trim() || null : null,
                  chequeBank: isCheque ? chequeBank.trim() || null : null,
                  chequeDueDate: isCheque ? chequeDueDate || null : null,
                }
              : {}),
            paymentReference: reference.trim() || null,
            note: notes.trim() || null,
          })
        : await executeEditSupplierPayment({
            paymentId: documentId,
            expectedRevision: ctx.revision,
            editReason: editReason.trim(),
            ...(financialChanged
              ? {
                  amount: Number(amount),
                  paymentDate,
                  paymentMethod: settlement.method || method,
                  cashboxId: settlement.cashboxId ?? null,
                  bankAccountId: settlement.bankAccountId ?? null,
                }
              : {}),
            notes: notes.trim() || null,
          });

      toast.success(
        res.editKind === "financial"
          ? isAr
            ? `تم تعديل السند ${ctx.documentNumber}: عُكس القيد الأصلي وأُعيد الترحيل (مراجعة ${res.revision})`
            : `Voucher ${ctx.documentNumber} updated and re-posted (revision ${res.revision})`
          : isAr
            ? `تم حفظ تعديل بيانات السند ${ctx.documentNumber} (مراجعة ${res.revision})`
            : `Voucher ${ctx.documentNumber} details updated (revision ${res.revision})`,
      );
      queryClient.invalidateQueries({ queryKey: ["voucher-edit-context"] });
      queryClient.invalidateQueries({ queryKey: ["voucher-revisions"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["treasury-registers"] });
      queryClient.invalidateQueries({ queryKey: ["cash-statement"] });
      onSaved?.();
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || (isAr ? "تعذر تعديل السند" : "Failed to edit voucher"));
    } finally {
      setSaving(false);
    }
  };

  const title = isCustomer
    ? isAr
      ? "تعديل سند قبض"
      : "Edit Receipt Voucher"
    : isAr
      ? "تعديل سند صرف"
      : "Edit Payment Voucher";

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent
        className="sm:max-w-2xl max-h-[90vh] overflow-y-auto"
        dir={isAr ? "rtl" : "ltr"}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PencilLine className="size-5 text-primary" />
            {title}
            {ctx && (
              <span className="font-mono text-sm text-muted-foreground">
                {toSystemDigits(ctx.documentNumber)}
              </span>
            )}
          </DialogTitle>
          <DialogDescription>
            {isAr
              ? "التعديل المالي يعكس القيد الأصلي بقيد عكسي ثم يعيد الترحيل بقيد جديد ويعيد توزيع المبلغ على الفواتير. رقم السند لا يتغير."
              : "Financial edits reverse the original entry, re-post a new one and re-allocate invoices. The voucher number stays the same."}
          </DialogDescription>
        </DialogHeader>

        {contextQuery.isLoading && (
          <div className="flex items-center justify-center py-10 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        )}

        {contextQuery.isError && (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            {(contextQuery.error as Error)?.message ||
              (isAr ? "تعذر تحميل بيانات السند" : "Failed to load voucher")}
          </div>
        )}

        {ctx && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full bg-muted px-2.5 py-1 font-semibold">
                {isAr ? "المراجعة الحالية" : "Revision"}: {toSystemDigits(String(ctx.revision))}
              </span>
              <span className="rounded-full bg-muted px-2.5 py-1">
                {isCustomer ? (isAr ? "العميل" : "Customer") : isAr ? "المورد" : "Supplier"}:{" "}
                <b>{String((isCustomer ? snap.customerName : snap.supplierName) ?? "—")}</b>
              </span>
              {Array.isArray(snap.allocations) && snap.allocations.length > 0 && (
                <span className="rounded-full bg-muted px-2.5 py-1">
                  {isAr ? "يسدد" : "Settles"}:{" "}
                  {snap.allocations
                    .map((a: any) => `#${a.invoiceNumber ?? "—"} (${formatSystemNumber(a.amount)})`)
                    .join("، ")}
                </span>
              )}
            </div>

            {!ctx.canEdit && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                {isAr
                  ? "تعديل السندات مسموح فقط للمالك أو المدير أو المحاسب"
                  : "Only owners, managers or accountants can edit vouchers"}
              </div>
            )}

            {ctx.canEdit && ctx.financialBlockers.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                <div className="mb-1 flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-400">
                  <AlertTriangle className="size-4" />
                  {isAr
                    ? "التعديل المالي غير متاح — يمكن تعديل البيان فقط"
                    : "Financial edit unavailable — only details can be edited"}
                </div>
                <ul className="list-disc ps-5 text-xs text-amber-800 dark:text-amber-300 space-y-0.5">
                  {ctx.financialBlockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">{isAr ? "المبلغ" : "Amount"}</Label>
                <AmountInput
                  value={amount}
                  onValueChange={setAmount}
                  disabled={financialLocked || saving}
                  currencySymbol={currencySymbol}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">{isAr ? "تاريخ السند" : "Date"}</Label>
                <Input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  disabled={financialLocked || saving}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">
                  {isAr ? "طريقة ووعاء الدفع" : "Payment method & vessel"}
                </Label>
                <DynamicPaymentSelector
                  context={isCustomer ? "customer_collection" : "purchases"}
                  includeCredit={false}
                  value={method}
                  onChange={(next) => {
                    setMethod(next);
                    setSettlement((prev) => ({ ...prev, method: next, paymentMethodId: next }));
                  }}
                  settlement={settlement}
                  onSettlementChange={(next) => {
                    setSettlement(next);
                    if (isCustomer && next.reference !== undefined) {
                      setReference(next.reference ?? "");
                    }
                  }}
                  disabled={financialLocked || saving}
                />
              </div>

              {isCustomer && isCheque && (
                <>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">
                      {isAr ? "رقم الشيك" : "Cheque number"}
                    </Label>
                    <Input
                      value={chequeNumber}
                      onChange={(e) => setChequeNumber(e.target.value)}
                      disabled={financialLocked || saving}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">{isAr ? "البنك" : "Bank"}</Label>
                    <Input
                      value={chequeBank}
                      onChange={(e) => setChequeBank(e.target.value)}
                      disabled={financialLocked || saving}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">
                      {isAr ? "تاريخ الاستحقاق" : "Due date"}
                    </Label>
                    <Input
                      type="date"
                      value={chequeDueDate}
                      onChange={(e) => setChequeDueDate(e.target.value)}
                      disabled={financialLocked || saving}
                    />
                  </div>
                </>
              )}

              {isCustomer && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-xs font-semibold">
                    {isAr ? "رقم المرجع / الحوالة" : "Reference"}
                  </Label>
                  <Input
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    disabled={saving}
                  />
                </div>
              )}

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">
                  {isAr ? "البيان / الملاحظات" : "Notes"}
                </Label>
                <Textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={saving}
                  className="resize-none"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">
                  {isAr ? "سبب التعديل *" : "Edit reason *"}
                </Label>
                <Textarea
                  rows={2}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  disabled={saving || !ctx.canEdit}
                  placeholder={
                    isAr
                      ? "مثال: خطأ في المبلغ المدخل / تغيير الصندوق المستلم..."
                      : "e.g. wrong amount entered..."
                  }
                  className={cn(
                    "resize-none",
                    editReason.length > 0 && !reasonValid && "border-destructive",
                  )}
                />
              </div>
            </div>

            {(financialChanged || descriptiveChanged) && (
              <div
                className={cn(
                  "flex items-start gap-2 rounded-lg border p-3 text-xs",
                  financialChanged
                    ? "border-primary/30 bg-primary/5"
                    : "border-emerald-500/30 bg-emerald-500/5",
                )}
              >
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
                <div>
                  {financialChanged ? (
                    <>
                      <b>{isAr ? "تعديل مالي" : "Financial edit"}</b>
                      {isAr
                        ? ` — سيُعكس القيد الأصلي (${formatSystemNumber(Number(snap.amount ?? 0), { currency: currencySymbol })}) ويُرحَّل قيد جديد بمبلغ ${formatSystemNumber(Number(amount ?? 0), { currency: currencySymbol })}، ويُعاد توزيع السداد على الفواتير وتحديث رصيد ${isCustomer ? "العميل" : "المورد"}.`
                        : " — the original entry will be reversed and a new one posted; invoice allocations and balances are recalculated."}
                    </>
                  ) : (
                    <>
                      <b>{isAr ? "تعديل وصفي" : "Details only"}</b>
                      {isAr
                        ? " — لن يتأثر القيد المحاسبي ولا الأرصدة."
                        : " — no effect on the journal entry or balances."}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* سجل المراجعات */}
            <div className="rounded-lg border border-border/60">
              <button
                type="button"
                className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold"
                onClick={() => setShowHistory((v) => !v)}
              >
                <span className="flex items-center gap-2">
                  <History className="size-4" />
                  {isAr ? "سجل التعديلات" : "Edit history"} (
                  {toSystemDigits(String(revisionsQuery.data?.length ?? 0))})
                </span>
                <span className="text-muted-foreground">{showHistory ? "−" : "+"}</span>
              </button>
              {showHistory && (
                <div className="space-y-2 border-t border-border/60 p-3">
                  {(revisionsQuery.data ?? []).length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      {isAr ? "لم يُعدَّل هذا السند من قبل" : "No edits yet"}
                    </p>
                  )}
                  {(revisionsQuery.data ?? []).map((r) => (
                    <div key={r.id} className="rounded-md bg-muted/50 p-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          {isAr ? "مراجعة" : "Revision"} {toSystemDigits(String(r.revision_number))}{" "}
                          —{" "}
                          {r.edit_kind === "financial"
                            ? isAr
                              ? "مالي (عكس وإعادة ترحيل)"
                              : "Financial"
                            : isAr
                              ? "وصفي"
                              : "Details"}
                        </span>
                        <span className="text-muted-foreground">
                          {toSystemDigits(new Date(r.edited_at).toLocaleString(isAr ? "ar" : "en"))}
                          {r.edited_by_name ? ` — ${r.edited_by_name}` : ""}
                        </span>
                      </div>
                      <p className="mt-1">{r.edit_reason}</p>
                      {!sameNum(r.before_snapshot?.amount, r.after_snapshot?.amount) && (
                        <p className="mt-1 text-muted-foreground">
                          {isAr ? "المبلغ" : "Amount"}:{" "}
                          {formatSystemNumber(Number(r.before_snapshot?.amount ?? 0))} ←{" "}
                          {formatSystemNumber(Number(r.after_snapshot?.amount ?? 0))}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {isAr ? "إلغاء" : "Cancel"}
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit} className="gap-2">
            {saving && <Loader2 className="size-4 animate-spin" />}
            {financialChanged
              ? isAr
                ? "حفظ التعديل وإعادة الترحيل"
                : "Save & re-post"
              : isAr
                ? "حفظ التعديل"
                : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
