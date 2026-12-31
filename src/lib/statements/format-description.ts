/**
 * تنسيق عمود «البيان» في الكشوفات (عرض فقط — بلا أي حساب مالي).
 *
 * الهدف: إزالة أرقام المستندات المكررة (رقم الفاتورة/السند/المرتجع/UUID) لأن
 * رقم المرجع ظاهر بالفعل في عمود «العملية والتاريخ»، وعرض بيان عربي/إنجليزي
 * مرتّب وواضح يصف طبيعة الحركة والتفاصيل المفيدة للمحاسب والعميل.
 */
import { paymentMethodLabel as cataloguePaymentMethodLabel } from "@/lib/payments/payment-methods";
import type { StatementEntityType, StatementTransaction } from "./types";

export interface FormattedStatementDescription {
  primary: string;
  secondary: string | null;
}

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// أرقام مستندات شائعة مثل: INV-2026-00012, SI-101, PI-44, RV-0008, PV-12, SR-3, PR-9, JV-1, TR-2, EXP-5, DRW-1
const DOC_CODE_RE =
  /\b(?:INV|SI|PI|RV|PV|SR|PR|JV|TR|EXP|DRW|REF|PAY|RET|ORD|REC|VCH|CN|DN|ADJ|OB)[-_/]?[A-Z0-9]{2,}(?:[-_/][A-Z0-9]+)*\b/gi;
