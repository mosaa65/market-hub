/**
 * Unified printing tests — profiles, themes, documents, company profile,
 * footer and legacy normalisation.
 *
 * Runs with: npx tsx src/lib/printing/__tests__/unified-printing.test.ts
 */

import { PRINT_PAPERS, paperCss, thermalPageSizeCss, type PrintPaperId } from "../paper";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PRINT_THEMES, normalizeTheme } from "../themes";
import { DOCUMENT_TYPES, getDocumentTypeMeta } from "../document-types";
import {
  normalizePrintSettings,
  DEFAULT_UNIFIED_PRINT_SETTINGS,
  PRINT_SETTINGS_KEY,
} from "../settings";
import { PRINT_ADAPTER_META, getRegisteredPrintAdapters } from "../adapters";
import { renderUnifiedDocument } from "../engine";
import { renderStandardTemplate } from "@/lib/templates/standard";
import { renderElegantTemplate } from "@/lib/templates/elegant";
import {
  renderThermalTemplate,
  renderThermalQrTemplate,
  renderThermalMillingTemplate,
  renderMillingCleanTemplate,
  renderMillingMasterTemplate,
  renderMillingThermalTemplate,
  renderVortexIdentityTemplate,
} from "@/lib/templates";
import { formatPrintedDateTime } from "@/lib/templates/unified-layout";
import { renderFormalTemplate } from "../formal";
import { sampleDocumentFor } from "../samples";
import {
  COMPANY_RIGHTS_TEXT,
  renderInvoiceRightsFooter,
  renderUniversalFooter,
  UNIVERSAL_FOOTER_CSS,
} from "../footer";
import { DEFAULT_COMPANY_PROFILE, type CompanyProfile } from "../company-profile";
import type { UnifiedDocumentData, InvoiceLabels } from "@/lib/templates";

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean) {
  if (condition) passed += 1;
  else failures.push(name);
}

/* ─────────────────────────── Profiles ─────────────────────────── */

check("A4 profile exists", PRINT_PAPERS.a4.widthMm === 210 && PRINT_PAPERS.a4.heightMm === 297);
check("A5 profile exists", PRINT_PAPERS.a5.widthMm === 148 && PRINT_PAPERS.a5.heightMm === 210);
check("Thermal 58mm exists", PRINT_PAPERS["thermal-58"].widthMm === 58);
check("Thermal 80mm exists", PRINT_PAPERS["thermal-80"].widthMm === 80);
check(
  "thermal profiles are flagged",
  PRINT_PAPERS["thermal-58"].thermal && PRINT_PAPERS["thermal-80"].thermal,
);

const portraitCss = paperCss(PRINT_PAPERS.a4, "portrait");
const landscapeCss = paperCss(PRINT_PAPERS.a4, "landscape");
check("portrait paper css uses width then height", portraitCss.includes("210mm 297mm"));
check("landscape paper css swaps dimensions", landscapeCss.includes("297mm 210mm"));
check(
  "thermal profile leaves page height for measured print setup",
  !paperCss(PRINT_PAPERS["thermal-80"]).includes("auto") &&
    paperCss(PRINT_PAPERS["thermal-58"]).includes("margin:0mm 0mm 0mm 0mm"),
);
check(
  "thermal page css uses valid measured dimensions",
  thermalPageSizeCss("thermal-58", 600) === "@page{size:58mm 162mm;margin:0mm;}" &&
    thermalPageSizeCss("thermal-80", 600) === "@page{size:80mm 162mm;margin:0mm;}",
);
check(
  "thermal paper css provides both current and legacy width variables",
  paperCss(PRINT_PAPERS["thermal-58"]).includes("--print-width:58mm") &&
    paperCss(PRINT_PAPERS["thermal-58"]).includes("--print-paper-width:58mm"),
);

/* ─────────────────────────── Themes ─────────────────────────── */

check("standard theme exists", PRINT_THEMES.standard.id === "standard");
check("luxury theme exists", PRINT_THEMES.luxury.id === "luxury");
check("formal theme exists", PRINT_THEMES.formal.id === "formal");
check("legacy 'elegant' normalises to luxury", normalizeTheme("elegant") === "luxury");
check("legacy 'premium' normalises to luxury", normalizeTheme("premium") === "luxury");
check("legacy 'normal' normalises to standard", normalizeTheme("normal") === "standard");
check("legacy 'standard' stays standard", normalizeTheme("standard") === "standard");
check("unknown theme falls back to standard", normalizeTheme("nonsense") === "standard");
check("undefined theme falls back to standard", normalizeTheme(undefined) === "standard");

/* ─────────────────────────── Settings / migration ─────────────────────────── */

