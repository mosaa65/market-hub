/**
 * Communication Settings V2 — إعداد مستقل لكل حدث.
 *
 * كل حدث يملك: تفعيل، نمط (أو توريث)، تجاوز قناة، حقول ظاهرة، ونصوص خاصة.
 * الإصدار V1 يبقى مقروءًا للتوافق، والترحيل يجري تلقائيًا عند القراءة.
 */

import type { MessageStyle } from "./types";
import type { CommunicationSettings } from "./settings";
import { toSettingsV2 } from "./migrations";
import {
  COMMUNICATION_EVENT_KEYS,
  COMMUNICATION_FIELD_KEYS,
  DEFAULT_ENABLED_FIELDS,
  EVENT_DEFINITIONS,
  EVENT_KEY_MIGRATION,
  canonicalEventKey,
  isFieldAllowed,
  type CommunicationEventKey,
  type CommunicationFieldKey,
} from "./event-registry";

export interface EventCommunicationConfig {
  enabled: boolean;
  style: "inherit" | MessageStyle;
  channelOverrides?: {
    whatsapp?: boolean;
    sms?: boolean;
  };
  fields: Partial<Record<CommunicationFieldKey, boolean>>;
  template: {
    greeting: "inherit" | "none" | "custom";
    closing: "inherit" | "none" | "custom";
    introduction?: string;
    greetingText?: string;
    closingText?: string;
  };
}

export interface DefaultsConfig {
  style: MessageStyle;
  greeting: string;
  closing: string;
  separators: boolean;
  smsPreferCompact: boolean;
}

/** نموذج الإعدادات V2 — يُخزَّن في السحابة مع `version: 2`. */
export interface CommunicationSettingsV2 {
  version: 2;
  channels: {
    whatsapp: boolean;
    sms: boolean;
  };
  defaults: DefaultsConfig;
  events: Record<CommunicationEventKey, EventCommunicationConfig>;
}

/* ───────────────────────────── Defaults ─────────────────────────────────── */

const DEFAULT_GREETING = "السلام عليكم ورحمة الله وبركاته،";
const DEFAULT_CLOSING = "شكراً لتعاملكم معنا — نسعد بخدمتكم دائماً ✨";

export function defaultEventConfig(eventKey: CommunicationEventKey): EventCommunicationConfig {
  const def = EVENT_DEFINITIONS[eventKey];
  // الحقول الفارغة تعني «موروث من الإعداد العام/الافتراضي».
  // لا نحول القيم الافتراضية إلى تخصيصات صريحة حتى لا تتغلب على إيقاف الحقل للجميع.
  const fields: Partial<Record<CommunicationFieldKey, boolean>> = {};
  return {
    enabled: true,
    style: "inherit",
    fields,
    template: { greeting: "inherit", closing: "inherit" },
  };
}

export function defaultSettingsV2(): CommunicationSettingsV2 {
  const events = Object.fromEntries(
    COMMUNICATION_EVENT_KEYS.map((key) => [key, defaultEventConfig(key)]),
  ) as CommunicationSettingsV2["events"];
  return {
    version: 2,
    channels: { whatsapp: true, sms: true },
    defaults: {
      style: "detailed",
      greeting: DEFAULT_GREETING,
      closing: DEFAULT_CLOSING,
      separators: true,
      smsPreferCompact: true,
    },
    events,
  };
}

/* ─────────────────────────── Normalization ──────────────────────────────── */

function normalizeStyle(value: unknown, fallback: MessageStyle): MessageStyle {
  if (value === "detailed" || value === "standard" || value === "compact") return value;
  return fallback;
}

function normalizeTemplate(raw: unknown): EventCommunicationConfig["template"] {
  const t = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const greeting =
    t.greeting === "none" || t.greeting === "custom" ? t.greeting : ("inherit" as const);
  const closing = t.closing === "none" || t.closing === "custom" ? t.closing : ("inherit" as const);
  return {
    greeting,
    closing,
    introduction: typeof t.introduction === "string" ? t.introduction : undefined,
    greetingText: typeof t.greetingText === "string" ? t.greetingText : undefined,
    closingText: typeof t.closingText === "string" ? t.closingText : undefined,
  };
}

