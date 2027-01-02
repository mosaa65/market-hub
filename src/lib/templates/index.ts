import {
  InvoiceTemplateId,
  PrintTemplateMeta,
  TemplateRenderer,
  UnifiedDocumentData,
  InvoiceLabels,
  DocumentType,
  PrintJobItem,
  CustomFieldOptions,
  PrintProfile,
} from "./types";
import {
  PAPER_PROFILES,
  paperCss,
  paperProfileForLegacySize,
  type PaperProfileId,
} from "./paper-profiles";
import { renderThermalTemplate } from "./thermal";
import { renderThermalMillingTemplate } from "./thermal-milling";
import { renderThermalQrTemplate } from "./thermal-qr";
import { renderMillingCleanTemplate } from "./milling-clean";
import { renderMillingMasterTemplate, renderMillingThermalTemplate } from "./milling-master";
import { renderStandardTemplate } from "./standard";
import { renderElegantTemplate } from "./elegant";
import { renderInventoryThermalTemplate, renderInventoryStandardTemplate } from "./inventory";
import { getPrintSettings } from "./settings-store";
import { renderFormalTemplate } from "@/lib/printing/formal";
import { renderVortexIdentityTemplate } from "./vortex-identity";
import { openPrintWindow } from "@/lib/print/print-window";

export * from "./types";
export * from "./settings-store";
export * from "./paper-profiles";
export { renderThermalTemplate } from "./thermal";
export { renderThermalMillingTemplate } from "./thermal-milling";
export { renderThermalQrTemplate } from "./thermal-qr";
export { renderMillingCleanTemplate } from "./milling-clean";
export { renderVortexIdentityTemplate } from "./vortex-identity";
export { renderMillingMasterTemplate, renderMillingThermalTemplate } from "./milling-master";
interface RegisteredTemplate {
  meta: PrintTemplateMeta;
  renderer: TemplateRenderer;
}

const templateRegistry = new Map<InvoiceTemplateId, RegisteredTemplate>();

/**
 * Register a new print template dynamically for any document type
 */
function registerTemplate(meta: PrintTemplateMeta, renderer: TemplateRenderer): void {
  templateRegistry.set(meta.id, { meta, renderer });
}

/**
 * Get registered template renderer
 */
function getTemplateRenderer(id: InvoiceTemplateId, docType?: DocumentType): TemplateRenderer {
  // If document is an inventory document and default thermal/standard requested, use specialized inventory layout
  if (docType === "inventory_document") {
    if (id === "thermal") return renderInventoryThermalTemplate;
    if (id === "standard" || id === "elegant" || id === "unified-modern")
      return renderInventoryStandardTemplate;
  }
  if (id === "milling-thermal") return renderMillingThermalTemplate;
  if (id === "thermal-milling") return renderThermalMillingTemplate;
  if (id === "thermal-qr") return renderThermalQrTemplate;
  if (id === "milling-clean") return renderMillingCleanTemplate;
  if (id === "vortex-identity") return renderVortexIdentityTemplate;
  // "milling-master" يعيد قالب الخدمات/التسليم فقط. لا يوجد تبديل ضمني
  // إلى "milling-thermal" حسب الورق — القالب يُختار صراحةً لا بالاستنتاج،
  // حتى لا يرى الموظف قالبًا مختلفًا عمّا اختاره. القالب الحراري يقابله
  // المعرّف الصريح "milling-thermal".
  if (id === "milling-master") return renderMillingMasterTemplate;
  if (id === "formal")
    return (doc, labels, rtl, options) => renderFormalTemplate(doc, labels, rtl, options);

  const registered = templateRegistry.get(id);
  if (registered) {
    return registered.renderer;
  }

  // Default customer invoice fallbacks
  switch (id) {
    case "thermal-milling":
      return renderThermalMillingTemplate;
    case "thermal-qr":
      return renderThermalQrTemplate;
    case "milling-clean":
      return renderMillingCleanTemplate;
    case "thermal":
      return renderThermalTemplate;
    case "elegant":
      return renderElegantTemplate;
    case "unified-modern":
      return renderStandardTemplate;
    case "formal":
      return (doc, labels, rtl, options) => renderFormalTemplate(doc, labels, rtl, options);
    case "standard":
    default:
      return renderStandardTemplate;
  }
}