check(
  "default settings are complete — printing off, barcode and QR off by default",
  DEFAULT_UNIFIED_PRINT_SETTINGS.behavior === "off" &&
    DEFAULT_UNIFIED_PRINT_SETTINGS.showBarcode === false &&
    DEFAULT_UNIFIED_PRINT_SETTINGS.showQrCode === false &&
    DEFAULT_UNIFIED_PRINT_SETTINGS.method === "browser" &&
    DEFAULT_UNIFIED_PRINT_SETTINGS.copies === 1,
);
check("settings key is the v2 store", PRINT_SETTINGS_KEY === "vortex_print_settings_v2");
check(
  "customer invoice defaults match the settings screen",
  DEFAULT_UNIFIED_PRINT_SETTINGS.overrides.customer_invoice?.templateId === "thermal-milling" &&
    DEFAULT_UNIFIED_PRINT_SETTINGS.overrides.customer_invoice?.paperId === "thermal-80" &&
    DEFAULT_UNIFIED_PRINT_SETTINGS.overrides.customer_invoice?.method === "thermal",
);

const fromLegacyAuto = normalizePrintSettings({ printMode: "auto" } as never);
check("legacy printMode 'auto' migrates to direct", fromLegacyAuto.behavior === "direct");
const fromLegacyOff = normalizePrintSettings({ printMode: "off" } as never);
check("legacy printMode 'off' migrates to off", fromLegacyOff.behavior === "off");
const fromLegacyAsk = normalizePrintSettings({ printMode: "ask" } as never);
check("legacy printMode 'ask' migrates to ask", fromLegacyAsk.behavior === "ask");
check(
  "legacy paperSize 58mm migrates to thermal-58",
  normalizePrintSettings({ paperSize: "58mm" } as never).paperId === "thermal-58",
);
check(
  "legacy paperSize A4 migrates to a4",
  normalizePrintSettings({ paperSize: "A4" } as never).paperId === "a4",
);
check("copies are clamped to >= 1", normalizePrintSettings({ copies: 0 }).copies === 1);
check("copies are clamped to <= 20", normalizePrintSettings({ copies: 99 }).copies === 20);
check("NaN copies fall back to 1", normalizePrintSettings({ copies: Number.NaN }).copies === 1);
check(
  "legacy overrides survive normalisation",
  (
    normalizePrintSettings({
      overrides: { customer_invoice: { theme: "elegant" } },
    } as never).overrides.customer_invoice as { theme?: string } | undefined
  )?.theme === "elegant",
);

/* ─────────────────────────── Adapters ─────────────────────────── */

check("browser adapter declared", PRINT_ADAPTER_META.browser.capabilities.supportsPreview);
check(
  "pdf adapter does not claim copies",
  PRINT_ADAPTER_META.pdf.capabilities.supportsCopies === false,
);
check(
  "thermal adapter does not claim direct output",
  PRINT_ADAPTER_META.thermal.capabilities.supportsDirectOutput === false,
);
check("all three adapters are registered", getRegisteredPrintAdapters().length === 3);

/* ─────────────────────────── Document types ─────────────────────────── */

const REQUIRED_DOCS = [
  "customer_invoice",
  "purchase_invoice",
  "sales_return",
  "purchase_return",
  "payment_receipt",
  "customer_statement",
  "supplier_statement",
  "stock_transfer",
  "inventory_document",
  "report",
  "mill_document",
  "daily_ticket",
  "audit_record",
];
for (const id of REQUIRED_DOCS) {
  check(
    `document type registered: ${id}`,
    DOCUMENT_TYPES.some((d) => d.id === id),
  );
}
check(
  "every document type has Arabic + English names",
  DOCUMENT_TYPES.every((d) => d.nameAr.trim() && d.nameEn.trim()),
);
check(
  "unknown document type falls back safely",
  getDocumentTypeMeta("nope" as never).nameEn === "Document",
);

/* ─────────────────────────── Documents render ─────────────────────────── */

const COMPANY: CompanyProfile = {
  name: "شركة الاختبار",
  contacts: ["770000001"],
  address: "صنعاء",
  email: "test@example.com",
  logoUrl: "/inama-soft-logo.ico",
};

const LABELS: InvoiceLabels = {
  invoice: "مستند",
  date: "التاريخ",
  billTo: "الطرف",
  warehouse: "المستودع",
  payment: "الدفع",
  status: "الحالة",
  product: "الصنف",
  qty: "الكمية",
  price: "السعر",
  total: "الإجمالي",
  subtotal: "المجموع",
  tax: "الضريبة",
  discount: "الخصم",
  grandTotal: "الإجمالي النهائي",
  paid: "المدفوع",
  balance: "المتبقي",
  thanks: "شكرًا",
  poweredBy: "",
};

