import { COMMUNICATION_EVENT_TYPES, type CommunicationEventType, type MessageStyle } from "./types";
import type { CommunicationEventKey, CommunicationFieldKey } from "./event-registry";
import type { EventCommunicationConfig } from "./settings-v2";

export const COMMUNICATION_SETTINGS_STORAGE_KEY = "market-hub.communication-settings.v1";
export const COMMUNICATION_SETTINGS_EVENT = "market-hub:communication-settings-changed";

export interface ModuleStyleSettings {
  pos_sales: MessageStyle; // نقطة البيع وفواتير المبيعات
  collections: MessageStyle; // التحصيل وسندات القبض
  milling_custody: MessageStyle; // المطحنة وإدارة الحبوب والمنتجات
  debts_statements: MessageStyle; // الديون وكشوفات الحساب
  purchases: MessageStyle; // المشتريات وفواتير الموردين
  general_notices: MessageStyle; // الرسائل العامة للعملاء والموظفين
}

export interface CommunicationSettings {
  version: 1;
  channels: {
    whatsapp: boolean;
    sms: boolean;
  };
  defaultStyle: MessageStyle;
  moduleStyles: ModuleStyleSettings;
  customGreeting: string;
  customClosing: string;
  showSeparators: boolean;
  smsPreferCompact: boolean;
  fields: {
    showCustomerName: boolean;
    showPrices: boolean;
    showDates: boolean;
    showReferences: boolean;
    showPaymentMethods: boolean;
    showBalances: boolean;
    showQuantities: boolean;
    showInvoiceItems: boolean;
    showItemPrices: boolean;
    showMillingInvoiceDetails: boolean;
    showMillingCustodyStatement: boolean;
    showNegativeCustodyBalances: boolean;
    showCustomerAccountBalance: boolean;
    showSupplierAccountBalance: boolean;
    showInvoiceRemainingBalance: boolean;
    showPaymentRemaining: boolean;
    showMillingFeeInvoiceReference: boolean;
    showMillingFeeServiceLines: boolean;
    showMillingFeeTotals: boolean;
    showMillingFeePaidAndRemaining: boolean;
    showMillingFeePaymentMethod: boolean;
    showMillingFeeStatus: boolean;
    showMillingAdvanceApplied: boolean;
    showMillingFeeInvoiceBalance: boolean;
    showCompanyName: boolean;
    showCompanyPhone: boolean;
    showGreeting: boolean;
    showClosing: boolean;
  };
  events: Record<CommunicationEventType, boolean>;
  /**
   * إعدادات V2 المستقلة لكل حدث — تُحفظ مع النموذج حتى تبقى تعديلات
   * الحقول والنمط والنصوص الخاصة بكل حدث دائمة عبر الجولات.
   */
  v2Events?: Partial<Record<CommunicationEventKey, EventCommunicationConfig>>;
}

export const DEFAULT_COMMUNICATION_SETTINGS: CommunicationSettings = {
  version: 1,
  channels: { whatsapp: true, sms: true },
  defaultStyle: "detailed",
  moduleStyles: {
    pos_sales: "detailed",
    collections: "detailed",
    milling_custody: "detailed",
    debts_statements: "detailed",
    purchases: "detailed",
    general_notices: "detailed",
  },
  customGreeting: "السلام عليكم ورحمة الله وبركاته،",
  customClosing: "شكراً لتعاملكم معنا — نسعد بخدمتكم دائماً ✨",
  showSeparators: true,
  smsPreferCompact: true,
  fields: {
    showCustomerName: true,
    showPrices: true,
    showDates: true,
    showReferences: true,
    showPaymentMethods: true,
    showBalances: true,
    showQuantities: true,
    showInvoiceItems: true,
    showItemPrices: true,
    showMillingInvoiceDetails: true,
    showMillingCustodyStatement: true,
    showNegativeCustodyBalances: true,
    showCustomerAccountBalance: true,
    showSupplierAccountBalance: true,
    showInvoiceRemainingBalance: true,
    showPaymentRemaining: true,
    showMillingFeeInvoiceReference: true,
    showMillingFeeServiceLines: true,
    showMillingFeeTotals: true,
    showMillingFeePaidAndRemaining: true,
    showMillingFeePaymentMethod: true,
    showMillingFeeStatus: true,
    showMillingAdvanceApplied: true,
    showMillingFeeInvoiceBalance: true,
    showCompanyName: true,
    showCompanyPhone: true,
    showGreeting: true,
    showClosing: true,
  },
  events: {
    payment_received: true,
    payment_request: true,
    debt_reminder: true,
    payment_due_reminder: true,
    invoice_created: true,
    invoice_share: true,
    purchase_invoice_share: true,
    statement_share: true,
    supplier_notice: true,
    supplier_payment_voucher: true,
    expense_voucher_share: true,
    general_customer_notice: true,
    milling_document_share: true,
    milling_intake: true,
    milling_processing: true,
    milling_delivery: true,
    sales_invoice_created: true,
    sales_invoice_share: true,
    customer_payment_received: true,
    customer_statement_share: true,
    payroll_payment: true,
    employee_payment: true,
  },
};

