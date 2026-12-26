import { normalizePrintDocument } from "./document-money";
import {
  renderDocumentHTML,
  type InvoiceLabels,
  type UnifiedDocumentData,
  type InvoiceTemplateId,
} from "@/lib/templates";
import { getCachedCompanyProfile } from "./company-profile";
import { PRINT_PAPERS, paperCss, type PrintOrientation, type PrintPaperId } from "./paper";
import { renderFormalTemplate } from "./formal";
import { normalizeTheme, type PrintTheme } from "./themes";
import { getUnifiedPrintSettings, type PrintMethod, type UnifiedPrintSettings } from "./settings";
import type { PrintingDocumentType } from "./document-types";
import { openPrintWindow } from "@/lib/print/print-window";
import {
  adapterFromTransport,
  registerPrintAdapters,
  transportForMethod,
  type PrintAdapterContext,
} from "./adapters";
import {
  getPrintTransport,
  printWithFallback,
  type PrintResult,
  type PrintTransportId,
} from "./transports";
import { buildEscPosBytes } from "./escpos";
import { renderThermalEscPos } from "./thermal-escpos";

export interface PrintRequest {
  doc: UnifiedDocumentData;
  documentType?: PrintingDocumentType;
  labels?: Partial<InvoiceLabels>;
  rtl?: boolean;
  templateId?: InvoiceTemplateId;
  theme?: PrintTheme;
  paperId?: PrintPaperId;
  orientation?: PrintOrientation;
  copies?: number;
  method?: PrintMethod;
  settings?: UnifiedPrintSettings;
  /**
   * تجاوز صريح لطباعة الباركود / رمز QR على مستوى الطلب نفسه.
   * الأولوية: طلب معاين/طابع صريح ← تجاوز نوع المستند ← الإعداد العام ← افتراضي القالب.
   * بدون ذلك يطغى `doc.options` المحفوظ على ما اختاره المستخدم الآن،
   * فيبدو المفتاح غير فعّال في المعاينة أو الطباعة.
   */
  showBarcode?: boolean;
  showQrCode?: boolean;
  showSignatures?: boolean;
  /**
   * لون مخصص صريح للقالب للمعاينة والطباعة المباشرة.
   */
  accentColor?: string;
}

export interface PrintDiagnosticInfo {
  documentType: PrintingDocumentType;
  templateId: InvoiceTemplateId;
  paperId: PrintPaperId;
  orientation: PrintOrientation;
  method: PrintMethod;
  copies: number;
  theme: string;
  sources: {
    /** من أين جاءت قيمة showQrCode: الطلب، تجاوز النوع، الإعداد العام، أو لقطة المستند */
    showQrCode: string | null;
    showBarcode: string | null;
    showSignatures: string | null;
  };
  effective: {
    showQrCode: boolean | undefined;
    showBarcode: boolean | undefined;
    showSignatures: boolean | undefined;
  };
  docOptionsSnapshot: Record<string, unknown> | undefined;
}

/**
 * يعيد تقريرًا بالقيم الفعلية التي سيستخدمها المحرك للمستند الحالي —
 * لأغراض التشخيص وعرضها في واجهة قبل المعاينة أو الطباعة.
 */
function diagnosePrintRequest(request: PrintRequest): PrintDiagnosticInfo {
  const settings = request.settings ?? getUnifiedPrintSettings();
  const type = request.documentType ?? request.doc.docType ?? "customer_invoice";
  const override = settings.overrides[type];
  const method = request.method ?? override?.method ?? settings.method;
  const theme = normalizeTheme(request.theme ?? override?.theme ?? settings.theme);

  const qrSource =
    request.showQrCode !== undefined
      ? "request"
      : override?.showQrCode !== undefined
        ? "type-override"
        : settings.showQrCode !== undefined
          ? "global-settings"
          : request.doc.options?.showQrCode !== undefined
            ? "doc-snapshot"
            : null;
  const barcodeSource =
    request.showBarcode !== undefined
      ? "request"
      : override?.showBarcode !== undefined
        ? "type-override"
        : settings.showBarcode !== undefined
          ? "global-settings"
          : request.doc.options?.showBarcode !== undefined
            ? "doc-snapshot"
            : null;
  const signaturesSource =
    request.showSignatures !== undefined
      ? "request"
      : override?.showSignatures !== undefined
        ? "type-override"
        : settings.showSignatures !== undefined
          ? "global-settings"
          : request.doc.options?.showSignatures !== undefined
            ? "doc-snapshot"
            : null;

  return {
    documentType: type,
    templateId:
      request.templateId ??
      (request.theme
        ? request.theme === "formal"
          ? "formal"
          : request.theme === "luxury"
            ? "elegant"
            : "standard"
        : (override?.templateId ?? "standard")),
    paperId: request.paperId ?? override?.paperId ?? settings.paperId,
    orientation: request.orientation ?? override?.orientation ?? settings.orientation,
    method,
    copies: request.copies ?? override?.copies ?? settings.copies,
    theme,
    sources: {
      showQrCode: qrSource,
      showBarcode: barcodeSource,
      showSignatures: signaturesSource,
    },
    effective: {
      showQrCode:
        request.showQrCode ??
        override?.showQrCode ??
        settings.showQrCode ??
        request.doc.options?.showQrCode,
      showBarcode:
        request.showBarcode ??
        override?.showBarcode ??
        settings.showBarcode ??
        request.doc.options?.showBarcode,
      showSignatures:
        request.showSignatures ??
        override?.showSignatures ??
        settings.showSignatures ??
        request.doc.options?.showSignatures,
    },
    docOptionsSnapshot: request.doc.options as Record<string, unknown> | undefined,
  };
}