function docFor(docType: UnifiedDocumentData["docType"]): UnifiedDocumentData {
  return {
    docType,
    title: "مستند اختبار",
    number: "T-001",
    date: "2026-10-04",
    partyName: "عميل الاختبار",
    warehouse: "المستودع الرئيسي",
    payment: "نقداً",
    status: "مدفوعة",
    lines: [
      { product: "صنف أول", qty: 2, unit: "حبة", price: 50, total: 100, code: "P1" },
      {
        product: "صنف ثانٍ طويل الاسم جدًا لاختبار الالتفاف",
        qty: 3,
        unit: "كرتون",
        price: 25,
        total: 75,
      },
    ],
    subtotal: 175,
    tax: 10,
    discount: 5,
    total: 180,
    paid: 180,
    balance: 0,
    currency: "ر.ي",
    company: { name: COMPANY.name, phone: COMPANY.contacts[0], logo: COMPANY.logoUrl },
  };
}

for (const type of [
  "customer_invoice",
  "purchase_invoice",
  "sales_return",
  "payment_receipt",
] as const) {
  const html = renderStandardTemplate(docFor(type), LABELS, true, { company: COMPANY });
  check(`standard renders ${type}`, html.includes("<!doctype html>") && html.includes("T-001"));
}

const longDoc = docFor("customer_invoice");
longDoc.lines = Array.from({ length: 40 }, (_, i) => ({
  product: `صنف رقم ${i + 1} باسم طويل نسبيًا`,
  qty: 1,
  price: 10,
  total: 10,
}));
const manyLinesHtml = renderStandardTemplate(longDoc, LABELS, true, { company: COMPANY });
check("many lines render without truncation", (manyLinesHtml.match(/<tr>/g) ?? []).length >= 40);
check(
  "long invoice includes a line items summary row",
  manyLinesHtml.includes('class="items-summary-row"'),
);
const fiftyLinesDoc = docFor("customer_invoice");
fiftyLinesDoc.lines = Array.from({ length: 50 }, (_, index) => ({
  product: `Product ${index + 1}`,
  qty: 1,
  unit: "each",
  price: 10,
  total: 10,
}));
const fiftyLinesHtml = renderStandardTemplate(fiftyLinesDoc, LABELS, true, { company: COMPANY });
check("50 lines and one summary row render", (fiftyLinesHtml.match(/<tr>/g) ?? []).length === 51);
check(
  "50 line summary quantity and amount are aggregated",
  fiftyLinesHtml.includes("50 each") && fiftyLinesHtml.includes("500"),
);
const fiftyOneLinesDoc = {
  ...fiftyLinesDoc,
  lines: [
    ...fiftyLinesDoc.lines,
    { product: "Product 51", qty: 1, unit: "each", price: 10, total: 10 },
  ],
};
const fiftyOneLinesHtml = renderStandardTemplate(fiftyOneLinesDoc, LABELS, true, {
  company: COMPANY,
});
check(
  "51 line document keeps all rows and summary",
  (fiftyOneLinesHtml.match(/<tr>/g) ?? []).length === 52,
);
check(
  "printed date uses Latin digits and 24-hour Aden time",
  formatPrintedDateTime("2026-10-20T13:05:00.000Z") === "20/10/2026 16:05",
);
/* Standard and luxury must share one layout — only colours differ. */
const stdHtml = renderStandardTemplate(docFor("customer_invoice"), LABELS, true, {
  company: COMPANY,
});
const luxHtml = renderElegantTemplate(docFor("customer_invoice"), LABELS, true, {
  company: COMPANY,
  showQrCode: true,
});
check(
  "standard and luxury share the same page container",
  stdHtml.includes('class="page-container"') && luxHtml.includes('class="page-container"'),
);
check(
  "standard and luxury share the same items table",
  stdHtml.includes('class="items-table"') && luxHtml.includes('class="items-table"'),
);
check(
  "standard and luxury differ only by theme tokens",
  stdHtml.includes(PRINT_THEMES.standard.accent) && luxHtml.includes(PRINT_THEMES.luxury.accent),
);
check("standard does not contain the luxury accent", !stdHtml.includes(PRINT_THEMES.luxury.accent));

/* RTL / LTR */
const ltrHtml = renderStandardTemplate(docFor("customer_invoice"), LABELS, false, {
  company: COMPANY,
});
check("RTL document declares rtl", stdHtml.includes('dir="rtl"'));
check("LTR document declares ltr", ltrHtml.includes('dir="ltr"'));