function normalizeStyle(value: unknown, fallback: MessageStyle = "detailed"): MessageStyle {
  if (value === "detailed" || value === "standard" || value === "compact") {
    return value;
  }
  return fallback;
}

export function normalizeCommunicationSettings(value: unknown): CommunicationSettings {
  if (!value || typeof value !== "object") return DEFAULT_COMMUNICATION_SETTINGS;

  const candidate = value as Partial<CommunicationSettings>;
  const booleanValue = (val: unknown, fallback: boolean) =>
    typeof val === "boolean" ? val : fallback;
  const stringValue = (val: unknown, fallback: string) =>
    typeof val === "string" ? val : fallback;

  const defaultStyle = normalizeStyle(
    candidate.defaultStyle,
    DEFAULT_COMMUNICATION_SETTINGS.defaultStyle,
  );

  const rawModuleStyles =
    candidate.moduleStyles && typeof candidate.moduleStyles === "object"
      ? (candidate.moduleStyles as Partial<ModuleStyleSettings>)
      : {};

  const moduleStyles: ModuleStyleSettings = {
    pos_sales: normalizeStyle(rawModuleStyles.pos_sales, defaultStyle),
    collections: normalizeStyle(rawModuleStyles.collections, defaultStyle),
    milling_custody: normalizeStyle(rawModuleStyles.milling_custody, defaultStyle),
    debts_statements: normalizeStyle(rawModuleStyles.debts_statements, defaultStyle),
    purchases: normalizeStyle(rawModuleStyles.purchases, defaultStyle),
    general_notices: normalizeStyle(rawModuleStyles.general_notices, defaultStyle),
  };

  return {
    version: 1,
    channels: {
      whatsapp: booleanValue(
        candidate.channels?.whatsapp,
        DEFAULT_COMMUNICATION_SETTINGS.channels.whatsapp,
      ),
      sms: booleanValue(candidate.channels?.sms, DEFAULT_COMMUNICATION_SETTINGS.channels.sms),
    },
    defaultStyle,
    moduleStyles,
    customGreeting: stringValue(
      candidate.customGreeting,
      DEFAULT_COMMUNICATION_SETTINGS.customGreeting,
    ),
    customClosing: stringValue(
      candidate.customClosing,
      DEFAULT_COMMUNICATION_SETTINGS.customClosing,
    ),
    showSeparators: booleanValue(
      candidate.showSeparators,
      DEFAULT_COMMUNICATION_SETTINGS.showSeparators,
    ),
    smsPreferCompact: booleanValue(
      candidate.smsPreferCompact,
      DEFAULT_COMMUNICATION_SETTINGS.smsPreferCompact,
    ),
    fields: {
      showCustomerName: booleanValue(
        candidate.fields?.showCustomerName,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showCustomerName,
      ),
      showPrices: booleanValue(
        candidate.fields?.showPrices,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showPrices,
      ),
      showDates: booleanValue(
        candidate.fields?.showDates,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showDates,
      ),
      showReferences: booleanValue(
        candidate.fields?.showReferences,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showReferences,
      ),
      showPaymentMethods: booleanValue(
        candidate.fields?.showPaymentMethods,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showPaymentMethods,
      ),
      showBalances: booleanValue(
        candidate.fields?.showBalances,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showBalances,
      ),
      showQuantities: booleanValue(
        candidate.fields?.showQuantities,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showQuantities,
      ),
      showInvoiceItems: booleanValue(
        candidate.fields?.showInvoiceItems,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showInvoiceItems,
      ),
      showItemPrices: booleanValue(
        candidate.fields?.showItemPrices,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showItemPrices,
      ),
      showMillingInvoiceDetails: booleanValue(
        candidate.fields?.showMillingInvoiceDetails,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingInvoiceDetails,
      ),
      showMillingCustodyStatement: booleanValue(
        candidate.fields?.showMillingCustodyStatement,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingCustodyStatement,
      ),
      showNegativeCustodyBalances: booleanValue(
        candidate.fields?.showNegativeCustodyBalances,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showNegativeCustodyBalances,
      ),
      showCustomerAccountBalance: booleanValue(
        candidate.fields?.showCustomerAccountBalance,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showCustomerAccountBalance,
      ),
      showSupplierAccountBalance: booleanValue(
        candidate.fields?.showSupplierAccountBalance,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showSupplierAccountBalance,
      ),
      showInvoiceRemainingBalance: booleanValue(
        candidate.fields?.showInvoiceRemainingBalance,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showInvoiceRemainingBalance,
      ),
      showPaymentRemaining: booleanValue(
        candidate.fields?.showPaymentRemaining,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showPaymentRemaining,
      ),
      showMillingFeeInvoiceReference: booleanValue(
        candidate.fields?.showMillingFeeInvoiceReference,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingFeeInvoiceReference,
      ),
      showMillingFeeServiceLines: booleanValue(
        candidate.fields?.showMillingFeeServiceLines,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingFeeServiceLines,
      ),
      showMillingFeeTotals: booleanValue(
        candidate.fields?.showMillingFeeTotals,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingFeeTotals,
      ),
      showMillingFeePaidAndRemaining: booleanValue(
        candidate.fields?.showMillingFeePaidAndRemaining,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingFeePaidAndRemaining,
      ),
      showMillingFeePaymentMethod: booleanValue(
        candidate.fields?.showMillingFeePaymentMethod,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingFeePaymentMethod,
      ),
      showMillingFeeStatus: booleanValue(
        candidate.fields?.showMillingFeeStatus,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingFeeStatus,
      ),
      showMillingAdvanceApplied: booleanValue(
        candidate.fields?.showMillingAdvanceApplied,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingAdvanceApplied,
      ),
      showMillingFeeInvoiceBalance: booleanValue(
        candidate.fields?.showMillingFeeInvoiceBalance,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showMillingFeeInvoiceBalance,
      ),
      showCompanyName: booleanValue(
        candidate.fields?.showCompanyName,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showCompanyName,
      ),
      showCompanyPhone: booleanValue(
        candidate.fields?.showCompanyPhone,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showCompanyPhone,
      ),
      showGreeting: booleanValue(
        candidate.fields?.showGreeting,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showGreeting,
      ),
      showClosing: booleanValue(
        candidate.fields?.showClosing,
        DEFAULT_COMMUNICATION_SETTINGS.fields.showClosing,
      ),
    },
    events: Object.fromEntries(
      COMMUNICATION_EVENT_TYPES.map((event) => [
        event,
        booleanValue(candidate.events?.[event], DEFAULT_COMMUNICATION_SETTINGS.events[event]),
      ]),
    ) as CommunicationSettings["events"],
    v2Events:
      candidate.v2Events && typeof candidate.v2Events === "object"
        ? (candidate.v2Events as CommunicationSettings["v2Events"])
        : undefined,
  };
}

export function getCommunicationSettings(): CommunicationSettings {
  if (typeof window === "undefined") return DEFAULT_COMMUNICATION_SETTINGS;

  try {
    const raw = window.localStorage.getItem(COMMUNICATION_SETTINGS_STORAGE_KEY);
    return raw ? normalizeCommunicationSettings(JSON.parse(raw)) : DEFAULT_COMMUNICATION_SETTINGS;
  } catch {
    return DEFAULT_COMMUNICATION_SETTINGS;
  }
}

export function cacheCommunicationSettings(value: unknown): CommunicationSettings {
  const settings = normalizeCommunicationSettings(value);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(COMMUNICATION_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // The database remains the source of truth when browser storage is unavailable.
    }

    window.dispatchEvent(
      new CustomEvent<CommunicationSettings>(COMMUNICATION_SETTINGS_EVENT, { detail: settings }),
    );
  }

  return settings;
}