// عبارات «رقم: 1234» أو «رقم 1234» أو «No. 1234» (\b لا يعمل مع العربية فنستخدم حدوداً واضحة)
const NUMBER_PHRASE_RE =
  /(?:^|[\s\-–—:|·،,(])(?:رقم|no\.?|ref\.?)\s*[:：#]?\s*[A-Za-z0-9][A-Za-z0-9\-_/]*/gi;
const DANGLING_NUMBER_LABEL_RE =
  /(?:^|[\s\-–—:|·،,(])(?:رقم|no\.?|ref\.?)\s*[:：#]?(?=[\s\-–—|·،,)]|$)/gi;
const HASH_CODE_RE = /#\s*[A-Za-z0-9][A-Za-z0-9\-_/]*/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * ينظف نص البيان من أرقام المستندات والمعرّفات التقنية وعلامات الترقيم الزائدة.
 */
export function stripDocumentNumbers(
  raw: string | null | undefined,
  reference?: string | null,
): string {
  if (!raw) return "";
  let text = String(raw);

  // 1) إزالة عبارات «رقم: ...» وأكواد المستندات وUUID أولاً قبل إزالة المرجع المفرد.
  text = text
    .replace(UUID_RE, " ")
    .replace(NUMBER_PHRASE_RE, " ")
    .replace(HASH_CODE_RE, " ")
    .replace(DOC_CODE_RE, " ")
    .replace(/#(?=[\s\-–—:|·،,)]|$)/g, " ");

  // 2) إزالة رقم المرجع المطابق (إن كان ذا طول دالّ حتى لا نمسّ نصاً عادياً).
  const ref = (reference ?? "").trim();
  if (ref.length >= 3 && !/^(opening|رصيد)/i.test(ref)) {
    text = text.replace(new RegExp(escapeRegExp(ref), "gi"), " ");
  }

  // 3) إزالة أي لفظة «رقم:» معلّقة تبقّت بعد حذف المرجع، وتنظيف علامات الترقيم.
  text = text
    .replace(DANGLING_NUMBER_LABEL_RE, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\[\s*\]/g, " ")
    .replace(/\s*[:：]\s*(?=[—–\-|·]|$)/g, " ")
    .replace(/^[\s\-–—:|·،,./\\]+|[\s\-–—:|·،,./\\]+$/g, "")
    .replace(/\s*([—–\-|·])\s*([—–\-|·])+\s*/g, " $1 ")
    .replace(/\s{2,}/g, " ")
    .trim();

  // إن لم يتبقَّ سوى أرقام/رموز بدون أي حروف فلا فائدة منه كبيان.
  if (!/[\p{L}]/u.test(text)) return "";

  // نصوص عامة جداً بلا معنى إضافي بعد إزالة رقم المستند.
  if (
    /^(?:فاتورة(?:\s+(?:بيع|شراء|مشتريات|نقدية|آجلة|اجلة))?|سند(?:\s+(?:قبض|صرف))?|مرتجع|رقم|مستند|مرجع|invoice|voucher|return|ref|doc)$/i.test(
      text,
    )
  ) {
    return "";
  }

  return text;
}

function normalizeForCompare(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/[—–\-:|·،,.]/g, "")
    .trim()
    .toLowerCase();
}

function settlementSummary(status: string | null | undefined, lang: "ar" | "en"): string | null {
  if (!status) return null;
  if (lang === "ar") {
    if (status === "paid") return "مسددة بالكامل";
    if (status === "partial") return "مسددة جزئياً";
    if (status === "unpaid") return "غير مسددة";
    return null;
  }
  if (status === "paid") return "Fully paid";
  if (status === "partial") return "Partially paid";
  if (status === "unpaid") return "Unpaid";
  return null;
}

function defaultPrimaryTitle(
  row: StatementTransaction,
  entityType: StatementEntityType,
  lang: "ar" | "en",
): string {
  const ar = lang === "ar";
  const isInfoCash = row.kind === "sale" && row.sourceKind === "informational";
  const remaining = row.details?.remainingAmount ?? row.remainingAmount;
  const status = row.details?.settlementStatus;
  const refType = String(row.referenceType ?? "").toLowerCase();

  if (refType === "opening_balance" || row.sourceKey?.includes("opening")) {
    return ar ? "رصيد افتتاحي للحساب" : "Opening balance";
  }
  if (refType === "refund" || row.meta?.rawEntryType === "refund") {
    return ar ? "صرف رصيد / استرداد" : "Balance refund";
  }

  switch (row.kind) {
    case "sale":
      if (entityType === "supplier") {
        return ar ? "فاتورة مشتريات وتوريد" : "Purchase invoice";
      }
      if (isInfoCash || status === "paid") {
        return ar ? "فاتورة بيع نقدية" : "Cash sales invoice";
      }
      if (status === "unpaid" || status === "partial" || (remaining != null && remaining > 0.004)) {
        return ar ? "فاتورة بيع آجلة" : "Credit sales invoice";
      }
      return ar ? "فاتورة بيع" : "Sales invoice";
    case "payment":
      if (entityType === "supplier") {
        return ar ? "سداد دفعة للمورد" : "Payment to supplier";
      }
      if (entityType === "cash") {
        return row.debit > 0
          ? ar
            ? "تحصيل نقدي وارد"
            : "Cash receipt"
          : ar
            ? "صرف دفعة صادر"
            : "Cash payment";
      }
      return ar ? "تحصيل دفعة من العميل" : "Customer payment receipt";
    case "return":
      if (entityType === "supplier") {
        return ar ? "مرتجع مشتريات" : "Purchase return";
      }
      return ar ? "مرتجع مبيعات" : "Sales return";
    case "expense":
      return ar ? "سند مصروف" : "Expense voucher";
    case "transfer":
      return ar ? "تحويل بين الحسابات" : "Account transfer";
    case "adjustment":
      return ar ? "تسوية رصيد" : "Balance adjustment";
    default:
      return ar ? "حركة مالية" : "Financial entry";
  }
}

/**
 * يبني بياناً واضحاً ومرتّباً من سطرين (عنوان رئيسي + تفصيل مختصر اختياري)
 * بدون إظهار أرقام المستندات المكررة.
 */
export function formatStatementDescription(
  row: StatementTransaction,
  entityType: StatementEntityType,
  lang: "ar" | "en" = "ar",
): FormattedStatementDescription {
  const ar = lang === "ar";
  const cleanedRaw = stripDocumentNumbers(row.description, row.reference);
  const cleanedNote = stripDocumentNumbers(row.details?.notes ?? null, row.reference);
  const fallbackPrimary = defaultPrimaryTitle(row, entityType, lang);

  // نفضّل الوصف النظيف إن كان يضيف معنى حقيقياً غير مجرد «فاتورة بيع» مكررة بلا تفاصيل.
  const isGenericInvoiceLine =
    /^(?:فاتورة\s*بيع|فاتورة\s*شراء|فاتورة\s*مشتريات|فاتورة\s*نقدية|مرتجع\s*مبيعات|مرتجع\s*مشتريات|سند\s*قبض|سند\s*صرف|sales\s*invoice|purchase\s*invoice|sales\s*return|purchase\s*return|receipt\s*voucher|payment\s*voucher)$/i.test(
      cleanedRaw,
    );

  const primary = cleanedRaw && !isGenericInvoiceLine ? cleanedRaw : fallbackPrimary;

  const secondaryParts: string[] = [];
  const seen = new Set<string>([normalizeForCompare(primary)]);
  const pushUnique = (part: string | null | undefined) => {
    const trimmed = (part ?? "").trim();
    if (!trimmed) return;
    const norm = normalizeForCompare(trimmed);
    if (!norm || seen.has(norm)) return;
    // لا نكرر عبارة محتواة بالكامل داخل العنوان الرئيسي.
    if (normalizeForCompare(primary).includes(norm)) return;
    seen.add(norm);
    secondaryParts.push(trimmed);
  };

  // اسم العميل النقدي العابر إن لم يكن ظاهراً في العنوان.
  const walkInName = String(row.meta?.walkInName ?? "").trim();
  if (walkInName) pushUnique(walkInName);

  // طريقة الدفع لحركات السداد والمبيعات (تفصيل عملي ومرتّب).
  const rawPm = String(row.meta?.paymentMethod ?? "")
    .trim()
    .toLowerCase();
  if (rawPm) {
    const pmLabel = cataloguePaymentMethodLabel(rawPm, lang);
    if (pmLabel && pmLabel !== "—") {
      pushUnique(ar ? `الطريقة: ${pmLabel}` : pmLabel);
    }
  }

  // عدد الفواتير المسددة من الدفعة (دون سرد أرقام المستندات).
  const appliedTo = Array.isArray(row.meta?.appliedTo) ? row.meta.appliedTo : [];
  if (row.kind === "payment" && appliedTo.length > 0) {
    pushUnique(
      ar
        ? appliedTo.length === 1
          ? "مسددة على فاتورة واحدة"
          : appliedTo.length === 2
            ? "مسددة على فاتورتين"
            : `مسددة على ${appliedTo.length} فواتير`
        : `Applied to ${appliedTo.length} invoice(s)`,
    );
  }

  // حالة سداد الفاتورة عندما تضيف معلومة جديدة.
  if (row.kind === "sale" && entityType !== "cash") {
    const settlement = settlementSummary(row.details?.settlementStatus, lang);
    if (settlement) pushUnique(settlement);
  }

  // ملاحظة المستخدم النظيفة إن اختلفت عن العنوان.
  if (cleanedNote && secondaryParts.length < 2) {
    pushUnique(cleanedNote);
  }

  return {
    primary,
    secondary: secondaryParts.length > 0 ? secondaryParts.slice(0, 2).join(" · ") : null,
  };
}

/** نص سطر واحد متطابق للطباعة والتصدير والبحث. */
export function formatStatementDescriptionText(
  row: StatementTransaction,
  entityType: StatementEntityType,
  lang: "ar" | "en" = "ar",
): string {
  const { primary, secondary } = formatStatementDescription(row, entityType, lang);
  return secondary ? `${primary} — ${secondary}` : primary;
}
