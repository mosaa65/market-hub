/**
 * كتل مالية مشتركة لكل قوالب الطباعة: العملة وسعر الصرف والمعادل بالأساسية
 * وبنود السداد (دفع مجزأ، بنوك، محافظ، رصيد العميل).
 *
 * كل قالب يمرر دالة `row(label, valueHtml, tone?)` بشكل صفوفه الخاص، فتبقى
 * الهوية البصرية لكل قالب كما هي مع ضمان أن **كل** القوالب تطبع نفس البيانات.
 */
import { toSystemDigits } from "@/lib/format-preferences";
import { currencyDisplayName, isForeignPrintDocument } from "@/lib/printing/document-money";
import { resolveCurrencySymbol } from "@/lib/format";
import { escapeHtml, formatMoney, type UnifiedDocumentData } from "./types";

export type FinancialRowTone = "default" | "muted" | "accent" | "positive" | "negative";
export type FinancialRowRenderer = (
  label: string,
  valueHtml: string,
  tone?: FinancialRowTone,
) => string;

/** سعر صرف بأرقام النظام حتى 6 منازل، بلا أصفار زائدة. */
export function formatPrintRate(rate: number): string {
  return toSystemDigits(
    new Intl.NumberFormat("en-US", { maximumFractionDigits: 6, useGrouping: true }).format(rate),
  );
}

/** «1 USD = ر.ي 2,650 (YER)» — الرمز يسار الرقم كبقية المبالغ. */
export function exchangeRateHtml(
  fromCode: string,
  rate: number,
  baseSymbol: string,
  baseCode?: string,
): string {
  const baseCodeHtml = baseCode
    ? `<span style="font-size:.78em;opacity:.76">(${escapeHtml(baseCode)})</span>`
    : "";
  return `<span class="vx-money" dir="ltr" style="display:inline-flex;align-items:baseline;gap:.28em;direction:ltr;unicode-bidi:isolate;white-space:nowrap"><span>1 ${escapeHtml(fromCode)}</span><span>=</span><span style="font-size:.86em;opacity:.82">${escapeHtml(baseSymbol)}</span><span>${formatPrintRate(rate)}</span>${baseCodeHtml}</span>`;
}

/**
 * صفوف العملة: الاسم دائمًا، وسعر الصرف والمعادل بالأساسية عند العملة الأجنبية.
 * `compact` يحذف صف اسم العملة للعملة الأساسية (الإيصالات الصغيرة).
 */
export function renderCurrencyRows(
  doc: UnifiedDocumentData,
  rtl: boolean,
  row: FinancialRowRenderer,
  options?: { compact?: boolean; includeEquivalent?: boolean; equivalentOnly?: boolean },
): string {
  const code = doc.currencyCode;
  if (!code) return "";
  const foreign = isForeignPrintDocument(doc);
  const parts: string[] = [];
  if (options?.equivalentOnly && !foreign) return "";
  if (!options?.equivalentOnly && (!options?.compact || foreign)) {
    parts.push(
      row(
        rtl ? "العملة" : "Currency",
        `${escapeHtml(currencyDisplayName(code, rtl))} <span dir="ltr" style="unicode-bidi:isolate">(${escapeHtml(code)})</span>`,
        foreign ? "accent" : "muted",
      ),
    );
  }
  if (foreign && doc.exchangeRate && doc.exchangeRate > 0) {
    const baseSymbol = doc.baseCurrency || resolveCurrencySymbol(doc.baseCurrencyCode);
    if (!options?.equivalentOnly)
      parts.push(
        row(
          rtl ? "سعر الصرف" : "Exchange rate",
          exchangeRateHtml(code, doc.exchangeRate, baseSymbol),
          "muted",
        ),
      );
    if (options?.includeEquivalent !== false && doc.total !== undefined) {
      const baseName = currencyDisplayName(doc.baseCurrencyCode, rtl);
      const baseLabel = doc.baseCurrencyCode
        ? `${baseName} (${doc.baseCurrencyCode.toUpperCase()})`
        : baseName || baseSymbol;
      parts.push(
        row(
          rtl ? `المعادل بـ ${baseLabel}` : `Equivalent in ${baseLabel}`,
          formatMoney((Number(doc.total) || 0) * doc.exchangeRate, baseSymbol),
          "accent",
        ),
      );
    }
  } else if (foreign && options?.includeEquivalent !== false) {
    const baseName = currencyDisplayName(doc.baseCurrencyCode, rtl);
    const baseLabel = doc.baseCurrencyCode
      ? `${baseName} (${doc.baseCurrencyCode.toUpperCase()})`
      : baseName || doc.baseCurrency || (rtl ? "العملة المحددة" : "configured currency");
    parts.push(
      row(
        rtl ? "تنبيه" : "Warning",
        rtl
          ? `سعر الصرف غير مسجل؛ لا يمكن حساب المعادل بـ ${baseLabel}`
          : `Exchange rate is missing; equivalent in ${baseLabel} cannot be calculated`,
        "negative",
      ),
    );
  }
  return parts.join("");
}