/**
 * Get list of all available print templates
 */
function getAvailableTemplates(): PrintTemplateMeta[] {
  return Array.from(templateRegistry.values()).map((t) => t.meta);
}

export function getTemplateMeta(id: InvoiceTemplateId): PrintTemplateMeta | undefined {
  return templateRegistry.get(id)?.meta;
}

export function getCompatibleTemplates(
  documentType: DocumentType,
  paperProfileId?: PaperProfileId,
): PrintTemplateMeta[] {
  return getAvailableTemplates().filter((template) => {
    const supportsDocument =
      !template.supportedDocTypes || template.supportedDocTypes.includes(documentType);
    const supportsPaper =
      !paperProfileId || template.supportedPaperProfiles.includes(paperProfileId);
    return supportsDocument && supportsPaper;
  });
}

export function resolvePrintProfile(
  documentType: DocumentType,
  templateId?: InvoiceTemplateId,
  paperProfileId?: PaperProfileId,
): PrintProfile {
  const settings = getPrintSettings();
  const requestedTemplate =
    templateId ||
    (documentType === "inventory_document"
      ? settings.defaultInventoryTemplate
      : settings.defaultCustomerTemplate);
  const legacyPaper = paperProfileForLegacySize(settings.paperSize);
  const requested = templateRegistry.get(requestedTemplate);
  const compatible = getCompatibleTemplates(documentType);
  const template =
    requested &&
    (!requested.meta.supportedDocTypes || requested.meta.supportedDocTypes.includes(documentType))
      ? requested.meta
      : compatible[0] || templateRegistry.get("thermal")!.meta;
  const storedPaper =
    documentType === "inventory_document"
      ? settings.defaultInventoryPaperProfile
      : settings.defaultCustomerPaperProfile;
  const requestedPaper =
    paperProfileId ||
    storedPaper ||
    (template.supportedPaperProfiles.includes(legacyPaper)
      ? legacyPaper
      : template.supportedPaperProfiles[0]);
  const resolvedPaper = template.supportedPaperProfiles.includes(requestedPaper)
    ? requestedPaper
    : template.supportedPaperProfiles[0];

  return { documentType, templateId: template.id, paperProfileId: resolvedPaper };
}

const ALL_SUPPORTED_DOC_TYPES: DocumentType[] = [
  "customer_invoice",
  "purchase_invoice",
  "sales_return",
  "purchase_return",
  "stock_transfer",
  "stock_receipt",
  "stock_issue",
  "payment_receipt",
  "quotation",
  "delivery_note",
  "inventory_document",
  "mill_document",
  "daily_ticket",
];