/* Formal */
const formalHtml = renderFormalTemplate(
  docFor("customer_invoice"),
  LABELS,
  true,
  { showFooter: true },
  COMPANY,
);
check(
  "formal template renders",
  formalHtml.includes("<!doctype html>") && formalHtml.includes("T-001"),
);

const millingThermalDoc = {
  ...docFor("mill_document"),
  notes: "MILLING_NOTE_SHOULD_BE_TOGGLED",
  company: { name: "شركة الطباعة", arabicName: "شركة الطباعة", logo: "/company-logo.png" },
  options: { showNotes: true, showLogo: true, showBarcode: true, showQrCode: true },
};
const millingThermalVisible = renderMillingThermalTemplate(millingThermalDoc, LABELS, true, {
  showNotes: true,
  showLogo: true,
  showBarcode: true,
  showQrCode: true,
});
check(
  "milling thermal honors showLogo when a real logo is provided",
  millingThermalVisible.includes('class="mt-logo"') &&
    millingThermalVisible.includes("/company-logo.png"),
);
check("milling thermal honors showBarcode", millingThermalVisible.includes('aria-label="'));
check(
  "milling thermal honors showQrCode",
  millingThermalVisible.includes('shape-rendering="crispEdges"'),
);
check(
  "milling thermal shows notes when enabled",
  millingThermalVisible.includes("MILLING_NOTE_SHOULD_BE_TOGGLED"),
);

const millingThermalHidden = renderMillingThermalTemplate(millingThermalDoc, LABELS, true, {
  showNotes: false,
  showLogo: false,
  showBarcode: false,
  showQrCode: false,
});
check(
  "milling thermal hides notes when disabled",
  !millingThermalHidden.includes("MILLING_NOTE_SHOULD_BE_TOGGLED"),
);
check(
  "milling thermal hides logo when disabled",
  !millingThermalHidden.includes('class="mt-logo"'),
);
check(
  "milling thermal hides barcode when disabled",
  !millingThermalHidden.includes('<div class="code-wrap">'),
);
check(
  "milling thermal hides QR when disabled",
  !millingThermalHidden.includes('shape-rendering="crispEdges"'),
);

const millingThermalNoCompany = renderMillingThermalTemplate(
  docFor("mill_document"),
  LABELS,
  true,
  { showCompanyInfo: true },
);
check(
  "milling thermal does not invent a company name or address",
  !millingThermalNoCompany.includes("المطحنة الحديثة") &&
    !millingThermalNoCompany.includes("المركز الرئيسي"),
);

const referenceMillingReceipt = renderMillingThermalTemplate(
  {
    ...docFor("mill_document"),
    number: "MT-202610-0003",
    relatedRef: "فاتورة رسمية INV-2026-10-0013",
    date: "2026-10-29T05:34:00.000Z",
    partyName: "فيصل الجماعي",
    partyPhone: "+967772217218",
    notes: "ملاحظة اختبارية مخفية",
    lines: [
      {
        product: "حبوب مستلمة: حبوب بر سمراء كيلو جرام",
        qty: 200,
        unit: "كيس",
        price: 0,
        total: 0,
        remainingKg: 5000,
        note: "تفاصيل داخلية مخفية",
      },
    ],
  },
  LABELS,
  true,
  { showLogo: false, showNotes: false, showBarcode: true, showQrCode: false },
);
check(
  "reference receipt has the dedicated grain section",
  referenceMillingReceipt.includes('class="mt mt-intake"') &&
    referenceMillingReceipt.includes("الحبوب المستلمة"),
);
check("reference receipt shows the custody badge", referenceMillingReceipt.includes("حبوب العميل"));
check(
  "reference receipt includes the ticket and linked invoice numbers",
  referenceMillingReceipt.includes("MT-202610-0003") &&
    referenceMillingReceipt.includes("INV-2026-10-0013"),
);
check(
  "reference receipt includes customer and phone metadata",
  referenceMillingReceipt.includes("فيصل الجماعي") &&
    referenceMillingReceipt.includes("+967772217218"),
);
check(
  "reference receipt displays a unitless count and net weight",
  referenceMillingReceipt.includes("العدد") &&
    referenceMillingReceipt.includes(">200") &&
    !referenceMillingReceipt.includes("200 كيس") &&
    referenceMillingReceipt.includes("5,000 كجم"),
);
const referenceOrder = [
  "<span>رقم المستند</span>",
  "<span>فاتورة الأجور</span>",
  "<span>التاريخ</span>",
  "<span>العميل</span>",
  "الحبوب المستلمة</h2>",
  "حبوب بر سمراء",
  "<span>العدد</span>",
  "<span>الوزن الصافي</span>",
];
check(
  "reference receipt fields follow the reference visual order",
  referenceOrder.every(
    (label, index) =>
      index === 0 ||
      referenceMillingReceipt.indexOf(label) >
        referenceMillingReceipt.indexOf(referenceOrder[index - 1]),
  ),
);
check(
  "reference receipt hides disabled notes",
  !referenceMillingReceipt.includes("ملاحظة اختبارية مخفية") &&
    !referenceMillingReceipt.includes("تفاصيل داخلية مخفية"),
);
check(
  "reference receipt keeps barcode option and avoids automatic print",
  referenceMillingReceipt.includes('aria-label="MT-202610-0003"') &&
    !referenceMillingReceipt.includes("onload="),
);