export function normalizeEventConfig(
  raw: unknown,
  eventKey: CommunicationEventKey,
): EventCommunicationConfig {
  const base = defaultEventConfig(eventKey);
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;

  const fields: Partial<Record<CommunicationFieldKey, boolean>> = {};
  if (r.fields && typeof r.fields === "object") {
    for (const [key, value] of Object.entries(r.fields as Record<string, unknown>)) {
      // لا تُقبل مفاتيح حقول غير مسجّلة في سجل الحدث.
      if (!isFieldAllowed(eventKey, key as CommunicationFieldKey)) continue;
      if (typeof value === "boolean") fields[key as CommunicationFieldKey] = value;
    }
  }

  const channelsRaw = (
    r.channelOverrides && typeof r.channelOverrides === "object" ? r.channelOverrides : {}
  ) as Record<string, unknown>;

  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : base.enabled,
    style:
      r.style === "inherit" ||
      r.style === "detailed" ||
      r.style === "standard" ||
      r.style === "compact"
        ? r.style
        : base.style,
    channelOverrides: {
      whatsapp: typeof channelsRaw.whatsapp === "boolean" ? channelsRaw.whatsapp : undefined,
      sms: typeof channelsRaw.sms === "boolean" ? channelsRaw.sms : undefined,
    },
    fields,
    template: normalizeTemplate(r.template),
  };
}

export function normalizeSettingsV2(value: unknown): CommunicationSettingsV2 {
  if (!value || typeof value !== "object") return defaultSettingsV2();
  const v = value as Record<string, unknown>;

  const defaultsRaw = (v.defaults && typeof v.defaults === "object" ? v.defaults : {}) as Record<
    string,
    unknown
  >;
  const defaults: DefaultsConfig = {
    style: normalizeStyle(defaultsRaw.style, "detailed"),
    greeting: typeof defaultsRaw.greeting === "string" ? defaultsRaw.greeting : DEFAULT_GREETING,
    closing: typeof defaultsRaw.closing === "string" ? defaultsRaw.closing : DEFAULT_CLOSING,
    separators: typeof defaultsRaw.separators === "boolean" ? defaultsRaw.separators : true,
    smsPreferCompact:
      typeof defaultsRaw.smsPreferCompact === "boolean" ? defaultsRaw.smsPreferCompact : true,
  };

  const channelsRaw = (v.channels && typeof v.channels === "object" ? v.channels : {}) as Record<
    string,
    unknown
  >;
  const eventsRaw = (v.events && typeof v.events === "object" ? v.events : {}) as Record<
    string,
    unknown
  >;

  const events = Object.fromEntries(
    COMMUNICATION_EVENT_KEYS.map((key) => [key, normalizeEventConfig(eventsRaw[key], key)]),
  ) as CommunicationSettingsV2["events"];

  return {
    version: 2,
    channels: {
      whatsapp: typeof channelsRaw.whatsapp === "boolean" ? channelsRaw.whatsapp : true,
      sms: typeof channelsRaw.sms === "boolean" ? channelsRaw.sms : true,
    },
    defaults,
    events,
  };
}

/* ───────────────────────────── Migration ────────────────────────────────── */

/**
 * يرحّل إعدادات V1 (نموذج الحقول العامة ونمطات الوحدات) إلى نموذج V2.
 * كل حدث يحصل على: تفعيل من مفتاح الحدث القديم، نمط من وحدته، وحقوله الافتراضية.
 * الحقول العامة القديمة تُطبَّق فقط على الحقول الموجودة في سجل الحدث.
 */
