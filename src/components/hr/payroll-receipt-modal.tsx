/**
 * PayrollReceiptModal — إيصال موحّد بعد عمليات الرواتب الأربع:
 *   سحب من الراتب · صرف راتب · مكافأة · خصم.
 *
 * يستخدم `OperationSuccessModal` نفسها المستخدمة بعد البيع وسندات القبض والصرف:
 * نفس البطاقة والمبلغ والتاريخ، ونفس أزرار واتساب و SMS والنسخ والطباعة،
 * مع رسالة واتساب مخصّصة للموظف (حدث payroll_payment / employee_payment).
 */
import { useMemo, useState } from "react";
import { OperationSuccessModal } from "@/components/communication/operation-success-modal";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import type { PayrollCommunicationContext } from "@/lib/communication";
import type { UnifiedDocumentData } from "@/lib/templates";

export type PayrollReceiptKind = "advance" | "salary_payment" | "bonus" | "deduction";

export interface PayrollReceipt {
  /** معرّف فريد للعملية (يمنع تكرار صوت النجاح). */
  operationId: string;
  kind: PayrollReceiptKind;
  voucherNumber: string | null;
  entryNumber?: string | null;
  date: string;
  amount: number;
  employeeName: string;
  employeePhone?: string | null;
  positionName?: string | null;
  periodLabel?: string | null;
  method?: string | null;
  methodId?: string | null;
  sourceName?: string | null;
  reason?: string | null;
  remainingSalary?: number | null;
  carriedAmount?: number | null;
  carriedPeriodLabel?: string | null;
}

const COPY: Record<
  PayrollReceiptKind,
  { title: string; titleEn: string; doc: string; docEn: string; party: string }
> = {
  advance: {
    title: "تم صرف السحب من الراتب",
    titleEn: "Salary advance paid",
    doc: "سند سحب من الراتب",
    docEn: "Salary Advance Voucher",
    party: "صرفنا إلى الموظف:",
  },
  salary_payment: {
    title: "تم صرف الراتب بنجاح",
    titleEn: "Salary paid",
    doc: "سند صرف راتب",
    docEn: "Salary Payment Voucher",
    party: "صرفنا إلى الموظف:",
  },
  bonus: {
    title: "تم تسجيل المكافأة",
    titleEn: "Bonus recorded",
    doc: "سند مكافأة موظف",
    docEn: "Employee Bonus Voucher",
    party: "الموظف المستفيد:",
  },
  deduction: {
    title: "تم تسجيل الخصم",
    titleEn: "Deduction recorded",
    doc: "سند خصم من الراتب",
    docEn: "Salary Deduction Voucher",
    party: "الموظف:",
  },
};