const referenceMillingQr = renderMillingThermalTemplate(
  {
    ...docFor("mill_document"),
    number: "MT-202610-0003",
    lines: [{ product: "حبوب مستلمة: قمح", qty: 1, unit: "كيس", remainingKg: 25 }],
  },
  LABELS,
  true,
  { showBarcode: false, showQrCode: true },
);
check(
  "reference receipt can show QR without barcode",
  referenceMillingQr.includes('shape-rendering="crispEdges"') &&
    !referenceMillingQr.includes('aria-label="MT-202610-0003"'),
);

const engineMillingReceipt = renderUnifiedDocument({
  doc: {
    ...docFor("mill_document"),
    number: "MT-202610-0003",
    lines: [{ product: "حبوب مستلمة: قمح", qty: 200, unit: "كيس", remainingKg: 5000 }],
  },
  documentType: "mill_document",
  templateId: "milling-thermal",
  paperId: "thermal-58",
  rtl: true,
});
check(
  "unified engine routes milling intake to the reference receipt layout",
  engineMillingReceipt.includes('class="mt mt-intake"'),
);
check(
  "unified engine applies 58mm width to the milling receipt",
  engineMillingReceipt.includes("--print-paper-width:58mm"),
);

const milledStageHtml = renderMillingThermalTemplate(
  {
    ...docFor("mill_document"),
    lines: [
      { product: "حبوب مستلمة: قمح", qty: 2, unit: "كيس", remainingKg: 100 },
      {
        product: "ناتج طحن: دقيق",
        qty: 2,
        unit: "كيس",
        previousQty: 2,
        remainingQty: 2,
        currentKg: 90,
      },
    ],
  },
  LABELS,
  true,
);
check(
  "milled-stage output lines retain their detailed template",
  !milledStageHtml.includes('class="mt mt-intake"') &&
    milledStageHtml.includes("نواتج الطحن") &&
    milledStageHtml.includes("دقيق"),
);

const deliveryReceiptDoc = {
  ...docFor("delivery_note"),
  title: "سند تسليم الحبوب ونواتج الطحن",
  status: "تم التسليم",
  lines: [
    {
      product: "دقيق بر",
      qty: 12,
      unit: "",
      price: 0,
      total: 0,
      previousQty: 40,
      remainingQty: 28,
      previousKg: 2000,
      remainingKg: 1400,
      currentKg: 600,
    },
  ],
};
const deliveryThermalHtml = renderMillingThermalTemplate(deliveryReceiptDoc, LABELS, true);
const deliveryMasterHtml = renderMillingMasterTemplate(deliveryReceiptDoc, LABELS, true);
check(
  "delivery thermal receipt omits previous and remaining balances",
  !deliveryThermalHtml.includes("السابق: 40") && !deliveryThermalHtml.includes("المتبقي: 28"),
);
check(
  "delivery thermal receipt avoids duplicated delivery badges and status lines",
  !deliveryThermalHtml.includes("تسليم للعميل") &&
    !deliveryThermalHtml.includes('class="mt-chip"') &&
    !deliveryThermalHtml.includes('<div class="mt-subline">تم التسليم</div>') &&
    deliveryThermalHtml.includes("<span>العدد</span>") &&
    deliveryThermalHtml.includes("<span>الوزن</span>"),
);
check(
  "delivery master receipt omits previous and remaining balance columns",
  !deliveryMasterHtml.includes("الرصيد السابق") &&
    !deliveryMasterHtml.includes("المتبقي بذمة المطحنة"),
);

const freshIntakeReceipt = renderMillingThermalTemplate(
  {
    ...docFor("mill_document"),
    title: "سند استلام حبوب",
    status: "مستلم — بانتظار الطحن",
    lines: [
      {
        product: "حبوب مستلمة: قمح",
        qty: 10,
        bags: 10,
        kg: 250,
        bagSizeKg: 25,
        remainingQty: 10,
        price: 0,
        total: 0,
      },
    ],
  },
  LABELS,
  true,
);
check(
  "fresh intake receipt omits redundant unmilled count equal to received bags",
  !freshIntakeReceipt.includes("غير المطحون") &&
    freshIntakeReceipt.includes("حبوب العميل (أمانة) · مستلم — بانتظار الطحن"),
);