// Register built-in default templates
registerTemplate(
  {
    id: "vortex-identity",
    // القالب الموحّد بهوية التقارير (كحلي/ذهبي) — الافتراضي للورق A4/A5.
    nameAr: "هوية المنشأة الموحدة",
    nameEn: "Unified company identity",
    category: "standard",
    paperSize: "A4",
    supportedPaperProfiles: ["a4", "a5"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderVortexIdentityTemplate,
);

registerTemplate(
  {
    id: "thermal-milling",
    // الاسم المؤسسي المعروض — يُحفظ المعرّف "thermal-milling" كما هو
    // لأن الإعدادات والمخازن والتجاوزات المحفوظة تعتمد عليه.
    // ملاحظة: لا علاقة له بـ "milling-thermal" (فاتورة استلام وتسليم حرارية).
    nameAr: "إيصال حراري مفصّل",
    nameEn: "Detailed thermal receipt",
    category: "thermal",
    paperSize: "80mm",
    supportedPaperProfiles: ["thermal-80", "thermal-58"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderThermalMillingTemplate,
);

registerTemplate(
  {
    id: "thermal",
    nameAr: "إيصال حراري مختصر",
    nameEn: "Compact thermal receipt",
    category: "thermal",
    paperSize: "80mm",
    supportedPaperProfiles: ["thermal-80", "thermal-58"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderThermalTemplate,
);

registerTemplate(
  {
    id: "thermal-qr",
    nameAr: "إيصال حراري إلكتروني",
    nameEn: "Electronic thermal receipt",
    category: "thermal",
    paperSize: "80mm",
    supportedPaperProfiles: ["thermal-80", "thermal-58"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderThermalQrTemplate,
);

registerTemplate(
  {
    id: "milling-clean",
    nameAr: "فاتورة مبسطة",
    nameEn: "Simple invoice",
    category: "standard",
    paperSize: "A4",
    supportedPaperProfiles: ["a4", "a5"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderMillingCleanTemplate,
);

registerTemplate(
  {
    id: "milling-thermal",
    // ملاحظة: "milling-thermal" يختلف عن "thermal-milling":
    // هذا «فاتورة استلام وتسليم حرارية»، وذاك «إيصال حراري مفصّل» العام.
    nameAr: "فاتورة استلام وتسليم حرارية",
    nameEn: "Thermal receiving & delivery invoice",
    category: "thermal",
    paperSize: "80mm",
    supportedPaperProfiles: ["thermal-80", "thermal-58"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderMillingThermalTemplate,
);

registerTemplate(
  {
    id: "milling-master",
    nameAr: "فاتورة استلام وتسليم رسمية",
    nameEn: "Receiving & delivery invoice (A4)",
    category: "standard",
    paperSize: "A4",
    supportedPaperProfiles: ["a4", "a5"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderMillingMasterTemplate,
);

registerTemplate(
  {
    id: "standard",
    nameAr: "فاتورة قياسية",
    nameEn: "Standard invoice",
    category: "standard",
    paperSize: "A4",
    supportedPaperProfiles: ["a4", "a5"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderStandardTemplate,
);

registerTemplate(
  {
    id: "elegant",
    nameAr: "فاتورة مميزة",
    nameEn: "Premium invoice",
    category: "standard",
    paperSize: "A4",
    supportedPaperProfiles: ["a4", "a5"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  renderElegantTemplate,
);

registerTemplate(
  {
    id: "formal",
    nameAr: "فاتورة رسمية",
    nameEn: "Formal invoice",
    category: "standard",
    paperSize: "A4",
    supportedPaperProfiles: ["a4", "a5"],
    supportedDocTypes: ALL_SUPPORTED_DOC_TYPES,
  },
  (doc, labels, rtl, options) => renderFormalTemplate(doc, labels, rtl, options),
);

/**
 * Render document HTML string given document type, template ID, and customization options
 */
export function renderDocumentHTML(
  doc: UnifiedDocumentData,
  templateId?: InvoiceTemplateId,
  labels?: Partial<InvoiceLabels>,
  rtl = true,
  options?: CustomFieldOptions,
  paperProfileId?: PaperProfileId,
): string {
  const settings = getPrintSettings();
  const effectiveTemplateId =
    templateId ||
    (doc.docType === "inventory_document"
      ? settings.defaultInventoryTemplate
      : settings.defaultCustomerTemplate);

  const mergedLabels: InvoiceLabels = {
    invoice: rtl ? "فاتورة مبيعات" : "Invoice",
    date: rtl ? "التاريخ" : "Date",
    billTo: rtl ? "العميل" : "Bill To",
    warehouse: rtl ? "المستودع" : "Warehouse",
    payment: rtl ? "طريقة الدفع" : "Payment Method",
    status: rtl ? "الحالة" : "Status",
    product: rtl ? "المنتج" : "Product",
    qty: rtl ? "الكمية" : "Qty",
    price: rtl ? "السعر" : "Price",
    total: rtl ? "الإجمالي" : "Total",
    subtotal: rtl ? "المجموع الفرعي" : "Subtotal",
    tax: rtl ? "الضريبة" : "Tax",
    discount: rtl ? "الخصم" : "Discount",
    grandTotal: rtl ? "الإجمالي النهائي" : "Grand Total",
    paid: rtl ? "المدفوع" : "Paid",
    balance: rtl ? "المتبقي" : "Balance",
    thanks: rtl ? "شكرًا لتعاملكم معنا" : "Thank you for your business",
    poweredBy: "",
    ...labels,
  };

  // Precedence: legacy settings (defaults) → document snapshot → explicit
  // caller options. The caller must always win, otherwise a preview that
  // disables the footer cannot honour its own request.
  const profile = resolvePrintProfile(
    doc.docType || "customer_invoice",
    effectiveTemplateId,
    paperProfileId,
  );

  const fallbackAccent =
    profile.templateId === "elegant" ? settings.luxuryAccentColor : settings.standardAccentColor;

  const mergedOptions: CustomFieldOptions = {
    ...settings,
    ...doc.options,
    ...options,
    ...(options?.accentColor
      ? { accentColor: options.accentColor }
      : fallbackAccent
        ? { accentColor: fallbackAccent }
        : {}),
  };

  const renderer = getTemplateRenderer(profile.templateId, doc.docType);
  const html = renderer(doc, mergedLabels, rtl, {
    ...mergedOptions,
    paperProfileId: profile.paperProfileId,
  } as any);
  return html
    .replace(
      "</head>",
      `<style data-print-profile="${profile.paperProfileId}">${paperCss(PAPER_PROFILES[profile.paperProfileId])}</style></head>`,
    )
    .replace(/\s+onload="[^"]*"/gi, "");
}

/**
 * Backward compatible renderInvoiceHTML
 */
function renderInvoiceHTML(
  firstArg: InvoiceTemplateId | UnifiedDocumentData,
  secondArg?: UnifiedDocumentData | InvoiceTemplateId,
  labels?: Partial<InvoiceLabels>,
  rtl = true,
  options?: CustomFieldOptions,
): string {
  if (typeof firstArg === "string") {
    // Legacy signature: renderInvoiceHTML(templateId, doc, labels, rtl)
    const templateId = firstArg;
    const doc = secondArg as UnifiedDocumentData;
    return renderDocumentHTML(doc, templateId, labels, rtl, options);
  } else {
    // New signature: renderInvoiceHTML(doc, templateId, labels, rtl, options)
    const doc = firstArg;
    const templateId = secondArg as InvoiceTemplateId;
    return renderDocumentHTML(doc, templateId, labels, rtl, options);
  }
}

/**
 * Dispatch a single document print task via a hidden iframe
 */
function printDocument(
  doc: UnifiedDocumentData,
  templateId?: InvoiceTemplateId,
  labels?: Partial<InvoiceLabels>,
  rtl = true,
  options?: CustomFieldOptions,
  paperProfileId?: PaperProfileId,
): void {
  // Respect the global "no printing" mode unless the caller forces a print
  const settings = getPrintSettings();
  if (settings.printMode === "off") {
    return;
  }

  const html = renderDocumentHTML(doc, templateId, labels, rtl, options, paperProfileId);
  openPrintWindow(html);
}

/**
 * Multi-Document Print Job Manager:
 * Print multiple documents sequentially (e.g. Customer Invoice + Inventory Document)
 */
function printJob(items: PrintJobItem[], labels?: Partial<InvoiceLabels>, rtl = true): void {
  if (!items || items.length === 0) return;

  const settings = getPrintSettings();
  if (settings.printMode === "off") return;

  // Honour the per-document auto-print switches so the print job matches the
  // configured architecture (customer invoice and/or inventory document).
  const allowed = items.filter((item) => {
    const isInventory = item.doc.docType === "inventory_document";
    return isInventory ? settings.autoPrintInventoryDocument : settings.autoPrintCustomerInvoice;
  });

  if (allowed.length === 0) return;

  allowed.forEach((item, index) => {
    setTimeout(() => {
      printDocument(item.doc, item.templateId, labels, rtl);
    }, index * 1000);
  });
}