export function migrateV1ToV2(v1: Record<string, unknown>): CommunicationSettingsV2 {
  const v2 = defaultSettingsV2();

  const channels = (v1.channels ?? {}) as Record<string, unknown>;
  v2.channels.whatsapp = channels.whatsapp !== false;
  v2.channels.sms = channels.sms !== false;

  const fieldsV1 = (v1.fields ?? {}) as Record<string, unknown>;
  const moduleStyles = (v1.moduleStyles ?? {}) as Record<string, unknown>;
  const defaultStyle = normalizeStyle(v1.defaultStyle, "detailed");
  const eventsV1 = (v1.events ?? {}) as Record<string, unknown>;

  // خريطة الوحدة القديمة → أحداثها.
  const moduleEvents: Record<string, CommunicationEventKey[]> = {
    pos_sales: ["sales_invoice_created", "sales_invoice_share"],
    collections: [
      "customer_payment_received",
      "payment_request",
      "debt_reminder",
      "payment_due_reminder",
    ],
    milling_custody: [
      "milling_intake",
      "milling_processing",
      "milling_delivery",
      "milling_document_share",
    ],
    debts_statements: ["customer_statement_share", "general_customer_notice"],
    purchases: [
      "purchase_invoice_share",
      "supplier_notice",
      "supplier_payment_voucher",
      "expense_voucher_share",
    ],
    general_notices: ["general_customer_notice"],
  };

  // خريطة مفتاح V1 العام → مفتاح الحقل الجديد لكل حدث يملكه.
  const fieldAliases: Record<string, CommunicationFieldKey> = {
    showCustomerName: "showPartyName",
    showReferences: "showReference",
    showDates: "showDate",
    showCompanyName: "showCompanyHeader",
    showCompanyPhone: "showCompanyPhone",
    showGreeting: "showGreeting",
    showClosing: "showClosing",
    showPrices: "showTotals",
    showBalances: "showPartyAccountBalance",
    showPaymentMethods: "showPaymentMethod",
    showQuantities: "showQuantities",
    showInvoiceItems: "showItems",
    showItemPrices: "showItemPrices",
    showMillingInvoiceDetails: "showMillingInvoiceDetails",
    showMillingCustodyStatement: "showCustodyBalances",
    showNegativeCustodyBalances: "showNegativeCustodyBalances",
  };

  for (const legacyKey of COMMUNICATION_EVENT_KEYS) {
    const canonical = canonicalEventKey(legacyKey);
    const config = v2.events[canonical];

    // تفعيل الحدث من مفتاح V1 (القديم أو الجديد).
    const legacyKeyOriginal = Object.entries(EVENT_KEY_MIGRATION).find(
      ([, v2Key]) => v2Key === canonical,
    )?.[0];
    const legacyEnabled =
      eventsV1[canonical] ??
      (legacyKeyOriginal ? eventsV1[legacyKeyOriginal] : undefined) ??
      eventsV1[legacyKey];
    if (typeof legacyEnabled === "boolean") config.enabled = legacyEnabled;

    // نمط الحدث من وحدته القديمة (أو العام).
    for (const [moduleKey, moduleEventKeys] of Object.entries(moduleEvents)) {
      if (moduleEventKeys.includes(canonical)) {
        const moduleStyle = normalizeStyle(moduleStyles[moduleKey], defaultStyle);
        config.style = moduleStyle === defaultStyle ? "inherit" : moduleStyle;
        break;
      }
    }

    // الحقول العامة القديمة تُطبَّق فقط على الحقول المسجّلة في سجل الحدث.
    for (const [v1Key, value] of Object.entries(fieldsV1)) {
      const fieldKey = fieldAliases[v1Key];
      if (!fieldKey || typeof value !== "boolean") continue;
      if (!isFieldAllowed(canonical, fieldKey)) continue;
      config.fields[fieldKey] = value;
    }
  }

  return v2;
}

/* ─────────────────────────── V2 field access ────────────────────────────── */

/**
 * يقرأ قيمة حقل لحدث معيّن من نموذج V2 مع توريث الحقول غير المعرفة من الافتراضي.
 */
export function eventFieldValue(
  settings: CommunicationSettingsV2,
  eventKey: CommunicationEventKey,
  field: CommunicationFieldKey,
): boolean {
  const config = settings.events[canonicalEventKey(eventKey)];
  if (!config) return DEFAULT_ENABLED_FIELDS.includes(field);
  return config.fields[field] ?? DEFAULT_ENABLED_FIELDS.includes(field);
}