const partialIntakeReceipt = renderMillingThermalTemplate(
  {
    ...docFor("mill_document"),
    title: "سند استلام حبوب",
    lines: [
      {
        product: "حبوب مستلمة: قمح",
        qty: 10,
        bags: 10,
        kg: 250,
        bagSizeKg: 25,
        remainingQty: 4,
        price: 0,
        total: 0,
      },
    ],
  },
  LABELS,
  true,
);
check(
  "partially milled intake receipt shows unmilled count in card footer",
  partialIntakeReceipt.includes('class="mt-card-foot"') &&
    partialIntakeReceipt.includes("غير المطحون") &&
    partialIntakeReceipt.includes("<b>4</b>"),
);

const settingsMillingSampleHtml = renderUnifiedDocument({
  doc: sampleDocumentFor("mill_document"),
  documentType: "mill_document",
  templateId: "milling-thermal",
  paperId: "thermal-80",
  method: "thermal",
  rtl: true,
});
check(
  "settings preview sample renders the milling receipt instead of throwing",
  settingsMillingSampleHtml.includes('class="mt mt-') &&
    settingsMillingSampleHtml.includes("مزارع الخير والبركة"),
);

const salesUsingMillingTemplate = renderUnifiedDocument({
  doc: sampleDocumentFor("customer_invoice"),
  documentType: "customer_invoice",
  templateId: "milling-thermal",
  paperId: "thermal-80",
  method: "thermal",
  rtl: true,
});
check(
  "sales preview honors the selected milling template layout",
  salesUsingMillingTemplate.includes('class="mt-item"') &&
    salesUsingMillingTemplate.includes("فاتورة مبيعات نقدية") &&
    salesUsingMillingTemplate.includes("طريقة الدفع") &&
    !salesUsingMillingTemplate.includes(".receipt-container") &&
    !salesUsingMillingTemplate.includes(".hairline-row"),
);

/* Engine — profiles & overrides */
const engineThermal = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  paperId: "thermal-58",
  theme: "standard",
});
check(
  "engine honours thermal-58 paper for current and legacy template variables",
  engineThermal.includes("--print-width:58mm") &&
    engineThermal.includes("--print-paper-width:58mm"),
);
check(
  "engine exposes selected thermal paper to the print window",
  engineThermal.includes('data-paper-id="thermal-58"'),
);

const engineLandscape = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  paperId: "a4",
  orientation: "landscape",
});
check("engine honours landscape orientation", engineLandscape.includes("297mm 210mm"));

const engineOverride = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  settings: {
    ...DEFAULT_UNIFIED_PRINT_SETTINGS,
    paperId: "a4",
    overrides: { customer_invoice: { paperId: "thermal-80" } },
  },
});
check(
  "per-document override beats the global default",
  engineOverride.includes("--print-width:80mm"),
);

const engineFormal = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  theme: "formal",
});
check("engine routes formal theme to the formal template", engineFormal.includes("A4 portrait"));

/* ─────────────────────────── Company Profile ─────────────────────────── */

check(
  "default company profile does not invent platform identity or contacts",
  DEFAULT_COMPANY_PROFILE.name === "" &&
    DEFAULT_COMPANY_PROFILE.englishName === undefined &&
    DEFAULT_COMPANY_PROFILE.contacts.length === 0,
);

const footer = renderUniversalFooter(COMPANY, true);
check(
  "universal footer renders the company name from the profile",
  footer.includes("شركة الاختبار"),
);
check("universal footer renders the company contact number", footer.includes("770000001"));
check("universal footer renders the company address", footer.includes("صنعاء"));
check("universal footer is styled and present", footer.includes('class="universal-footer"'));
check("universal footer ships its own styles", UNIVERSAL_FOOTER_CSS.includes(".universal-footer"));

const noOwnerName = renderUniversalFooter(COMPANY, true);
check("footer never contains the former owner name", !noOwnerName.includes("موسى العواضي"));
check(
  "footer never carries the software credits line",
  !noOwnerName.includes("إنما سوفت") && !noOwnerName.includes("784795104"),
);

function rightsOccurrences(html: string): number {
  const text = html
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!COMPANY_RIGHTS_TEXT) return 0;
  return text.split(COMPANY_RIGHTS_TEXT).length - 1;
}

/*
 * قرار المالك (2026-10): حقوق المنفّذ تعود إلى نهاية كل فاتورة — سطر ثابت
 * صغير لا تتحكم فيه إعدادات المنشأة. الحارس هنا يعكس ذلك: كل قالب فاتورة
 * يجب أن يحمل سطر الحقوق، وأي قالب يفقده فشلٌ في الواجهة.
 */
