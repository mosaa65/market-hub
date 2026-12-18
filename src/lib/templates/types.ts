import { toSystemDigits } from "@/lib/format-preferences";
import type { PaperProfileId } from "./paper-profiles";

export type DocumentType =
  | "customer_invoice" // فاتورة العميل
  | "inventory_document" // مستند حركة المخزون
  | "purchase_invoice" // فاتورة الشراء
  | "sales_return" // مردود المبيعات
  | "purchase_return" // مردود المشتريات
  | "stock_transfer" // تحويل مخزني
  | "stock_receipt" // إذن استلام مخزني
  | "stock_issue" // إذن صرف مخزني
  | "payment_receipt" // سند قبض/صرف
  | "quotation" // عرض سعر
  | "delivery_note" // إذن تسليم
  | "mill_document" // فاتورة استلام / طحن أمانات
  | "daily_ticket" // تذكرة يومية
  | string;

export type PaperSize = "80mm" | "58mm" | "A4" | "A5";

export type InvoiceTemplateId =
  "thermal" | "standard" | "elegant" | "unified-modern" | "formal" | string;

export interface DocumentLine {
  product: string;
  qty: number;
  unit?: string;
  code?: string; // SKU / Barcode
  price?: number;
  total?: number;
  discount?: number;
  tax?: number;
  note?: string;
  previousQty?: number; // الكمية السابقة قبل التسليم
  remainingQty?: number; // الكمية المتبقية بعد التسليم
  previousKg?: number;
  remainingKg?: number;
  currentKg?: number;
}

export interface CompanyDetails {
  name?: string;
  arabicName?: string;
  englishName?: string;
  legalName?: string;
  address?: string;
  phone?: string;
  contacts?: string[];
  vat?: string;
  logo?: string;
  email?: string;
  website?: string;
  logoUrl?: string;
}

export interface CustomFieldOptions {
  showLogo?: boolean;
  showCompanyInfo?: boolean;
  showCustomerInfo?: boolean;
  showDocNumberDate?: boolean;
  showMovementInfo?: boolean;
  showFinancialDetails?: boolean;
  showPaymentInfo?: boolean;
  showNotes?: boolean;
  showSignatures?: boolean;
  showFooter?: boolean;
  showBarcode?: boolean;
  showQrCode?: boolean;
  accentColor?: string; // لون القالب المخصص اختياري
  paperProfileId?: string;
  paperSize?: string;
  /** بيانات الشركة الصريحة عند الطباعة من سياق لا يملك profile مخزّناً. */
  company?: Partial<CompanyDetails>;
}

export type LooseCustomFieldOptions = CustomFieldOptions & Record<string, unknown>;

export interface UnifiedDocumentData {
  docType?: DocumentType;
  /** المعرّف الداخلي للمستند في قاعدة البيانات (للاستخدام في QR والتحقق) */
  id?: string;
  title: string;
  number: string;
  relatedRef?: string; // رقم الفاتورة أو العملية المرتبطة
  date: string;
  dueDate?: string;
  /** رقم النسخة (revision_count) — يطبع بجوار رقم المستند عند > 1. */
  revision?: number | null;

  // Party & Customer Details
  partyLabel?: string;
  partyName?: string;
  partyPhone?: string;
  partyVat?: string;
  partyAddress?: string;

  // Inventory & Warehouse Specific
  movementType?: string; // نوع الحركة (مثال: صرف مبيعات، تسوية مخزنية، تحويل)
  warehouse?: string; // المستودع المصدر/الرئيسي
  destinationWarehouse?: string; // المستودع الوجهة في حالة التحويل
  operatorName?: string; // اسم الموظف / المنفذ للحركة

  // Payment & Financials
  payment?: string;
  status?: string;
  subtotal?: number;
  tax?: number;
  discount?: number;
  total?: number;
  paid?: number;
  balance?: number;
  currency?: string;

  // Notes & Footer
  notes?: string;
  terms?: string;
  lines: DocumentLine[];
  company?: CompanyDetails;

  // Dynamic Field Customization Override
  options?: CustomFieldOptions;
}

// Backward compatibility alias
export type UnifiedInvoiceData = UnifiedDocumentData;
export type InvoiceLine = DocumentLine;