export function PayrollReceiptModal({
  receipt,
  onClose,
}: {
  receipt: PayrollReceipt | null;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { currencySymbol, companyProfile } = useCompanyCurrency();
  const [printOpen, setPrintOpen] = useState(false);

  const copy = receipt ? COPY[receipt.kind] : null;
  const isCash = receipt?.kind === "advance" || receipt?.kind === "salary_payment";

  const payroll = useMemo<PayrollCommunicationContext | null>(() => {
    if (!receipt) return null;
    return {
      kind: receipt.kind,
      voucherNumber: receipt.voucherNumber,
      date: receipt.date,
      amount: receipt.amount,
      periodLabel: receipt.periodLabel,
      employeeName: receipt.employeeName,
      positionName: receipt.positionName,
      method: isCash ? receipt.method : null,
      methodId: isCash ? receipt.methodId : null,
      sourceName: isCash ? receipt.sourceName : null,
      reason: receipt.reason,
      remainingSalary: receipt.remainingSalary,
      carriedAmount: receipt.carriedAmount,
      carriedPeriodLabel: receipt.carriedPeriodLabel,
    };
  }, [receipt, isCash]);

  const details = useMemo(() => {
    if (!receipt) return [];
    const rows: Array<{ label: string; value: string; valueClassName?: string }> = [];
    if (receipt.periodLabel) {
      rows.push({ label: isAr ? "الشهر:" : "Month:", value: receipt.periodLabel });
    }
    if (isCash && receipt.sourceName) {
      rows.push({ label: isAr ? "صُرف من:" : "Paid from:", value: receipt.sourceName });
    }
    if (receipt.kind === "bonus" || receipt.kind === "deduction") {
      rows.push({
        label: isAr ? "الأثر على الراتب:" : "Payroll effect:",
        value:
          receipt.kind === "bonus"
            ? isAr
              ? "تُضاف عند صرف راتب الشهر"
              : "Added on this month's payroll"
            : isAr
              ? "يُخصم عند صرف راتب الشهر"
              : "Deducted on this month's payroll",
        valueClassName:
          receipt.kind === "bonus"
            ? "text-emerald-600 dark:text-emerald-400"
            : "text-rose-600 dark:text-rose-400",
      });
    }
    if (receipt.carriedAmount && receipt.carriedAmount > 0.005) {
      rows.push({
        label: isAr ? "سلفة مرحّلة:" : "Carried advance:",
        value: `${money(receipt.carriedAmount)} — ${receipt.carriedPeriodLabel ?? ""}`,
        valueClassName: "text-amber-600 dark:text-amber-400",
      });
    }
    if (receipt.entryNumber) {
      rows.push({ label: isAr ? "رقم القيد:" : "Journal entry:", value: receipt.entryNumber });
    }
    return rows;
  }, [receipt, isAr, isCash]);

  const document = useMemo<UnifiedDocumentData | null>(() => {
    if (!receipt || !copy) return null;
    const memo =
      receipt.reason || (receipt.periodLabel ? `${copy.doc} — ${receipt.periodLabel}` : copy.doc);
    const methodText = isCash
      ? receipt.sourceName
        ? `${paymentMethodLabel(receipt.method ?? "cash", isAr ? "ar" : "en")} (${receipt.sourceName})`
        : paymentMethodLabel(receipt.method ?? "cash", isAr ? "ar" : "en")
      : isAr
        ? "على مسير الرواتب"
        : "Via payroll";
    return {
      docType: "payment_receipt",
      title: isAr ? copy.doc : copy.docEn,
      number: receipt.voucherNumber || receipt.entryNumber || receipt.operationId.slice(0, 8),
      date: receipt.date ? new Date(receipt.date).toISOString() : new Date().toISOString(),
      partyLabel: isAr ? copy.party : "Employee:",
      partyName: receipt.employeeName,
      partyPhone: receipt.employeePhone || undefined,
      warehouse: receipt.sourceName || (isAr ? "الموارد البشرية" : "Human Resources"),
      payment: methodText,
      status: isAr ? "معتمد" : "Approved",
      subtotal: receipt.amount,
      tax: 0,
      discount: 0,
      total: receipt.amount,
      paid: isCash ? receipt.amount : 0,
      balance: 0,
      currency: currencySymbol,
      notes: memo,
      lines: [
        {
          product: memo,
          qty: 1,
          unit: isAr ? "سند" : "Voucher",
          price: receipt.amount,
          total: receipt.amount,
          code: receipt.voucherNumber || undefined,
        },
      ],
      company: {
        name: companyProfile?.name || "Vortex ERP",
        address: companyProfile?.address || undefined,
        phone: companyProfile?.phone || undefined,
      },
    };
  }, [receipt, copy, isAr, isCash, currencySymbol, companyProfile]);

  if (!receipt || !copy) return null;

  const remainingSalary = receipt.remainingSalary;

  return (
    <>
      <OperationSuccessModal
        open
        onClose={() => {
          setPrintOpen(false);
          onClose();
        }}
        operationId={receipt.operationId}
        title={isAr ? copy.title : copy.titleEn}
        subtitle={isAr ? copy.doc : copy.docEn}
        amount={receipt.amount}
        currency={currencySymbol}
        referenceNumber={receipt.voucherNumber ?? undefined}
        amountDirection={
          receipt.kind === "bonus" ? "in" : receipt.kind === "deduction" ? "out" : "out"
        }
        partyLabel={isAr ? "الموظف:" : "Employee:"}
        customer={{
          id: "",
          name: receipt.employeeName,
          phone: receipt.employeePhone ?? null,
          balance: 0,
        }}
        payment={{
          id: receipt.operationId,
          receiptNumber: receipt.voucherNumber ?? "",
          date: receipt.date,
          amount: receipt.amount,
          method: isCash ? (receipt.method ?? "cash") : "",
          methodId: isCash ? (receipt.methodId ?? undefined) : undefined,
          notes: receipt.reason ?? undefined,
        }}
        payroll={payroll}
        eventType={receipt.kind === "salary_payment" ? "payroll_payment" : "employee_payment"}
        details={details}
        remaining={
          remainingSalary == null
            ? null
            : {
                label: isAr ? "المتبقي من راتب الشهر:" : "Remaining salary:",
                value: Math.max(0, remainingSalary),
                className:
                  remainingSalary > 0.005
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-muted-foreground",
                badge:
                  remainingSalary > 0.005
                    ? isAr
                      ? "مستحق له"
                      : "Due to employee"
                    : isAr
                      ? "مسدد"
                      : "Settled",
              }
        }
        missingPhoneText={
          isAr
            ? "لا يوجد رقم هاتف مسجّل لهذا الموظف — أضفه من ملفه لإرسال الإشعار."
            : "This employee has no phone number — add one to send the notice."
        }
        onPrint={() => setPrintOpen(true)}
      />
      {document && (
        <LuxuryPrintPreviewModal
          open={printOpen}
          onClose={() => setPrintOpen(false)}
          document={document}
          documentType="payment_receipt"
          title={document.title}
          rtl={isAr}
        />
      )}
    </>
  );
}