/** النمط الفعلي للحدث بعد التوريث. */
export function eventEffectiveStyle(
  settings: CommunicationSettingsV2,
  eventKey: CommunicationEventKey,
): MessageStyle {
  const config = settings.events[canonicalEventKey(eventKey)];
  if (!config || config.style === "inherit") return settings.defaults.style;
  return config.style;
}

/** هل القناة مفعّلة لهذا الحدث (بعد تجاوزات الحدث)؟ */
export function eventChannelEnabled(
  settings: CommunicationSettingsV2,
  eventKey: CommunicationEventKey,
  channel: "whatsapp" | "sms",
): boolean {
  const config = settings.events[canonicalEventKey(eventKey)];
  if (typeof config?.channelOverrides?.[channel] === "boolean") {
    return config.channelOverrides[channel] as boolean;
  }
  return settings.channels[channel];
}

/** يمسح override حقل محدد من كل الأحداث عند تطبيق الإعداد العام على الكل. */
export function clearEventFieldOverrides(
  settings: CommunicationSettings,
  field?: CommunicationFieldKey,
): CommunicationSettings["v2Events"] {
  const nextV2Events = Object.fromEntries(
    Object.entries(settings.v2Events ?? {}).map(([eventKey, config]) => {
      if (!config) return [eventKey, config];
      const nextFields = { ...config.fields };
      if (field) delete nextFields[field];
      else {
        Object.keys(nextFields).forEach((key) => delete nextFields[key as CommunicationFieldKey]);
      }

      const nextTemplate = { ...config.template };
      if (!field || field === "showGreeting") {
        nextTemplate.greeting = "inherit";
        delete nextTemplate.greetingText;
      }
      if (!field || field === "showClosing") {
        nextTemplate.closing = "inherit";
        delete nextTemplate.closingText;
      }

      return [eventKey, { ...config, fields: nextFields, template: nextTemplate }];
    }),
  );
  return nextV2Events as CommunicationSettings["v2Events"];
}

/* ────────────── حقول الحدث الفعلية — الجسر V2 → المولّد ────────────── */

/** مرايا مفاتيح V1 القديمة إلى مفاتيح الحدث الجديدة (مطابقة لمزج migrateV1ToV2). */
const LEGACY_FIELD_ALIASES: Partial<Record<string, CommunicationFieldKey>> = {
  showCustomerName: "showPartyName",
  showReferences: "showReference",
  showDates: "showDate",
  showCompanyName: "showCompanyHeader",
  showCompanyPhone: "showCompanyPhone",
  showGreeting: "showGreeting",
  showClosing: "showClosing",
  showPrices: "showTotals",
  showBalances: "showPartyAccountBalance",
  showPaymentMethods: "showPaymentMethod",
  showQuantities: "showQuantities",
  showInvoiceItems: "showItems",
  showItemPrices: "showItemPrices",
  showMillingInvoiceDetails: "showMillingInvoiceDetails",
  showMillingCustodyStatement: "showCustodyBalances",
  showNegativeCustodyBalances: "showNegativeCustodyBalances",
};

/**
 * يحوّل مفتاح حقل عام (V1) إلى مفتاح حقل الحدث (V2) المقابل، أو undefined إن لم يكن له مقابل.
 * تستخدمه واجهة الإعدادات لمسح تخصيص الأحداث للحقل نفسه عند تغييره عامًّا.
 */
export function legacyFieldToEventField(key: string): CommunicationFieldKey | undefined {
  const alias = LEGACY_FIELD_ALIASES[key];
  if (alias) return alias;
  return (COMMUNICATION_FIELD_KEYS as readonly string[]).includes(key)
    ? (key as CommunicationFieldKey)
    : undefined;
}

/**
 * حل الحقول الفعلية لحدث: إعداد الحدث V2 هو مصدر القرار،
 * والحقول غير المعرفة فيه تُرَث من مرايا V1 ثم من الافتراضي المسجّل.
 *
 * هذه هي الدالة الوحيدة التي يقرأ بها المولّد حقول الحدث — فتغيير
 * أي مفتاح في واجهة الإعدادات ينعكس فورًا على نص الرسالة الحقيقي.
 */