const TEMPLATES_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates");
const INVOICE_TEMPLATES = [
  "standard.ts",
  "elegant.ts",
  "thermal.ts",
  "thermal-qr.ts",
  "thermal-milling.ts",
  "milling-clean.ts",
  "milling-master.ts",
  "unified-layout.ts",
];
const templatesUsingRightsHelper = INVOICE_TEMPLATES.filter((file) => {
  try {
    return readFileSync(join(TEMPLATES_DIR, file), "utf8").includes("COMPANY_RIGHTS_TEXT");
  } catch {
    // A renamed or removed template must not silently pass this guard.
    return true;
  }
});
// هوية التقارير 2027: لا يُطبع سطر حقوق المنفّذ على أي مستند.
check(
  "no invoice template prints the platform rights line",
  templatesUsingRightsHelper.length === 0,
);

check(
  "deprecated rights helper renders nothing",
  renderInvoiceRightsFooter() === "" && rightsOccurrences(renderInvoiceRightsFooter()) === 0,
);

/* Company data must come from Company Profile, not a template constant. */
const profileDrivenHtml = renderStandardTemplate(
  {
    ...docFor("customer_invoice"),
    company: { ...docFor("customer_invoice").company, name: "منشأة العميل الفعلية" },
  },
  LABELS,
  true,
  { company: COMPANY },
);
check(
  "template reads the company name from the profile",
  profileDrivenHtml.includes("منشأة العميل الفعلية"),
);
check(
  "template never falls back to a hard-coded company name",
  !profileDrivenHtml.includes("طاحونتي"),
);

/* Legacy footer settings cannot reintroduce fixed footer output. */
const FOOTER_MARKUP = '<footer class="universal-footer"';
for (const paperId of ["a4", "a5", "thermal-58", "thermal-80"] as PrintPaperId[]) {
  const html = renderUnifiedDocument({
    doc: docFor("customer_invoice"),
    documentType: "customer_invoice",
    rtl: true,
    paperId,
    settings: { ...DEFAULT_UNIFIED_PRINT_SETTINGS, footerEnabled: true, paperId },
  });
  check(`removed footer stays absent on ${paperId}`, !html.includes(FOOTER_MARKUP));
}

const footerOffHtml = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  settings: { ...DEFAULT_UNIFIED_PRINT_SETTINGS, footerEnabled: false },
});
check("legacy footer disabled remains absent", !footerOffHtml.includes(FOOTER_MARKUP));

const footerEnabledHtml = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  templateId: "standard",
  paperId: "a4",
  settings: { ...DEFAULT_UNIFIED_PRINT_SETTINGS, showFooter: true },
});
check(
  "footer switch enables footer markup",
  footerEnabledHtml.includes(FOOTER_MARKUP) &&
    footerEnabledHtml.includes("شركة الاختبار") &&
    footerEnabledHtml.includes("770000001"),
);

const hiddenFieldsHtml = renderUnifiedDocument({
  doc: {
    ...docFor("customer_invoice"),
    options: {
      showCompanyInfo: true,
      showCustomerInfo: true,
      showDocNumberDate: true,
      showFinancialDetails: true,
      showFooter: false,
    },
  },
  documentType: "customer_invoice",
  rtl: true,
  templateId: "standard",
  paperId: "a4",
  settings: {
    ...DEFAULT_UNIFIED_PRINT_SETTINGS,
    showCompanyInfo: false,
    showCustomerInfo: false,
    showDocNumberDate: false,
    showMovementInfo: false,
    showFinancialDetails: false,
    showPaymentInfo: false,
    showNotes: false,
  },
});
check(
  "disabled company fields are omitted",
  !hiddenFieldsHtml.includes('class="corporate-brand-name"'),
);
check(
  "disabled document number is omitted",
  !hiddenFieldsHtml.includes('class="invoice-document-number"'),
);
check(
  "disabled customer card is hidden",
  hiddenFieldsHtml.includes('class="party-info-compact-bar" style="display:none"'),
);
check("disabled totals are omitted", !hiddenFieldsHtml.includes('class="totals-card"'));
check(
  "invoice number has no hash prefix",
  !stdHtml.includes(`#${docFor("customer_invoice").number}`),
);

/* Multi-page layout is no longer constrained by a fixed footer. */
check(
  "universal footer adds no pagination styles",
  !UNIVERSAL_FOOTER_CSS.includes("position:fixed"),
);

/* ─────────────────────────── Color Customization Tests ─────────────────────────── */