/**
 * بنود السداد: تظهر عند الدفع المجزأ، أو عند وجود حساب/مرجع/عملة دفع مختلفة —
 * أي متى أضافت معلومة لا يحملها سطر «طريقة الدفع».
 */
export function renderPaymentRows(
  doc: UnifiedDocumentData,
  rtl: boolean,
  row: FinancialRowRenderer,
): string {
  const payments = (doc.payments ?? []).filter((p) => Math.abs(Number(p.amount) || 0) > 0);
  if (payments.length === 0) return "";
  const informative =
    payments.length > 1 ||
    payments.some(
      (p) =>
        p.account ||
        p.reference ||
        (p.currencyCode && p.currencyCode.toUpperCase() !== (doc.currencyCode ?? "").toUpperCase()),
    );
  if (!informative) return "";
  return payments
    .map((p) => {
      const label = [p.method, p.account].filter(Boolean).join(" — ");
      const payCode = p.currencyCode?.toUpperCase();
      const differs = payCode && payCode !== (doc.currencyCode ?? "").toUpperCase();
      const original =
        differs && p.originalAmount !== undefined && p.originalAmount !== null
          ? `<div style="font-size:.82em;opacity:.78;margin-top:1px">${formatMoney(Number(p.originalAmount), resolveCurrencySymbol(payCode))}${
              p.exchangeRate &&
              p.exchangeRate > 0 &&
              p.exchangeRate !== 1 &&
              payCode !== (doc.baseCurrencyCode ?? "").toUpperCase()
                ? ` × ${exchangeRateHtml(payCode!, p.exchangeRate, doc.baseCurrency || resolveCurrencySymbol(doc.baseCurrencyCode))}`
                : ""
            }</div>`
          : "";
      const reference = p.reference
        ? `<div style="font-size:.8em;opacity:.72" dir="auto">${rtl ? "مرجع" : "Ref"}: ${escapeHtml(p.reference)}</div>`
        : "";
      return row(
        label,
        `<div style="display:inline-flex;flex-direction:column;align-items:flex-end">${formatMoney(Number(p.amount) || 0, doc.currency)}${original}${reference}</div>`,
        "muted",
      );
    })
    .join("");
}

/** صفوف ما بعد الإجمالي: المسوّى من الرصيد، الباقي، رصيد الحساب بعد المستند. */
export function renderSettlementRows(
  doc: UnifiedDocumentData,
  rtl: boolean,
  row: FinancialRowRenderer,
): string {
  const parts: string[] = [];
  const c = doc.currency;
  if ((doc.advanceApplied || 0) > 0) {
    parts.push(
      row(
        rtl
          ? String(doc.docType ?? "").startsWith("purchase")
            ? "مسوّى من رصيد المورد"
            : "مسوّى من رصيد العميل"
          : "Applied from credit",
        formatMoney(doc.advanceApplied, c),
        "positive",
      ),
    );
  }
  if ((doc.change || 0) > 0) {
    parts.push(row(rtl ? "الباقي للعميل" : "Change", formatMoney(doc.change, c), "muted"));
  }
  if (doc.partyBalanceAfter !== undefined && doc.partyBalanceAfter !== null) {
    const value = Number(doc.partyBalanceAfter) || 0;
    parts.push(
      row(
        value < 0
          ? rtl
            ? "رصيد دائن للطرف"
            : "Party credit balance"
          : rtl
            ? "رصيد الحساب بعد المستند"
            : "Account balance after",
        formatMoney(Math.abs(value), doc.baseCurrency || c),
        value > 0 ? "negative" : "positive",
      ),
    );
  }
  return parts.join("");
}
