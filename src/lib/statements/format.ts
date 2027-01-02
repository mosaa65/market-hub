/**
 * Statement Formatting — عرض فقط، لا حساب
 *
 * يُعيد استخدام money() الموجودة في src/lib/format.ts بدل تكرارها.
 */

import { money, withCurrencySymbol } from "@/lib/format";
import { formatFormalDateTime, formatSystemNumber } from "@/lib/format-preferences";
import type { SettlementStatus } from "./details";
import { paymentMethodLabel as cataloguePaymentMethodLabel } from "@/lib/payments/payment-methods";
import {
  fallbackPaymentMethodLabel,
  normalizePaymentMethodKey,
} from "./entry-presentation";
import { kindLabel } from "./engine";
import { formatStatementDescriptionText } from "./format-description";
import type {
  StatementColumn,
  StatementDirection,
  StatementEntityType,
  StatementTransaction,
} from "./types";

/** تهيئة HTML — تُستخدم في كل قوالب الطباعة */
export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/** تنسيق مبلغ مع رمز العملة */
export function fmtMoney(value: number, symbol?: string): string {
  if (symbol) {
    const amount = formatSystemNumber(Number(value || 0));
    return withCurrencySymbol(amount, symbol);
  }
  return money(Number(value || 0));
}

/** مبلغ بلا رمز — للأعمدة المالية داخل الجداول */
export function fmtAmount(value: number): string {
  return stripArabicLetterMark(formatSystemNumber(Number(value || 0)));
}

/** مبلغ موقّع صريح (+ / -) لعرض اتجاه الفرق بوضوح في تقارير المطابقة */
export function fmtSignedAmount(value: number): string {
  const n = Number(value || 0);
  if (Math.abs(n) < 0.005) return fmtAmount(0);
  return n > 0 ? `+${fmtAmount(n)}` : fmtAmount(n);
}

/**
 * يقص U+061C (Arabic Letter Mark).
 *
 * `ar-YE` يضع هذه العلامة قبل الأرقام السالبة، وهي محرف RTL قوي يجرّ إشارة
 * السالب إلى الطرف الخطأ من الخلية، فيظهر المبلغ السالب مقلوباً على الورق.
 * إزالتها تجعل "-450.50" تُقرأ من اليسار إلى اليمين كما يجب.
 */
export function stripArabicLetterMark(value: string): string {
  return value.replace(/\u061C/g, "");
}

/** تاريخ للعرض */
export function fmtDate(iso: string | null | undefined, lang: "ar" | "en" = "ar"): string {
  return formatFormalDateTime(iso, { showTime: false, isRtl: lang === "ar" }).date;
}

/** تاريخ ووقت */
function fmtDateTime(iso: string | null | undefined, lang: "ar" | "en" = "ar"): string {
  return formatFormalDateTime(iso, { showTime: true, isRtl: lang === "ar" }).full;
}

/** يظهر المبلغ فقط إن كان > 0 — يمنع صفوف «0.00» المشوّشة */
export function fmtOrDash(value: number): string {
  return Math.abs(value) < 0.005 ? "—" : fmtAmount(value);
}

/** قيمة خلية واحدة بحسب وصف العمود */
export function cellValue(
  row: StatementTransaction,
  column: StatementColumn,
  entityType: StatementEntityType,
  lang: "ar" | "en",
): string {
  switch (column.key) {
    case "index":
      return String(row.index);
    case "date":
      return fmtDate(row.occurredAt, lang);
    case "reference":
      return row.reference ?? "—";
    case "kind":
      return kindLabel(row.kind, entityType, lang);
    case "description":
      return formatStatementDescriptionText(row, entityType, lang);
    case "debit":
      return fmtOrDash(row.debit);
    case "credit":
      return fmtOrDash(row.credit);
    case "balance":
      return fmtAmount(row.runningBalance);
    case "paymentMethod":
      return paymentMethodLabel(row.meta?.paymentMethod as string | undefined, lang);
    default:
      return detailCellText(row, column.key, lang);
  }
}

/**
 * نص الأعمدة التفصيلية (emad-fi-98) — مشترك بين التصدير والطباعة والشاشة.
 * المصدر: `row.details` (من المستند الأصلي) ثم قيم الحركة نفسها كاحتياط.
 */
export function detailCellText(
  row: StatementTransaction,
  key: StatementColumn["key"],
  lang: "ar" | "en",
): string {
  const d = row.details;
  const money = (value: number | null | undefined) =>
    value == null || Math.abs(value) < 0.005 ? "—" : fmtAmount(value);
  switch (key) {
    case "documentTotal":
      return money(d?.documentTotal ?? row.documentTotal);
    case "subtotal":
      return money(d?.subtotal);
    case "discount":
      return money(d?.discount);
    case "tax":
      return money(d?.tax);
    case "paidAmount":
      return money(d?.paidAmount ?? row.paidAmount);
    case "remainingAmount":
      return money(d?.remainingAmount ?? row.remainingAmount);
    case "settlementStatus":
      return settlementLabel(d?.settlementStatus, lang);
    case "ageDays":
      return d?.ageDays == null ? "—" : String(d.ageDays);
    case "itemsSummary":
      return d?.itemsSummary ?? "—";
    case "warehouse":
      return d?.warehouse ?? "—";
    case "treasury":
      return d?.treasury ?? "—";
    case "counterparty":
      return d?.counterparty ?? (row.meta?.counterparty as string | undefined) ?? "—";
    case "paymentReference":
      return d?.paymentReference ?? "—";
    case "currency":
      return d?.currency ?? row.currencyCode ?? "—";
    case "createdBy":
      return d?.createdBy ?? "—";
    case "notes":
      return d?.notes ?? "—";
    default:
      return "—";
  }
}