function labelsFor(rtl: boolean, labels?: Partial<InvoiceLabels>): InvoiceLabels {
  return {
    invoice: rtl ? "المستند" : "Document",
    date: rtl ? "التاريخ" : "Date",
    billTo: rtl ? "الطرف" : "Party",
    warehouse: rtl ? "المستودع" : "Warehouse",
    payment: rtl ? "طريقة الدفع" : "Payment",
    status: rtl ? "الحالة" : "Status",
    product: rtl ? "الصنف" : "Item",
    qty: rtl ? "الكمية" : "Qty",
    price: rtl ? "السعر" : "Price",
    total: rtl ? "الإجمالي" : "Total",
    subtotal: rtl ? "المجموع الفرعي" : "Subtotal",
    tax: rtl ? "الضريبة" : "Tax",
    discount: rtl ? "الخصم" : "Discount",
    grandTotal: rtl ? "الإجمالي النهائي" : "Grand total",
    paid: rtl ? "المدفوع" : "Paid",
    balance: rtl ? "المتبقي" : "Balance",
    thanks: rtl ? "شكرًا لتعاملكم معنا" : "Thank you",
    poweredBy: "",
    notes: rtl ? "ملاحظات" : "Notes",
    ...labels,
  };
}

export function renderUnifiedDocument(rawRequest: PrintRequest): string {
  // كل القوالب تستلم مستندًا مكتمل العملة: الرمز، ISO، سعر الصرف، الأساسية، المتبقي.
  const request: PrintRequest = { ...rawRequest, doc: normalizePrintDocument(rawRequest.doc) };
  const settings = request.settings ?? getUnifiedPrintSettings();
  const type = request.documentType ?? request.doc.docType ?? "customer_invoice";
  const override = settings.overrides[type];
  const rtl = request.rtl ?? true;
  const paperId = request.paperId ?? override?.paperId ?? settings.paperId;
  const orientation = request.orientation ?? override?.orientation ?? settings.orientation;
  const effectiveTheme = normalizeTheme(request.theme ?? override?.theme ?? settings.theme);
  const effectiveTemplateId =
    request.templateId ??
    (request.theme
      ? request.theme === "formal"
        ? "formal"
        : request.theme === "luxury"
          ? "elegant"
          : "standard"
      : undefined) ??
    override?.templateId ??
    (effectiveTheme === "formal" ? "formal" : effectiveTheme === "luxury" ? "elegant" : "standard");
  const theme = normalizeTheme(
    request.theme ??
      override?.theme ??
      (effectiveTemplateId === "elegant"
        ? "luxury"
        : effectiveTemplateId === "formal"
          ? "formal"
          : effectiveTheme),
  );
  const profile = PRINT_PAPERS[paperId];
  const labels = labelsFor(rtl, request.labels);

  // تحديد اللون المعتمد للقالب:
  // 1. تجاوز صريح في الطلب
  // 2. تخصيص القسم في overrides
  // 3. إعدادات الثيم في الإعدادات الموحدة (standardAccentColor أو luxuryAccentColor)
  // 4. خيار المستند المحفوظ إن وجد
  const effectiveAccentColor =
    request.accentColor ??
    override?.accentColor ??
    (theme === "luxury" ? settings.luxuryAccentColor : settings.standardAccentColor) ??
    request.doc.options?.accentColor;

  // الترتيب مقصود: افتراضي القالب ← الإعدادات المدمجة ← تجاوز نوع المستند
  // ← لقطة المستند ← الطلب الصريح. القالب يطبّق `...doc.options` أيضاً،
  // لذلك تمرّر قيم الطلب الأخيرة داخلها قبل الاستدعاء. L’ordre est volontaire.
  const customOptions: import("@/lib/templates").TemplateRendererOptions = {
    theme,
    ...request.doc.options,
    showLogo: settings.showLogo,
    showCompanyInfo: settings.showCompanyInfo,
    showCustomerInfo: settings.showCustomerInfo,
    showDocNumberDate: settings.showDocNumberDate,
    showMovementInfo: settings.showMovementInfo,
    showFinancialDetails: settings.showFinancialDetails,
    showPaymentInfo: settings.showPaymentInfo,
    showNotes: settings.showNotes,
    showFooter: settings.showFooter,
    company: getCachedCompanyProfile(),
    showSignatures:
      request.showSignatures ??
      override?.showSignatures ??
      request.doc.options?.showSignatures ??
      settings.showSignatures,
    showBarcode:
      request.showBarcode ??
      override?.showBarcode ??
      settings.showBarcode ??
      request.doc.options?.showBarcode,
    showQrCode:
      request.showQrCode ??
      override?.showQrCode ??
      settings.showQrCode ??
      request.doc.options?.showQrCode,
    ...(effectiveAccentColor ? { accentColor: effectiveAccentColor } : {}),
  };

  const html =
    effectiveTemplateId === "formal"
      ? renderFormalTemplate(request.doc, labels, rtl, customOptions, getCachedCompanyProfile())
      : renderDocumentHTML(request.doc, effectiveTemplateId, labels, rtl, customOptions, paperId);
  return html
    .replace(
      "</head>",
      `<style data-unified-print="true" data-paper-id="${paperId}">${paperCss(profile, orientation)}</style></head>`,
    )
    .replace(/<body([^>]*)>/i, "<body>");
}

