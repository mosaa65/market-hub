import { useEffect, useMemo, useState } from "react";
import { Banknote, CheckCircle2, CreditCard, Printer, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { usePaymentMethodsForContext } from "@/hooks/use-payment-methods";
import { useHrPaymentsSummary, useHrPayRun } from "@/hooks/use-hr-phase7";
import { useVoucherSettlement } from "@/components/vouchers/party-voucher-form";
import { PaymentMethodSelect } from "@/components/ui/payment-method/payment-method-select";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { paymentMethodLabel, requiresPaymentReference } from "@/lib/payments/payment-methods";
import { tafqit } from "@/lib/treasury/vouchers";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import type { UnifiedDocumentData } from "@/lib/templates";
import { toast } from "@/components/ui/sonner";

type AllowedPayMethod = "cash" | "bank_transfer" | "wallet" | "cheque" | "card" | "other";

function normalizePayMethod(raw?: string | null): AllowedPayMethod {
  const m = (raw || "").toLowerCase();
  if (m === "cash") return "cash";
  if (m === "bank_transfer" || m === "bank" || m === "transfer") return "bank_transfer";
  if (m === "wallet" || m === "mobile_money") return "wallet";
  if (m === "cheque" || m === "check") return "cheque";
  if (m === "card") return "card";
  return "other";
}

interface PaidVoucherReceipt {
  voucherNumber: string;
  amount: number;
  date: string;
  methodLabel: string;
  vesselName: string;
  reference: string | null;
  notes: string | null;
  remaining: number;
  employeeName?: string | null;
  employeePhone?: string | null;
}

/**
 * PayRunModal — نموذج صرف الرواتب الموحّد (P-02):
 * - مطابق لنموذج سندات القبض والصرف الموحّد (`PaymentMethodSelect` + `PosDatePicker` + `AmountInput` + `tafqit`).
 * - يطبّق قواعد المرجع والأوعية المالية في النظام.
 * - بعد الاعتماد: يعرض سند الصرف الموحد عبر `LuxuryPrintPreviewModal` (الطباعة/PDF/QR) ورسائل الواتساب الموحدة.
 */
export function PayRunModal({
  open,
  runId,
  onClose,
  employeeName,
  employeePhone,
}: {
  open: boolean;
  runId: string;
  onClose: () => void;
  /** اسم ورقم الموظف المستفيد — يُستخدم في رسالة صرف الراتب. */
  employeeName?: string | null;
  employeePhone?: string | null;
}) {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const { currencySymbol, companyProfile } = useCompanyCurrency();
  const { data: summary } = useHrPaymentsSummary(open ? runId : undefined);
  const { mutateAsync, isPending } = useHrPayRun();

  const { methods, isLoading: methodsLoading } = usePaymentMethodsForContext("purchases", {
    includeCredit: false,
  });
  const { settlement, setSettlement, reset } = useVoucherSettlement("supplier_payment");

  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(todayKey);
  const [notes, setNotes] = useState("");
  const [receipt, setReceipt] = useState<PaidVoucherReceipt | null>(null);
  const [printOpen, setPrintOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAmount(null);
    setDate(todayKey());
    setNotes("");
    setReceipt(null);
    setPrintOpen(false);
    reset();
  }, [open, reset]);

  const outstanding = summary?.outstanding ?? 0;
  const payAmount = amount ?? outstanding;
  const activeMethod = normalizePayMethod(settlement.method);
  const needsReference = requiresPaymentReference(settlement.method);
  const referenceValue = (settlement.reference || settlement.paymentReference || "").trim();

  const voucherDocument = useMemo<UnifiedDocumentData | null>(() => {
    if (!receipt) return null;
    const memo =
      receipt.notes ||
      (isRtl ? `صرف مستحقات مسير الرواتب (${runId.slice(0, 8)})` : `Payroll disbursement`);
    return {
      docType: "payment_receipt",
      title: isRtl ? "سند صرف رواتب موظفين" : "Payroll Payment Voucher",
      number: receipt.voucherNumber,
      date: receipt.date ? new Date(receipt.date).toISOString() : new Date().toISOString(),
      partyLabel: isRtl ? "صرفنا إلى:" : "Paid To:",
      partyName: isRtl ? "مستحقات رواتب الموظفين" : "Employees Payroll",
      warehouse: receipt.vesselName || (isRtl ? "الخزينة الرئيسية" : "Main Treasury"),
      payment: receipt.vesselName
        ? `${receipt.methodLabel} (${receipt.vesselName})`
        : receipt.methodLabel,
      status:
        receipt.remaining <= 0.01
          ? isRtl
            ? "مسدّد بالكامل"
            : "Fully Paid"
          : isRtl
            ? "دفعة جزئية"
            : "Partial",
      subtotal: receipt.amount,
      tax: 0,
      discount: 0,
      total: receipt.amount,
      paid: receipt.amount,
      balance: receipt.remaining,
      currency: currencySymbol,
      notes: memo,
      lines: [
        {
          product: memo,
          qty: 1,
          unit: isRtl ? "مسير" : "Run",
          price: receipt.amount,
          total: receipt.amount,
          code: receipt.voucherNumber,
        },
      ],
      company: {
        name: companyProfile?.name || "Vortex ERP",
        address: companyProfile?.address || undefined,
        phone: companyProfile?.phone || undefined,
      },
    };
  }, [receipt, isRtl, runId, currencySymbol, companyProfile]);

  if (!open) return null;

  async function submit() {
    if (payAmount <= 0 || payAmount > outstanding + 0.005) {
      toast.error(isRtl ? "أدخل مبلغاً صحيحاً لا يتجاوز المتبقي" : "Enter a valid amount");
      return;
    }
    if (needsReference && !referenceValue) {
      toast.error(
        isRtl ? "رقم المرجع / الحوالة مطلوب لطريقة الدفع المختارة" : "Reference is required",
      );
      return;
    }

    try {
      const res = await mutateAsync({
        run_id: runId,
        amount: amount ?? undefined,
        payment_method: activeMethod,
        payment_date: date,
        cashbox_id: settlement.cashboxId ?? null,
        bank_account_id: settlement.bankAccountId ?? null,
        payment_method_id: settlement.paymentMethodId ?? null,
        reference: referenceValue || null,
        notes: notes.trim() || null,
      } as never);

      const vesselName =
        settlement.bankAccountName ||
        settlement.cashboxName ||
        (isRtl ? "الخزينة الرئيسية" : "Main Treasury");

      setReceipt({
        voucherNumber:
          referenceValue || `PAY-${date.replace(/-/g, "")}-${runId.slice(0, 6).toUpperCase()}`,
        amount: payAmount,
        date,
        methodLabel: paymentMethodLabel(activeMethod, isRtl ? "ar" : "en"),
        vesselName,
        reference: referenceValue || null,
        notes: notes.trim() || null,
        remaining: Math.max(0, Number(res?.outstanding ?? outstanding - payAmount)),
        employeeName: employeeName ?? null,
        employeePhone: employeePhone ?? null,
      });
    } catch {
      /* onError في الخطّاف */
    }
  }

  async function handleWhatsAppShare() {
    if (!receipt) return;
    const ctx = await buildUnifiedContext({
      event: "payroll_payment",
      moduleKey: "treasury",
      customer: {
        id: "",
        name: receipt.employeeName ?? "",
        phone: receipt.employeePhone ?? null,
        balance: 0,
      },
      payment: {
        receiptNumber: receipt.voucherNumber,
        date: receipt.date,
        amount: receipt.amount,
        method: receipt.methodLabel,
        remainingBalance: receipt.remaining,
        notes: receipt.notes ?? undefined,
      },
      language: isRtl ? "ar" : "en",
    });
    const rendered = renderMessage(ctx);
    // لا تجاوز للإعدادات: يُفتح الرابط فقط عندما تسمح القناة والحدث.
    if (rendered.canSendWhatsApp && rendered.whatsAppUrl) {
      window.open(rendered.whatsAppUrl, "_blank", "noopener,noreferrer");
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="w-full max-w-3xl rounded-2xl border-2 border-primary/30 bg-card p-5 sm:p-6 shadow-2xl animate-in fade-in zoom-in-95 duration-200 my-auto max-h-[94vh] overflow-y-auto">
          {/* رأس النموذج — مطابق لسندات القبض والصرف */}
          <div className="flex items-center justify-between pb-4 border-b border-border/60">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
                {receipt ? <CheckCircle2 className="size-5" /> : <CreditCard className="size-5" />}
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-bold text-foreground">
                  {receipt
                    ? isRtl
                      ? "تم اعتماد سند صرف الرواتب"
                      : "Payroll Payment Voucher Posted"
                    : t("hr.payroll.pay")}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {receipt
                    ? isRtl
                      ? "يمكنك الآن معاينة وطباعة سند الصرف الموحد أو مشاركته عبر واتساب"
                      : "Print the unified voucher or share via WhatsApp"
                    : t("hr.payroll.pay_hint")}
                </p>
              </div>
            </div>
            <Button variant="ghost" size="icon" onClick={onClose} className="rounded-full">
              <X className="size-5" />
            </Button>
          </div>

          {receipt ? (
            <div className="mt-5 space-y-4">
              <div className="rounded-2xl border border-border/60 bg-muted/30 p-4 sm:p-5 text-sm">
                <SummaryRow
                  label={isRtl ? "رقم السند" : "Voucher #"}
                  value={receipt.voucherNumber}
                />
                <SummaryRow
                  label={isRtl ? "المبلغ المصروف" : "Amount Paid"}
                  value={`${toSystemDigits(money(receipt.amount))} ${currencySymbol}`}
                />
                <SummaryRow
                  label={isRtl ? "طريقة الصرف والوعاء" : "Method & Vessel"}
                  value={`${receipt.methodLabel} — ${receipt.vesselName}`}
                />
                <SummaryRow
                  label={isRtl ? "تاريخ الصرف" : "Payment Date"}
                  value={formatFormalDate(receipt.date)}
                />
                <SummaryRow
                  label={isRtl ? "المتبقي على المسير" : "Remaining"}
                  value={`${toSystemDigits(money(receipt.remaining))} ${currencySymbol}`}
                />
              </div>

              <div className="pt-3 border-t border-border/60 flex items-center justify-between flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onClose}>
                  {t("common.close")}
                </Button>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleWhatsAppShare()}
                    className="gap-1.5 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10"
                  >
                    <WhatsAppIcon className="size-4" />
                    <span>{isRtl ? "إرسال واتساب" : "WhatsApp"}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setPrintOpen(true)}
                    className="gap-1.5 font-semibold"
                  >
                    <Printer className="size-4" />
                    <span>{isRtl ? "طباعة سند الاستلام الموحد" : "Print Unified Voucher"}</span>
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* شريط الرصيد المدفوع والمتبقي */}
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-border/60 bg-surface-2/40 p-3">
                  <p className="text-[11px] text-muted-foreground">{t("hr.payroll.paid")}</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {toSystemDigits(money(summary?.paidTotal ?? 0))} {currencySymbol}
                  </p>
                </div>
                <div className="rounded-xl border border-border/60 bg-surface-2/40 p-3">
                  <p className="text-[11px] text-muted-foreground">{t("hr.payroll.outstanding")}</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-amber-600 dark:text-amber-400">
                    {toSystemDigits(money(outstanding))} {currencySymbol}
                  </p>
                </div>
              </div>

              {/* حقول السند الموحدة: المبلغ + التفقيط ← طريقة الدفع والأوعية ← المرجع ← التاريخ ← الملاحظات */}
              <div className="mt-5 space-y-4">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    {t("hr.payroll.amount")}
                    <span className="text-destructive ms-1">*</span>
                  </Label>
                  <div className="relative">
                    <AmountInput
                      value={amount ?? outstanding}
                      onValueChange={setAmount}
                      max={outstanding}
                      autoFocus
                      className="pe-12 text-base font-bold font-mono"
                    />
                    <span className="absolute end-3 top-2.5 text-xs text-muted-foreground font-semibold">
                      {currencySymbol}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{t("hr.payroll.amount_hint")}</p>
                </div>

                {/* تفقيط المبلغ فورياً */}
                <div className="text-xs bg-muted/40 p-2.5 rounded-xl text-primary font-medium border border-border/40">
                  <span className="font-bold me-1">{isRtl ? "التفقيط:" : "In Words:"}</span>
                  <span>{payAmount > 0 ? tafqit(payAmount) : "—"}</span>
                </div>

                {/* طريقة الدفع ومصدرها من إعدادات الخزينة الموحدة */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    {t("hr.payroll.payment_method")}
                    <span className="text-destructive ms-1">*</span>
                  </Label>
                  <PaymentMethodSelect
                    context="purchases"
                    methods={methods}
                    loading={methodsLoading}
                    value={settlement.paymentMethodId ?? settlement.method}
                    onChange={(selected) =>
                      setSettlement((cur) => ({
                        ...cur,
                        method: selected.legacyValue,
                        paymentMethodId: selected.id,
                        cashboxId: null,
                        cashboxName: null,
                        bankAccountId: null,
                        bankAccountName: null,
                        reference: "",
                        paymentReference: null,
                      }))
                    }
                    settlement={settlement}
                    onSettlementChange={setSettlement}
                    includeCredit={false}
                    hideReference
                    className="w-full min-w-0"
                    triggerClassName="h-10"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">
                      {t("hr.payroll.reference")}
                      {needsReference && <span className="text-destructive ms-1">*</span>}
                    </Label>
                    <Input
                      value={settlement.reference ?? ""}
                      onChange={(e) =>
                        setSettlement((prev) => ({
                          ...prev,
                          reference: e.target.value,
                          paymentReference: e.target.value || null,
                        }))
                      }
                      placeholder={isRtl ? "رقم الحوالة أو الشيك" : "Transfer / Cheque #"}
                      className="font-mono text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">{t("hr.payroll.payment_date")}</Label>
                    <PosDatePicker
                      value={date}
                      onChange={setDate}
                      lang={isRtl ? "ar" : "en"}
                      compactMobile={false}
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">{t("hr.payroll.notes")}</Label>
                  <Textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={isRtl ? "أي ملاحظات أو تفاصيل إضافية..." : "Additional notes..."}
                    className="text-sm resize-none"
                  />
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-border/60 flex items-center justify-between flex-wrap gap-3">
                <Button type="button" variant="outline" size="sm" onClick={onClose}>
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  loading={isPending}
                  disabled={payAmount <= 0 || payAmount > outstanding + 0.005}
                  onClick={() => void submit()}
                  className="gap-2 shadow-sm font-semibold"
                >
                  <Banknote className="size-4" />
                  <span>{t("hr.payroll.pay_confirm")}</span>
                </Button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* نافذة المعاينة والطباعة والواتساب وPDF الموحدة في النظام */}
      {voucherDocument && (
        <LuxuryPrintPreviewModal
          open={printOpen}
          onClose={() => setPrintOpen(false)}
          document={voucherDocument}
          documentType="payment_receipt"
          title={voucherDocument.title}
          rtl={isRtl}
        />
      )}
    </>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/40 py-2 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-semibold text-foreground">{value}</span>
    </div>
  );
}