export function resolveEventFields(
  settings: CommunicationSettingsV2,
  eventKeyRaw: string,
  v1Fields?: Record<string, unknown>,
  storedV2Fields?: Partial<Record<string, boolean>>,
): Record<CommunicationFieldKey, boolean> {
  const eventKey = canonicalEventKey(eventKeyRaw);
  const def = EVENT_DEFINITIONS[eventKey];
  const legacy = v1Fields ?? {};

  const resolved = {} as Record<CommunicationFieldKey, boolean>;
  const explicit = new Set<string>();
  const stored = storedV2Fields ?? {};
  for (const field of def?.fields ?? []) {
    // 1) إعداد الحدث V2 الصريح (المحفوظ في v2Events فقط) هو الأعلى.
    //    القيم المولدة افتراضيًا (غير المخزنة صراحةً) تترك المجال
    //    لمرآة V1 ثم للافتراضي المسجّل.
    // الإيقاف العام قاطع: لا تسمح قيمة حدث قديمة true بإعادة تشغيل الحقل للجميع.
    const globalDirectRaw = (legacy as Record<string, unknown> | undefined)?.[field];
    const globalDirectValue = typeof globalDirectRaw === "boolean" ? globalDirectRaw : undefined;
    const globalLegacyKey = (Object.entries(LEGACY_FIELD_ALIASES).find(([, v]) => v === field) ??
      [])[0];
    const globalLegacyValue = globalLegacyKey ? legacy[globalLegacyKey] : undefined;
    if (globalDirectValue === false || globalLegacyValue === false) {
      resolved[field] = false;
      explicit.add(field);
      continue;
    }

    const storedValue = stored[field];
    // الإعداد المحفوظ صراحةً في v2Events هو الفيصل؛ وما عدا ذلك (توليد
    // defaultEventConfig التلقائي) يُتجاهل لصالح مرآة V1 ثم الافتراضي المسجّل.
    const v2Value = storedValue;
    if (typeof v2Value === "boolean") {
      resolved[field] = v2Value;
      explicit.add(field);
      continue;
    }
    // 1.5) القيمة المعطاة مباشرةً في مرآة V1 تحت مفتاح الحدث نفسه (بدون alias) —
    //      يسمح للشاشات القديمة بضبط أي حقل مسجّل مباشرة.
    const directRaw = (legacy as Record<string, unknown> | undefined)?.[field];
    const directValue = typeof directRaw === "boolean" ? directRaw : undefined;
    if (typeof directValue === "boolean") {
      resolved[field] = directValue;
      explicit.add(field);
      continue;
    }
    // 2) مرآة V1 (المفتاح القديم المكافئ) إن وُجدت.
    const legacyKey = (Object.entries(LEGACY_FIELD_ALIASES).find(([, v]) => v === field) ?? [])[0];
    const legacyValue = legacyKey ? legacy[legacyKey] : undefined;
    if (typeof legacyValue === "boolean") {
      resolved[field] = legacyValue;
      explicit.add(field);
      continue;
    }
    // 3) الافتراضي المسجّل.
    resolved[field] = DEFAULT_ENABLED_FIELDS.includes(field);
  }

  /* مفاتيح مشتقة: مفتاح الأجور الجامد القديم (تفاصيل فاتورة الأجور)
     يُفعّل/يعطل كل عناصر الأجور المفصولة دفعة واحدة عندما لا يُعرف
     العنصر المفصول صراحةً — توافقًا مع الإعدادات القديمة. */
  const feeSubKeys = [
    "showMillingFeeInvoiceReference",
    "showMillingFeeServiceLines",
    "showMillingFeeTotals",
    "showMillingFeePaidAndRemaining",
    "showMillingFeePaymentMethod",
    "showMillingFeeStatus",
    "showMillingAdvanceApplied",
    "showMillingFeeInvoiceBalance",
  ] as const;
  const masterFee = resolved["showMillingInvoiceDetails"];
  const resAny = resolved as unknown as Record<string, boolean>;
  for (const sub of feeSubKeys) {
    if (!(sub in resAny)) continue;
    if (!explicit.has(sub) && typeof masterFee === "boolean") {
      resAny[sub] = masterFee;
    }
  }
  // المرادفات الرسمية للرصيد تتبع مفتاحها الأم إن لم تُضبط صراحةً.
  const pairFallbacks = [
    ["showCustomerAccountBalance", "showPartyAccountBalance"],
    ["showSupplierAccountBalance", "showPartyAccountBalance"],
    ["showInvoiceRemainingBalance", "showInvoiceRemaining"],
    ["showPaymentRemaining", "showPaidAmount"],
    // حقول الأجور المفصولة تتبع مفاتيحها العامة القديمة عندما لا تُضبط صراحةً:
    ["showMillingFeeServiceLines", "showItems"],
    ["showMillingFeeTotals", "showTotals"],
    ["showMillingFeePaidAndRemaining", "showTotals"],
    ["showMillingFeeInvoiceBalance", "showInvoiceRemaining"],
    ["showMillingFeeStatus", "showPaymentStatus"],
    ["showMillingFeePaymentMethod", "showPaymentMethod"],
  ] as const;
  for (const [sub, parent] of pairFallbacks) {
    if (!(sub in resAny)) continue;
    if (!explicit.has(sub) && parent in resAny) resAny[sub] = resAny[parent];
  }

  return resolved;
}