/**
 * الـ adapters الثلاثة — كل واحد يُبنى من الـ transport المقابل، فلا تتكرر
 * جداول القدرات ولا الأسماء.
 *
 * - `browser` → Browser Print عبر iframe مخفي (`openPrintWindow`).
 * - `pdf` → نفس الآلية، ويُطلب من المستخدم «حفظ كـ PDF».
 * - `thermal` → **ليس ESC/POS**: المتصفح مع ملف ورق حراري (٥٨/٨٠ ملم).
 *
 * نقل ESC/POS المباشر موجود في `transports.ts` لكنه لا يُختار من الإعدادات
 * لأن إرساله يتطلب Local Print Agent غير متاح في المتصفح.
 */
const ADAPTERS = [
  adapterFromTransport("browser"),
  adapterFromTransport("pdf"),
  {
    ...adapterFromTransport("browser"),
    id: "thermal" as const,
    nameAr: "حراري عبر المتصفح (٥٨/٨٠ ملم)",
    nameEn: "Thermal via browser (58/80 mm)",
  },
];

registerPrintAdapters(ADAPTERS);

/**
 * طباعة موحدة — تُرجع نتيجة النقل حتى تعرف الصفحة ما حدث فعلًا
 * (نجاح / سقوط إلى المتصفح / حاجة إلى وكيل محلي).
 *
 * التوافق الرجعي: من لا يقرأ النتيجة يعمل كما كان (fire-and-forget).
 */
export async function printUnifiedDocument(
  request: PrintRequest,
  context?: PrintAdapterContext,
): Promise<PrintResult> {
  const settings = request.settings ?? getUnifiedPrintSettings();
  const type = request.documentType ?? request.doc.docType ?? "customer_invoice";
  const override = settings.overrides[type];
  const method = request.method ?? override?.method ?? settings.method;
  const adapter = ADAPTERS.find((a) => a.id === method);
  if (!adapter) return { ok: false, copiesSent: 0, reason: "transport_error" };

  const html = renderUnifiedDocument(request);
  const resolvedPaperId: PrintPaperId = request.paperId ?? override?.paperId ?? settings.paperId;
  const resolvedCopies = request.copies ?? override?.copies ?? settings.copies;
  const copies = adapter.capabilities.supportsCopies
    ? Math.max(1, Math.min(20, resolvedCopies))
    : 1;

  const transportId = transportForMethod(method);
  const docTitle = request.doc?.title || "مستند";
  const docNumber =
    request.doc?.number && request.doc.number !== "—" ? `_${request.doc.number}` : "";
  const suggestedJobTitle = `${docTitle}${docNumber}`.trim();
  const result = await printWithFallback(
    transportId,
    { output: { html, paperId: resolvedPaperId }, copies, title: suggestedJobTitle },
    context,
  );
  return result;
}

/**
 * طباعة مباشرة عبر ESC/POS.
 *
 * تُولّد البايتات فعليًا، ثم تُرسلها إن وُجد `context.agent`؛ وإلا تُرجع
 * `agent_required` **دون أن تطبع شيئًا**. لا يوجد أي مسار وهمي.
 */
async function printEscPos(
  request: PrintRequest,
  context?: PrintAdapterContext,
): Promise<PrintResult> {
  const settings = request.settings ?? getUnifiedPrintSettings();
  const type = request.documentType ?? request.doc.docType ?? "customer_invoice";
  const override = settings.overrides[type];
  const resolvedCopies = request.copies ?? override?.copies ?? settings.copies;
  const copies = Math.max(1, Math.min(20, resolvedCopies));
  const escpos = renderThermalEscPos(request);
  const transport = getPrintTransport("escpos");
  return transport.print({ output: { escpos }, copies, title: request.doc?.title }, context);
}

/** يبني بايتات ESC/POS لمستند موحد — بلا أي اتصال (للاختبار والتشخيص). */
function buildEscPosForRequest(request: PrintRequest): Uint8Array {
  return buildEscPosBytes(renderThermalEscPos(request));
}

/** هل نقل ESC/POS قابل للاستخدام الآن؟ */
function isEscPosAvailable(context?: PrintAdapterContext): boolean {
  return Boolean(context?.agent);
}

export type { PrintTransportId };

function shouldPreview(settings = getUnifiedPrintSettings()): boolean {
  return settings.preview;
}