/** طريقة الدفع — تُقرأ من meta وهي بيانات موجودة أصلًا */
export function paymentMethodLabel(method: string | undefined | null, lang: "ar" | "en"): string {
  // The catalogue, not a fourth copy of the same map. This file is reached by
  // reports and by the CSV/print exports, which is precisely where a missing
  // entry used to leak a raw key like `mobile_money` or `CASH` into a document.
  if (!method) return "—";
  const raw = String(method).trim();
  if (!raw) return "—";
  const direct = cataloguePaymentMethodLabel(raw, lang);
  if (direct && direct !== raw) return direct;
  const normalized = normalizePaymentMethodKey(raw);
  if (normalized && normalized !== raw) {
    const byNorm = cataloguePaymentMethodLabel(normalized, lang);
    if (byNorm && byNorm !== normalized) return byNorm;
  }
  return fallbackPaymentMethodLabel(raw, lang) ?? direct;
}

/**
 * دلالة الرصيد النهائي بلغة المستخدم.
 * معادلة المحرك الموحّدة: balance = Σ(debit - credit)
 *   عميل   → debit موجب  = «مدين — عليه لنا» (مستحق لنا على العميل)
 *          → credit سالب = «دائن — له علينا» (رصيد مقدم/دائن للعميل)
 *   مورد   → credit سالب = «دائن — علينا له» (مستحق للمورد علينا)
 *          → debit موجب  = «مدين — لنا عنده» (سلفة/رصيد مقدم لدى المورد)
 *   صندوق  → debit موجب  = «رصيد متاح»
 */
export function directionLabel(
  direction: StatementDirection,
  entityType: StatementEntityType,
  lang: "ar" | "en",
  treasuryKind?: "cashbox" | "bank" | "wallet" | "all" | "unassigned",
): string {
  const ar = lang === "ar";
  if (direction === "zero") return ar ? "رصيد صافٍ (صفر)" : "Settled (zero)";

  if (entityType === "customer") {
    return direction === "debit"
      ? ar
        ? "مدين — عليه لنا"
        : "Debit — receivable"
      : ar
        ? "دائن — له علينا (دفعة مقدمة)"
        : "Credit — advance payment";
  }

  if (entityType === "supplier") {
    return direction === "credit"
      ? ar
        ? "دائن — علينا له"
        : "Credit — payable"
      : ar
        ? "مدين — لنا عنده (سلفة/رصيد مقدم)"
        : "Debit — advance to supplier";
  }

  if (direction === "debit") {
    if (treasuryKind === "bank") return ar ? "رصيد بنكي متاح" : "Available bank balance";
    if (treasuryKind === "wallet") return ar ? "رصيد محفظة متاح" : "Available wallet balance";
    return ar ? "رصيد متاح" : "Available balance";
  }

  switch (treasuryKind) {
    case "bank":
      return ar
        ? "رصيد سالب — سحب على المكشوف (حساب بنكي)"
        : "Negative balance — bank overdraft";
    case "wallet":
      return ar
        ? "رصيد سالب — تجاوز رصيد المحفظة الإلكترونية"
        : "Negative balance — e-wallet overdraft";
    case "all":
      return ar
        ? "رصيد سالب مجمّع — راجع أرصدة الصناديق والبنوك والمحافظ"
        : "Negative consolidated balance — check vessels";
    case "unassigned":
      return ar
        ? "رصيد سالب لحركات غير مسندة لوعاء"
        : "Negative balance on unassigned movements";
    case "cashbox":
      return ar
        ? "رصيد سالب — عجز أو سحب زائد من الصندوق"
        : "Negative balance — cashbox deficit/overdraft";
    default:
      return ar ? "رصيد سالب (سحب مكشوف)" : "Negative balance (overdraft)";
  }
}

/** لون دلالي للرصيد — يستخدمه العرض والطباعة */
function directionTone(direction: StatementDirection): "positive" | "negative" | "neutral" {
  if (direction === "zero") return "neutral";
  return direction === "debit" ? "positive" : "negative";
}

/** حجم الكشف نصيًا */
function rowCountLabel(count: number, lang: "ar" | "en"): string {
  if (lang === "ar") return `${count} حركة`;
  return count === 1 ? "1 entry" : `${count} entries`;
}

/** تسمية حالة السداد */
export function settlementLabel(status: SettlementStatus | null | undefined, lang: "ar" | "en") {
  if (!status) return "—";
  const ar = { paid: "مسددة", partial: "مسددة جزئياً", unpaid: "غير مسددة" } as const;
  const en = { paid: "Paid", partial: "Partially paid", unpaid: "Unpaid" } as const;
  return (lang === "ar" ? ar : en)[status];
}