const customColorStandardHtml = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  templateId: "standard",
  theme: "standard",
  paperId: "a4",
  accentColor: "#0f766e",
});
check(
  "custom accent color applies to standard template CSS",
  customColorStandardHtml.includes("--print-accent: #0f766e"),
);

const customColorLuxuryHtml = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  templateId: "elegant",
  theme: "luxury",
  paperId: "a5",
  accentColor: "#b45309",
});
check(
  "custom accent color applies to luxury template CSS",
  customColorLuxuryHtml.includes("--print-accent: #b45309"),
);

const settingsWithColors = {
  ...DEFAULT_UNIFIED_PRINT_SETTINGS,
  standardAccentColor: "#0284c7",
  luxuryAccentColor: "#831843",
};

const settingsColorStd = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  templateId: "standard",
  theme: "standard",
  settings: settingsWithColors,
});
check(
  "settings standardAccentColor propagates to standard template",
  settingsColorStd.includes("--print-accent: #0284c7"),
);

const settingsColorLux = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  templateId: "elegant",
  theme: "luxury",
  settings: settingsWithColors,
});
check(
  "settings luxuryAccentColor propagates to luxury template",
  settingsColorLux.includes("--print-accent: #831843"),
);

/* A5 layout adjustments */
const a5LayoutHtml = renderUnifiedDocument({
  doc: docFor("customer_invoice"),
  documentType: "customer_invoice",
  rtl: true,
  paperId: "a5",
  templateId: "standard",
});
check("A5 paper profile applies A5 container min-height", a5LayoutHtml.includes("170mm"));

/* ── Invoice Redesign & Architectural Audit Tests ── */
/* ── Invoice Redesign & Architectural Audit Tests ── */
check(
  "luxury template has 3-zone balanced header",
  luxHtml.includes('class="luxury-header-wrap"') && luxHtml.includes('class="luxury-header-grid"'),
);
check(
  "luxury template has dedicated QR box in metadata corner",
  luxHtml.includes('class="luxury-qr-box"'),
);
check(
  "luxury template does not have fake simulated signature svgs",
  !luxHtml.includes("M10 32 C 30 10"),
);
check("luxury template hides signatures by default", !luxHtml.includes('class="stamp-box-area"'));
const signaturesEnabledHtml = renderUnifiedDocument({
  doc: { ...docFor("customer_invoice"), options: { showSignatures: true } },
  documentType: "customer_invoice",
  rtl: true,
  paperId: "a4",
  templateId: "elegant",
  theme: "luxury",
});
check(
  "luxury template shows signatures when explicitly enabled",
  signaturesEnabledHtml.includes('class="stamp-box-area"'),
);
check(
  "standard template has compact high-density party ribbon",
  stdHtml.includes('class="party-info-compact-bar"'),
);
check(
  "standard template is structurally distinct from luxury",
  !stdHtml.includes('<header class="luxury-header-wrap">') &&
    stdHtml.includes('<header class="corporate-header-wrap">'),
);
/* القالب القياسي لا يطبع فوتر الموحّد أصلاً — فوتره خاص به بلا صنف footer-contact.
   القالب الموحّد (stdHtml من unified) يطبع بيانات المنشأة فقط عند showFooter. */
/* فوتر الموحّد نفسه لا يستخدم صنف footer-contact — إنما داخل CSS المشترك فقط. */
check("document output omits hard-coded platform support contacts", !stdHtml.includes("779099272"));
check("unified invoice carries no platform rights line", rightsOccurrences(stdHtml) === 0);

const invoiceTemplateOutputs = [
  renderUnifiedDocument({ doc: docFor("customer_invoice"), templateId: "standard", paperId: "a4" }),
  renderFormalTemplate(docFor("customer_invoice"), LABELS, true),
  renderThermalTemplate(docFor("customer_invoice"), LABELS, true),
  renderThermalQrTemplate(docFor("customer_invoice"), LABELS, true),
  renderThermalMillingTemplate(docFor("customer_invoice"), LABELS, true),
  renderMillingCleanTemplate(docFor("customer_invoice"), LABELS, true),
  renderMillingMasterTemplate(docFor("customer_invoice"), LABELS, true),
  renderMillingThermalTemplate(docFor("customer_invoice"), LABELS, true),
  renderVortexIdentityTemplate(docFor("customer_invoice"), LABELS, true),
];
check(
  "no invoice template (A4, A5 or thermal) prints the platform rights line",
  invoiceTemplateOutputs.every(
    (html) => rightsOccurrences(html) === 0 && !html.includes("إنما سوفت"),
  ),
);
if (failures.length > 0) {
  throw new Error(`Unified printing tests failed:\n - ${failures.join("\n - ")}`);
}

console.log(`Unified printing tests passed: ${passed}`);