/* ─────────────────────── V1 mirror sync on save ─────────────────────────── */

/**
 * يزامن مرايا V1 من إعدادات V2 المحفوظة حتى تبقى الشاشات القديمة
 * (مفاتيح events وmoduleStyles وfields العامة) متسقة مع بطاقات الأحداث.
 * تُستدعى قبل الحفظ في واجهة الإعدادات.
 */
export function syncV1Mirrors(settings: CommunicationSettings): CommunicationSettings {
  const v2 = toSettingsV2(settings as unknown);
  const events = { ...settings.events } as CommunicationSettings["events"];
  const moduleStyles = { ...settings.moduleStyles };

  // خريطة عكسية: مفتاح V2 → مفتاح V1 القديم إن وجد.
  const reverseMigration = Object.fromEntries(
    Object.entries(EVENT_KEY_MIGRATION).map(([v1Key, v2Key]) => [v2Key, v1Key]),
  ) as Partial<Record<CommunicationEventKey, string>>;

  for (const v2Key of Object.keys(v2.events) as CommunicationEventKey[]) {
    const config = v2.events[v2Key];
    // تفعيل الحدث: مفتاح V2 الجديد + مفتاح V1 القديم إن وجد.
    events[v2Key as keyof typeof events] = config.enabled as never;
    const v1Key = reverseMigration[v2Key];
    if (v1Key && v1Key in events) {
      events[v1Key as keyof typeof events] = config.enabled as never;
    }
    // نمط الحدث ← نمط وحدته (إن لم يكن توريثًا).
    const moduleKey = MODULE_OF_EVENT[v2Key];
    if (moduleKey && config.style !== "inherit") {
      moduleStyles[moduleKey] = config.style;
    }
  }

  return { ...settings, events, moduleStyles };
}

/** خريطة الحدث → وحدته في نموذج V1. */
const MODULE_OF_EVENT: Partial<
  Record<CommunicationEventKey, keyof CommunicationSettings["moduleStyles"]>
> = {
  sales_invoice_created: "pos_sales",
  sales_invoice_share: "pos_sales",
  customer_payment_received: "collections",
  payment_request: "collections",
  debt_reminder: "debts_statements",
  payment_due_reminder: "collections",
  customer_statement_share: "debts_statements",
  general_customer_notice: "general_notices",
  milling_intake: "milling_custody",
  milling_processing: "milling_custody",
  milling_delivery: "milling_custody",
  milling_document_share: "milling_custody",
  purchase_invoice_share: "purchases",
  supplier_notice: "purchases",
  supplier_payment_voucher: "purchases",
  expense_voucher_share: "purchases",
};