export interface InvoiceLabels {
  invoice: string;
  date: string;
  dueDate?: string;
  billTo: string;
  warehouse: string;
  destinationWarehouse?: string;
  operator?: string;
  movementType?: string;
  payment: string;
  status: string;
  product: string;
  code?: string;
  unit?: string;
  qty: string;
  price: string;
  total: string;
  subtotal: string;
  tax: string;
  discount: string;
  grandTotal: string;
  paid: string;
  balance: string;
  thanks: string;
  poweredBy: string;
  notes?: string;
  recipientSignature?: string;
  authorizedSignature?: string;
  warehouseKeeperSignature?: string;
}

export interface PrintTemplateMeta {
  id: InvoiceTemplateId;
  nameAr: string;
  nameEn: string;
  category: "thermal" | "standard" | "custom";
  /** Legacy metadata retained for persisted settings compatibility. */
  paperSize: PaperSize;
  supportedPaperProfiles: PaperProfileId[];
  supportedDocTypes?: DocumentType[];
}

export interface PrintProfile {
  documentType: DocumentType;
  templateId: InvoiceTemplateId;
  paperProfileId: PaperProfileId;
  options?: CustomFieldOptions;
}

/** الخيارات التي تمرّها كل قوالب الطباعة. */
export type TemplateRendererOptions = CustomFieldOptions & {
  /** بيانات الشركة من Company Profile (تتجاوز أي ثابت داخل القالب). */
  company?: import("@/lib/printing/company-profile").CompanyProfile;
  theme?: import("@/lib/printing/themes").PrintTheme;
};

export type TemplateRenderer = (
  doc: UnifiedDocumentData,
  labels: InvoiceLabels,
  rtl: boolean,
  options?: TemplateRendererOptions,
) => string;

export interface PrintSettings extends CustomFieldOptions {
  defaultCustomerTemplate: InvoiceTemplateId;
  defaultInventoryTemplate: InvoiceTemplateId;
  /** New profile defaults; paperSize remains legacy compatibility data. */
  defaultCustomerPaperProfile?: PaperProfileId;
  defaultInventoryPaperProfile?: PaperProfileId;
  paperSize: PaperSize;
  autoPrintCustomerInvoice: boolean;
  autoPrintInventoryDocument: boolean;
  printMode: "auto" | "ask" | "off";
  standardAccentColor?: string;
  luxuryAccentColor?: string;
}

export interface PrintJobItem {
  doc: UnifiedDocumentData;
  templateId?: InvoiceTemplateId;
}

// Branding is supplied by Company Profile. The old `brandingText` /
// `DEFAULT_BRANDING` pair was removed: it was dead configuration (always an
// empty string) that risked re-introducing a hard-coded product-owner name in
// printed documents. Company Profile (name, logo, footer) is the single source
// of identity — see src/lib/printing/company-profile.ts.
const DEFAULT_COMPANY_LOGO = "/vortex-erp-wordmark.png";

function getCompanyLogo(doc: UnifiedDocumentData): string {
  const logo = doc.company?.logo || (doc.company as Record<string, any>)?.logo_url;
  if (
    logo &&
    typeof logo === "string" &&
    logo.trim().length > 0 &&
    !logo.includes("inama-soft-logo.ico")
  ) {
    return logo.trim();
  }
  return DEFAULT_COMPANY_LOGO;
}

export function escapeHtml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/** Format money and quantities consistently with the POS digit preference. */
function formatPrintQuantity(value: number): string {
  const quantity = Number(value);
  const formatted = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 6,
    useGrouping: true,
  }).format(Number.isFinite(quantity) ? quantity : 0);
  return toSystemDigits(formatted.replace(/0+$/, "").replace(/[.,]$/, ""));
}

/** Remove a unit suffix from older invoice snapshots before rendering its dedicated unit column. */
export function productNameWithoutUnit(product: unknown, unit?: unknown): string {
  const name = String(product ?? "").trim();
  const label = String(unit ?? "").trim();
  if (!name || !label) return name;
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return name
    .replace(new RegExp(`\\s*\\(\\s*${escapedLabel}\\s*\\)$`, "i"), "")
    .replace(new RegExp(`\\s+${escapedLabel}$`, "i"), "")
    .trim();
}

export function formatMoney(n?: number, cur = ""): string {
  const value = Number(n ?? 0);
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
    useGrouping: true,
  }).format(Number.isFinite(value) ? value : 0);
  return `${cur ? `${cur} ` : ""}${toSystemDigits(formatted)}`;
}
