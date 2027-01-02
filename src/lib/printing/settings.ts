import type { InvoiceTemplateId } from "@/lib/templates";
import type { PrintingDocumentType } from "./document-types";
import type { PrintOrientation, PrintPaperId } from "./paper";
import type { PrintTheme } from "./themes";

export type PrintBehavior = "ask" | "direct" | "off" | "default";
export type PrintMethod = "browser" | "pdf" | "thermal";

export interface DocumentPrintOverride {
  templateId?: InvoiceTemplateId;
  theme?: PrintTheme;
  paperId?: PrintPaperId;
  orientation?: PrintOrientation;
  copies?: number;
  method?: PrintMethod;
  behavior?: PrintBehavior;
  showBarcode?: boolean;
  showQrCode?: boolean;
  showSignatures?: boolean;
  accentColor?: string; // لون مخصص لهذا القسم إن وجد
}

export interface UnifiedPrintSettings {
  behavior: PrintBehavior;
  method: PrintMethod;
  preview: boolean;
  copies: number;
  paperId: PrintPaperId;
  orientation: PrintOrientation;
  theme: PrintTheme;
  footerEnabled: boolean;
  showBarcode: boolean;
  showQrCode: boolean;
  showSignatures: boolean;
  /** مفاتيح إظهار/إخفاء عناصر المستند — تُدار من تبويب «تخصيص الحقول». */
  showLogo: boolean;
  showCompanyInfo: boolean;
  showCustomerInfo: boolean;
  showDocNumberDate: boolean;
  showMovementInfo: boolean;
  showFinancialDetails: boolean;
  showPaymentInfo: boolean;
  showNotes: boolean;
  showFooter: boolean;
  /** فتح سند سريع بعد عمليات المطحنة لعرض تفاصيل العميل وأزرار الإرسال. */
  showQuickReceipt: boolean;
  standardAccentColor?: string; // لون القالب القياسي المؤسسي المخصص
  luxuryAccentColor?: string; // لون القالب التنفيذي الفاخر المخصص
  overrides: Partial<Record<PrintingDocumentType, DocumentPrintOverride>>;
}

export const PRINT_SETTINGS_KEY = "vortex_print_settings_v2";
const PRINT_DEFAULTS_VERSION_KEY = "vortex_print_defaults_version";
/*
 * الإصدار 5: قرار تشغيلي جديد — الطباعة اليدوية فقط: "السلوك الافتراضي متوقف"،
 * والباركود وQR مغلقان افتراضياً في كل المستندات، ويرفعها المستخدم نفسه إن أراد.
 *
 * الإصدار 6: هوية التقارير الموحدة — مستندات A4/A5 التي كانت على القالب
 * الافتراضي القديم «فاتورة مبسطة» (milling-clean) تنتقل إلى «هوية المنشأة
 * الموحدة» (vortex-identity). أي قالب اختاره المستخدم بنفسه يبقى كما هو.
 */
const PRINT_DEFAULTS_VERSION = "6";
const PREVIOUS_PAGE_DEFAULT_TEMPLATE = "milling-clean";
export const DEFAULT_PAGE_TEMPLATE = "vortex-identity";
const DEFAULT_DOCUMENT_OVERRIDES: UnifiedPrintSettings["overrides"] = {
  customer_invoice: {
    templateId: "thermal-milling",
    theme: "standard",
    paperId: "thermal-80",
    method: "thermal",
    behavior: "ask",
  },
  purchase_invoice: {
    templateId: "vortex-identity",
    theme: "standard",
    paperId: "a4",
    method: "browser",
    behavior: "ask",
  },
  delivery_note: {
    templateId: "milling-thermal",
    theme: "standard",
    paperId: "thermal-80",
    method: "thermal",
    behavior: "ask",
  },
  inventory_document: {
    templateId: "vortex-identity",
    theme: "standard",
    paperId: "a4",
    method: "browser",
    behavior: "ask",
  },
  sales_return: {
    templateId: "thermal-milling",
    theme: "standard",
    paperId: "thermal-80",
    method: "thermal",
    behavior: "ask",
  },
  payment_receipt: {
    templateId: "vortex-identity",
    theme: "standard",
    paperId: "a4",
    method: "browser",
    behavior: "ask",
  },
  mill_document: {
    templateId: "milling-thermal",
    theme: "standard",
    paperId: "thermal-80",
    method: "thermal",
    behavior: "off",
  },
  daily_ticket: {
    templateId: "milling-thermal",
    theme: "standard",
    paperId: "thermal-80",
    method: "thermal",
    behavior: "off",
  },
};

export const DEFAULT_UNIFIED_PRINT_SETTINGS: UnifiedPrintSettings = {
  /* الطباعة متوقعة افتراضياً في كل النظام — الطباعة تكون بطلب صريح من المستخدم. */
  behavior: "off",
  method: "browser",
  preview: true,
  copies: 1,
  paperId: "thermal-80",
  orientation: "portrait",
  theme: "standard",
  footerEnabled: false,
  /* الباركود وQR مغلقان افتراضياً — خيارات يمكن تفعيلها من إعدادات الطباعة. */
  showBarcode: false,
  showQrCode: false,
  showSignatures: false,
  showLogo: true,
  showCompanyInfo: true,
  showCustomerInfo: true,
  showDocNumberDate: true,
  showMovementInfo: true,
  showFinancialDetails: true,
  showPaymentInfo: true,
  showNotes: true,
  showFooter: false,
  showQuickReceipt: true,
  standardAccentColor: undefined, // يستخدم اللون الافتراضي الأزرق الملكي
  luxuryAccentColor: undefined, // يستخدم اللون الافتراضي الذهبي الفاخر
  overrides: DEFAULT_DOCUMENT_OVERRIDES,
};

function validCopies(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(20, Math.round(n))) : 1;
}

export function normalizePrintSettings(
  raw: Partial<UnifiedPrintSettings> | null | undefined,
): UnifiedPrintSettings {
  const legacy = raw as Partial<UnifiedPrintSettings> & {
    printMode?: string;
    defaultCustomerTemplate?: string;
    paperSize?: string;
  };
  const behavior: PrintBehavior =
    legacy.behavior ??
    (legacy.printMode === "auto" ? "direct" : legacy.printMode === "off" ? "off" : "ask");
  const paperId =
    legacy.paperId ??
    (legacy.paperSize === "58mm" ? "thermal-58" : legacy.paperSize === "A4" ? "a4" : "thermal-80");
  return {
    ...DEFAULT_UNIFIED_PRINT_SETTINGS,
    ...raw,
    overrides: Object.fromEntries(
      Object.entries({ ...DEFAULT_DOCUMENT_OVERRIDES, ...raw?.overrides }).map(([key, value]) => [
        key,
        { ...DEFAULT_DOCUMENT_OVERRIDES[key as PrintingDocumentType], ...value },
      ]),
    ) as UnifiedPrintSettings["overrides"],
    behavior,
    paperId,
    copies: validCopies(raw?.copies),
  };
}

export function getUnifiedPrintSettings(): UnifiedPrintSettings {
  if (typeof window === "undefined") return DEFAULT_UNIFIED_PRINT_SETTINGS;
  try {
    const raw = localStorage.getItem(PRINT_SETTINGS_KEY);
    const previousRaw = raw ?? localStorage.getItem("vortex_print_settings");
    if (!previousRaw) {
      localStorage.setItem(PRINT_DEFAULTS_VERSION_KEY, PRINT_DEFAULTS_VERSION);
      return normalizePrintSettings(null);
    }

    const previous = normalizePrintSettings(JSON.parse(previousRaw));
    if (localStorage.getItem(PRINT_DEFAULTS_VERSION_KEY) === PRINT_DEFAULTS_VERSION) {
      return previous;
    }

    // One-time migration: keep the operator's document layouts and other
    // preferences, while applying the new defaults — printing off by default,
    // barcode and QR off by default in every document.
    const next = normalizePrintSettings({
      ...previous,
      behavior: "off",
      preview: true,
      showBarcode: false,
      showQrCode: false,
      showQuickReceipt: true,
      overrides: Object.fromEntries(
        Object.entries(previous.overrides).map(([type, override]) => [
          type,
          {
            ...override,
            behavior: "off",
            showBarcode: false,
            showQrCode: false,
            templateId:
              override?.templateId === PREVIOUS_PAGE_DEFAULT_TEMPLATE
                ? DEFAULT_PAGE_TEMPLATE
                : override?.templateId,
          },
        ]),
      ) as UnifiedPrintSettings["overrides"],
    });
    localStorage.setItem(PRINT_SETTINGS_KEY, JSON.stringify(next));
    localStorage.setItem(PRINT_DEFAULTS_VERSION_KEY, PRINT_DEFAULTS_VERSION);

    // Keep legacy printing screens consistent with the same migration.
    const legacy = JSON.parse(localStorage.getItem("vortex_print_settings") ?? "null");
    if (legacy && typeof legacy === "object") {
      localStorage.setItem(
        "vortex_print_settings",
        JSON.stringify({
          ...legacy,
          autoPrintCustomerInvoice: false,
          showBarcode: false,
          showQrCode: false,
          printMode: "off",
        }),
      );
    }
    return next;
  } catch {
    return DEFAULT_UNIFIED_PRINT_SETTINGS;
  }
}

function saveUnifiedPrintSettings(patch: Partial<UnifiedPrintSettings>): UnifiedPrintSettings {
  const next = normalizePrintSettings({ ...getUnifiedPrintSettings(), ...patch });
  if (typeof window !== "undefined") {
    localStorage.setItem(PRINT_SETTINGS_KEY, JSON.stringify(next));
    localStorage.setItem(PRINT_DEFAULTS_VERSION_KEY, PRINT_DEFAULTS_VERSION);
  }
  return next;
}

/**
 * Persist the current user's device-level printing preference only after an
 * explicit save action. The settings store is intentionally local: printing
 * behavior belongs to the signed-in operator/device, not the whole company.
 */
export function commitPrintSettings(settings: UnifiedPrintSettings): UnifiedPrintSettings {
  const next = normalizePrintSettings(settings);
  if (typeof window !== "undefined") {
    localStorage.setItem(PRINT_SETTINGS_KEY, JSON.stringify(next));
    localStorage.setItem(PRINT_DEFAULTS_VERSION_KEY, PRINT_DEFAULTS_VERSION);
    localStorage.setItem("vortex_print_settings", JSON.stringify(next));
  }
  return next;
}
