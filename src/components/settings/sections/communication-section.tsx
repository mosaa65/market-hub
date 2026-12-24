import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  AlignJustify,
  Check,
  CheckCheck,
  ChevronDown,
  Copy,
  Eye,
  FileText,
  Layers,
  LayoutGrid,
  LoaderCircle,
  Lock,
  MessageSquare,
  MessageSquareText,
  Package,
  Receipt,
  RotateCcw,
  ShoppingCart,
  Sliders,
  Smartphone,
  Sparkles,
  Truck,
  Wallet,
  Wheat,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { cn } from "@/lib/utils";
import { useMillingMode } from "@/lib/milling-mode";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import {
  normalizeCommunicationSettings,
  type CommunicationSettings,
  type ModuleStyleSettings,
} from "@/lib/communication/settings";
import { useCommunicationSettings } from "@/lib/communication/settings-store";
import type { CommunicationEventType, MessageStyle } from "@/lib/communication/types";
import { COMMUNICATION_PREVIEW_SCENARIOS } from "@/lib/communication/preview-scenarios";
import {
  COMMUNICATION_EVENT_KEYS,
  EVENT_DEFINITIONS,
  FIELD_LABELS,
  getCommunicationTemplateKey,
  isFieldAllowed,
  type CommunicationEventKey,
} from "@/lib/communication/event-registry";
import {
  defaultEventConfig,
  clearEventFieldOverrides,
  legacyFieldToEventField,
  eventFieldValue,
  resolveEventFields,
  syncV1Mirrors,
  type EventCommunicationConfig,
} from "@/lib/communication/settings-v2";
import { toSettingsV2 } from "@/lib/communication/migrations";
import { usePaymentMethodOverrides } from "@/hooks/use-payment-methods";

interface CommunicationSectionProps {
  canEdit: boolean;
  lang: string;
}

type FieldKey = keyof CommunicationSettings["fields"];
type PreviewScenario = CommunicationEventKey;

/* -------------------------------------------------------------------------- */
/*                                   Options                                  */
/* -------------------------------------------------------------------------- */

const STYLE_OPTIONS: Array<{
  key: MessageStyle;
  icon: typeof FileText;
  ar: string;
  en: string;
  shortAr: string;
  shortEn: string;
  descAr: string;
  descEn: string;
  sizeAr: string;
  sizeEn: string;
}> = [
  {
    key: "detailed",
    icon: FileText,
    ar: "مفصلة",
    en: "Detailed",
    shortAr: "مفصلة",
    shortEn: "Full",
    descAr: "فواصل وأيقونات وتفاصيل الأصناف والأرصدة",
    descEn: "Dividers, icons, line items and balances",
    sizeAr: "كبيرة",
    sizeEn: "Large",
  },
  {
    key: "standard",
    icon: AlignJustify,
    ar: "قياسية",
    en: "Standard",
    shortAr: "قياسية",
    shortEn: "Std",
    descAr: "واضحة وأنيقة بدون فواصل ثقيلة",
    descEn: "Clean layout without heavy dividers",
    sizeAr: "متوسطة",
    sizeEn: "Medium",
  },
  {
    key: "compact",
    icon: MessageSquareText,
    ar: "موجزة",
    en: "Compact",
    shortAr: "موجزة",
    shortEn: "Short",
    descAr: "فقرة واحدة مركزة، مثالية لرسائل SMS",
    descEn: "Single focused block, ideal for SMS",
    sizeAr: "صغيرة",
    sizeEn: "Small",
  },
];

const MODULE_PAGES: Array<{
  key: keyof ModuleStyleSettings;
  icon: typeof FileText;
  ar: string;
  en: string;
  descAr: string;
  descEn: string;
}> = [
  {
    key: "pos_sales",
    icon: ShoppingCart,
    ar: "نقطة البيع والمبيعات",
    en: "POS & Sales",
    descAr: "فواتير المبيعات ومشاركتها",
    descEn: "Sales invoices shared with customers",
  },
  {
    key: "collections",
    icon: Wallet,
    ar: "التحصيل وسندات القبض",
    en: "Collections & Receipts",
    descAr: "استلام الدفعات وإشعارات التحصيل",
    descEn: "Payment collection and receipts",
  },
  {
    key: "milling_custody",
    icon: Wheat,
    ar: "المطحنة والحبوب",
    en: "Milling & Grains",
    descAr: "استلام الحبوب والطحن والتسليم",
    descEn: "Intake, milling and delivery vouchers",
  },
  {
    key: "debts_statements",
    icon: Receipt,
    ar: "الديون وكشوف الحساب",
    en: "Debts & Statements",
    descAr: "التذكير بالديون وملخص الكشف",
    descEn: "Debt reminders and statement summaries",
  },
  {
    key: "general_notices",
    icon: MessageSquare,
    ar: "الرسائل العامة",
    en: "General Notices",
    descAr: "الرسائل العامة للعملاء والموظفين",
    descEn: "General notices to customers and staff",
  },
  {
    key: "purchases",
    icon: Truck,
    ar: "المشتريات والموردين",
    en: "Purchases & Suppliers",
    descAr: "فواتير المشتريات وحسابات الموردين",
    descEn: "Purchase invoices and supplier notices",
  },
];

const FIELD_GROUPS: Array<{
  ar: string;
  en: string;
  fields: Array<{ key: FieldKey; ar: string; en: string; hintAr: string; hintEn: string }>;
}> = [
  {
    ar: "الهوية",
    en: "Identity",
    fields: [
      {
        key: "showCompanyName",
        ar: "اسم المنشأة",
        en: "Company name",
        hintAr: "ترويسة الرسالة",
        hintEn: "Message heading",
      },
      {
        key: "showCompanyPhone",
        ar: "هاتف المنشأة",
        en: "Company phone",
        hintAr: "في التوقيع عند توفره",
        hintEn: "In the signature when available",
      },
      {
        key: "showCustomerName",
        ar: "اسم العميل",
        en: "Customer name",
        hintAr: "في بداية الرسالة",
        hintEn: "Near the start of the message",
      },
    ],
  },
  {
    ar: "المالية",
    en: "Financial",
    fields: [
      {
        key: "showPrices",
        ar: "المبالغ",
        en: "Amounts",
        hintAr: "الإجماليات والمدفوعات والأجور",
        hintEn: "Totals, payments and fees",
      },
      {
        key: "showBalances",
        ar: "الأرصدة",
        en: "Balances",
        hintAr: "الرصيد المتبقي وحالة الحساب",
        hintEn: "Remaining balance and account status",
      },
      {
        key: "showPaymentMethods",
        ar: "طريقة الدفع",
        en: "Payment method",
        hintAr: "نقداً، تحويل، شبكة، آجل",
        hintEn: "Cash, transfer, card, credit",
      },
    ],
  },
  {
    ar: "التفاصيل",
    en: "Details",
    fields: [
      {
        key: "showDates",
        ar: "التواريخ",
        en: "Dates",
        hintAr: "تاريخ السند أو فترة الكشف",
        hintEn: "Document date or statement period",
      },
      {
        key: "showReferences",
        ar: "أرقام المراجع",
        en: "References",
        hintAr: "أرقام الفواتير والسندات",
        hintEn: "Invoice and receipt numbers",
      },
      {
        key: "showQuantities",
        ar: "الكميات والأوزان",
        en: "Quantities",
        hintAr: "الأكياس والأوزان ورصيد الحبوب والنواتج",
        hintEn: "Bags, weights and grain & milling balance",
      },
      {
        key: "showInvoiceItems",
        ar: "أصناف فاتورة المبيعات",
        en: "Sales invoice items",
        hintAr: "إضافة أسماء الأصناف والكميات إلى رسالة الفاتورة",
        hintEn: "Include item names and quantities in sales invoice messages",
      },
      {
        key: "showItemPrices",
        ar: "أسعار أصناف الفاتورة",
        en: "Invoice item prices",
        hintAr: "إظهار قيمة كل صنف مستقلًا عن إجمالي الفاتورة",
        hintEn: "Show each item's price independently from the invoice total",
      },
    ],
  },
  {
    ar: "المطحنة والحبوب",
    en: "Milling & Grains",
    fields: [
      {
        key: "showMillingInvoiceDetails",
        ar: "فاتورة الأجور في الاستلام (كلها)",
        en: "Intake fee invoice (all)",
        hintAr: "مفتاح جامد يشغّل/يطفئ كل عناصر الأجور دفعة واحدة",
        hintEn: "Master switch for all fee invoice parts",
      },
      {
        key: "showMillingFeeInvoiceReference",
        ar: "رقم فاتورة الأجور",
        en: "Fee invoice reference",
        hintAr: "رقم فاتورة الأجور داخل سند الاستلام",
        hintEn: "Fee invoice number inside intake notice",
      },
      {
        key: "showMillingFeeServiceLines",
        ar: "بنود الأجور",
        en: "Fee service lines",
        hintAr: "بنود الخدمة المفوترة (طحن/تشغيل)",
        hintEn: "Invoiced service lines",
      },
      {
        key: "showMillingFeeTotals",
        ar: "إجمالي الأجور والخصم",
        en: "Fee totals & discount",
        hintAr: "الأجور قبل الخصم والخصم وإجمالي الأجور",
        hintEn: "Fees before discount, discount and total",
      },
      {
        key: "showMillingFeePaidAndRemaining",
        ar: "مدفوع ومتبقي الأجور",
        en: "Fee paid & remaining",
        hintAr: "المدفوع النقدي ومتبقي فاتورة الأجور",
        hintEn: "Cash paid and fee invoice remaining",
      },
      {
        key: "showMillingFeePaymentMethod",
        ar: "طريقة دفع الأجور",
        en: "Fee payment method",
        hintAr: "طريقة سداد أجور الطحن",
        hintEn: "How fees were paid",
      },
      {
        key: "showMillingFeeStatus",
        ar: "حالة سداد الأجور",
        en: "Fee payment status",
        hintAr: "مسددة بالكامل / جزئياً / آجلة",
        hintEn: "Fully / partly paid or on credit",
      },
      {
        key: "showMillingAdvanceApplied",
        ar: "المخصوم من الرصيد الدائن",
        en: "Advance applied",
        hintAr: "ما سُوّي تلقائياً من رصيد العميل الدائن",
        hintEn: "Amount settled from customer credit",
      },
      {
        key: "showMillingFeeInvoiceBalance",
        ar: "متبقي فاتورة الأجور",
        en: "Fee invoice balance",
        hintAr: "المتبقي على فاتورة الأجور تحديداً",
        hintEn: "Balance due on the fee invoice",
      },
      {
        key: "showMillingCustodyStatement",
        ar: "كشف أرصدة الحبوب والنواتج المتبقية",
        en: "Remaining grain & milling statement",
        hintAr: "إرفاق كشف الحبوب والمطحونات المتبقية للعميل في رسائل المطحنة",
        hintEn: "Attach remaining grain & milled balances in milling messages",
      },
      {
        key: "showNegativeCustodyBalances",
        ar: "إظهار الأرصدة بالسالب",
        en: "Show negative balances",
        hintAr: "توضيح الأصناف ذات الرصيد السالب (العجز/التسليم الزائد) في الكشف",
        hintEn: "Display and highlight negative custody balances in statements",
      },
    ],
  },
];

const ALL_FIELD_KEYS = FIELD_GROUPS.flatMap((group) => group.fields.map((field) => field.key));

const EVENT_GROUPS: Array<{
  icon: typeof FileText;
  ar: string;
  en: string;
  events: Array<{ key: CommunicationEventType; ar: string; en: string }>;
}> = [
  {
    icon: ShoppingCart,
    ar: "المبيعات",
    en: "Sales",
    events: [
      { key: "invoice_created", ar: "إصدار فاتورة", en: "Invoice issued" },
      { key: "invoice_share", ar: "مشاركة فاتورة", en: "Share invoice" },
    ],
  },
  {
    icon: Wallet,
    ar: "التحصيل والديون",
    en: "Collections & Debts",
    events: [
      { key: "payment_received", ar: "استلام دفعة", en: "Payment receipt" },
      { key: "payment_request", ar: "طلب سداد", en: "Payment request" },
      { key: "debt_reminder", ar: "تذكير بالرصيد", en: "Balance reminder" },
      { key: "payment_due_reminder", ar: "تذكير موعد استحقاق", en: "Due date reminder" },
      { key: "statement_share", ar: "ملخص كشف الحساب", en: "Statement summary" },
    ],
  },
  {
    icon: Truck,
    ar: "المشتريات والمصروفات",
    en: "Purchases & Expenses",
    events: [
      { key: "purchase_invoice_share", ar: "فاتورة مشتريات", en: "Purchase invoice" },
      { key: "supplier_notice", ar: "إشعار حساب المورد", en: "Supplier notice" },
      { key: "supplier_payment_voucher", ar: "سند صرف للمورد", en: "Supplier payment voucher" },
      { key: "expense_voucher_share", ar: "سندات المصروفات", en: "Expense vouchers" },
    ],
  },
  {
    icon: Wheat,
    ar: "المطحنة وعام",
    en: "Milling & General",
    events: [
      { key: "milling_intake", ar: "استلام الحبوب", en: "Grain intake" },
      { key: "milling_processing", ar: "تشغيل وطحن الحبوب", en: "Milling processing" },
      { key: "milling_delivery", ar: "تسليم الحبوب والنواتج", en: "Grain & output delivery" },
      {
        key: "milling_document_share",
        ar: "سندات المطحنة (عام)",
        en: "Milling documents (master)",
      },
    ],
  },
  {
    icon: MessageSquare,
    ar: "الرسائل العامة",
    en: "General Notices",
    events: [{ key: "general_customer_notice", ar: "رسالة عامة للعميل", en: "General notice" }],
  },
];

const ALL_EVENT_KEYS: CommunicationEventKey[] = [...COMMUNICATION_EVENT_KEYS];

/* -------------------------------------------------------------------------- */
/*                               Small primitives                             */
/* -------------------------------------------------------------------------- */

function Panel({
  icon,
  title,
  meta,
  children,
  className,
  bodyClassName,
}: {
  icon: ReactNode;
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm",
        className,
      )}
    >
      <header className="flex min-h-10 items-center gap-2 border-b border-border/50 px-3 py-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-tone-primary text-tone-primary-fg [&_svg]:size-3.5">
          {icon}
        </span>
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
          {title}
        </h3>
        {meta}
      </header>
      <div className={cn("p-2.5", bodyClassName)}>{children}</div>
    </section>
  );
}

function CountPill({ value, total }: { value: number; total: number }) {
  const full = value === total;
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-full px-2 text-[10.5px] font-semibold tabular-nums",
        full ? "bg-tone-success text-tone-success-fg" : "bg-tone-neutral text-tone-neutral-fg",
      )}
    >
      {value}/{total}
    </span>
  );
}

function TextAction({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3"
    >
      {children}
    </button>
  );
}

function SwitchRow({
  id,
  icon,
  iconClassName,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  icon?: ReactNode;
  iconClassName?: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/50",
        !checked && "opacity-75",
      )}
    >
      {icon ? (
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-md [&_svg]:size-4",
            iconClassName,
          )}
        >
          {icon}
        </span>
      ) : null}
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <span className="block truncate text-xs font-medium text-foreground">{label}</span>
        {hint ? (
          <span className="block truncate text-[11px] leading-4 text-muted-foreground">{hint}</span>
        ) : null}
      </label>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

function StyleSegment({
  value,
  onChange,
  disabled,
  isArabic,
  label,
}: {
  value: MessageStyle;
  onChange: (style: MessageStyle) => void;
  disabled: boolean;
  isArabic: boolean;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border/60 bg-muted/50 p-0.5"
    >
      {STYLE_OPTIONS.map((option) => {
        const active = option.key === value;
        return (
          <button
            key={option.key}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(option.key)}
            className={cn(
              "h-6 min-w-12 rounded-md px-2 text-[11px] font-medium transition-all",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
              active
                ? "bg-card font-semibold text-foreground shadow-sm ring-1 ring-border/60"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {isArabic ? option.shortAr : option.shortEn}
          </button>
        );
      })}
    </div>
  );
}

function StatTile({
  icon,
  tone,
  label,
  value,
}: {
  icon: ReactNode;
  tone: "success" | "info" | "primary" | "warning";
  label: string;
  value: ReactNode;
}) {
  const toneClass = {
    success: "bg-tone-success text-tone-success-fg",
    info: "bg-tone-info text-tone-info-fg",
    primary: "bg-tone-primary text-tone-primary-fg",
    warning: "bg-tone-warning text-tone-warning-fg",
  }[tone];
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border/60 bg-card px-3 py-2 shadow-sm">
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
          toneClass,
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <div className="truncate text-sm font-bold leading-5 text-foreground tabular-nums">
          {value}
        </div>
        <div className="truncate text-[11px] leading-4 text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}

function countSmsSegments(text: string) {
  if (!text) return 0;
  // Arabic / emoji text is sent as UCS-2: 70 chars for one part, 67 per part after that.
  // eslint-disable-next-line no-control-regex
  const unicode = /[^\u0000-\u007f]/.test(text);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return text.length <= single ? 1 : Math.ceil(text.length / multi);
}

/* -------------------------------------------------------------------------- */
/*                                   Section                                  */
/* -------------------------------------------------------------------------- */

export function CommunicationSection({ canEdit, lang }: CommunicationSectionProps) {
  const isArabic = lang === "ar";
  const t = (ar: string, en: string) => (isArabic ? ar : en);
  const { isMillingActive } = useMillingMode();
  const { settings, isLoading, save } = useCommunicationSettings();
  const paymentMethodOverrides = usePaymentMethodOverrides();
  const [draft, setDraft] = useState(settings);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [previewTab, setPreviewTab] = useState<PreviewScenario>("sales_invoice_share");
  const [previewStyle, setPreviewStyle] = useState<MessageStyle | "auto">("auto");
  const [previewChannel, setPreviewChannel] = useState<"whatsapp" | "sms">("whatsapp");
  const [expandedEvent, setExpandedEvent] = useState<CommunicationEventKey | null>(null);
  const [eventSearch, setEventSearch] = useState("");
  const scenarioListRef = useRef<HTMLDivElement>(null);
  const messageScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => setDraft(settings), [settings]);

  const persist = async (next: CommunicationSettings) => {
    setDraft(next);
    setSaveState("saving");
    try {
      await save(next);
      setSaveState("saved");
    } catch (error) {
      setDraft(settings);
      setSaveState("error");
      toast.error(
        error instanceof Error
          ? error.message
          : t("تعذر حفظ إعدادات الرسائل.", "Could not save communication settings."),
      );
    }
  };

  const update = (patch: Partial<CommunicationSettings>) => {
    void persist(normalizeCommunicationSettings({ ...draft, ...patch }));
  };

  /** Text inputs update the preview instantly and save once the user leaves the field. */
  const updateLocal = (patch: Partial<CommunicationSettings>) => {
    setDraft((current) => normalizeCommunicationSettings({ ...current, ...patch }));
  };

  const commitText = () => {
    if (
      draft.customGreeting !== settings.customGreeting ||
      draft.customClosing !== settings.customClosing
    ) {
      void persist(draft);
    }
  };

  const setField = (key: FieldKey, value: boolean) => {
    // المفتاح العام (V1) قد يختلف اسمه عن مفتاح حقل الحدث (V2)، فنحوّله قبل مسح التخصيص.
    // حقل بلا مقابل في الأحداث لا يمس تخصيصاتها (تمرير undefined كان سيمسحها كلها).
    const eventField = legacyFieldToEventField(key);
    update({
      fields: { ...draft.fields, [key]: value },
      v2Events: eventField ? clearEventFieldOverrides(draft, eventField) : draft.v2Events,
    });
  };

  const setAllFields = (value: boolean) =>
    update({
      fields: {
        ...draft.fields,
        ...Object.fromEntries(ALL_FIELD_KEYS.map((key) => [key, value])),
      },
      v2Events: clearEventFieldOverrides(draft),
    });

  const setEvent = (key: CommunicationEventType, value: boolean) =>
    update({ events: { ...draft.events, [key]: value } });

  const setEvents = (keys: CommunicationEventType[], value: boolean) =>
    update({
      events: { ...draft.events, ...Object.fromEntries(keys.map((key) => [key, value])) },
    });

  /**
   * يحدّث إعداد حدث V2 مستقلًا (تفعيل/نمط/حقول) ويزامن مرايا V1
   * (مفاتيح events ونمطات الوحدات) قبل الحفظ.
   */
  const updateEventConfig = (
    eventKey: CommunicationEventKey,
    patch: Partial<EventCommunicationConfig>,
  ) => {
    const current = draft.v2Events?.[eventKey] ?? defaultEventConfig(eventKey);
    const nextConfig: EventCommunicationConfig = {
      ...current,
      ...patch,
      fields: { ...current.fields, ...(patch.fields ?? {}) },
      template: { ...current.template, ...(patch.template ?? {}) },
    };
    const nextV2Events = {
      ...draft.v2Events,
      [eventKey]: nextConfig,
    };
    void persist(syncV1Mirrors({ ...draft, v2Events: nextV2Events }));
  };

  /** نسخة V2 من المسودة — لحساب قيم الحقول الموروثة. */
  const draftV2 = useMemo(() => toSettingsV2(draft), [draft]);

  const setModuleStyle = (key: keyof ModuleStyleSettings, style: MessageStyle) =>
    update({ moduleStyles: { ...draft.moduleStyles, [key]: style } });

  const applyDefaultToAllModules = () =>
    update({
      moduleStyles: Object.fromEntries(
        MODULE_PAGES.map((mod) => [mod.key, draft.defaultStyle]),
      ) as unknown as ModuleStyleSettings,
    });

  /* --------------------------------- Preview -------------------------------- */

  const preview = useMemo(() => {
    const forced =
      previewStyle !== "auto"
        ? previewStyle
        : previewChannel === "sms" && draft.smsPreferCompact
          ? "compact"
          : undefined;

    const scenario = COMMUNICATION_PREVIEW_SCENARIOS[previewTab];
    const context = scenario.buildContext();
    return renderMessage(context, { settings: draft, forcedStyle: forced });
  }, [draft, previewTab, previewStyle, previewChannel]);

  const previewText = previewChannel === "sms" ? (preview.smsText ?? preview.text) : preview.text;
  const previewLines = previewText ? previewText.split("\n").length : 0;
  const smsSegments = countSmsSegments(previewText);
  const previewChannelEnabled = draft.channels[previewChannel];

  const copyPreview = async () => {
    try {
      await navigator.clipboard.writeText(previewText);
      toast.success(t("تم نسخ نص الرسالة", "Message copied"));
    } catch {
      toast.error(t("تعذر النسخ", "Could not copy"));
    }
  };

  /* --------------------------------- Derived -------------------------------- */

  const disabled = !canEdit || isLoading || saveState === "saving";
  const activeChannels = Number(draft.channels.whatsapp) + Number(draft.channels.sms);
  const activeEvents = ALL_EVENT_KEYS.filter((key) => draft.events[key]).length;
  const activeFields = ALL_FIELD_KEYS.filter((key) => draft.fields[key]).length;
  const customizedModules = MODULE_PAGES.filter(
    (mod) => (draft.moduleStyles[mod.key] || draft.defaultStyle) !== draft.defaultStyle,
  ).length;
  const defaultStyleMeta = STYLE_OPTIONS.find((s) => s.key === draft.defaultStyle);

  const statusLabel = isLoading
    ? t("جارٍ التحميل", "Loading")
    : saveState === "saving"
      ? t("جارٍ الحفظ…", "Saving…")
      : saveState === "error"
        ? t("تعذر الحفظ", "Save failed")
        : saveState === "saved"
          ? t("تم الحفظ تلقائياً", "Auto-saved")
          : t("الحفظ تلقائي", "Auto-save on");

  return (
    <div className="flex flex-col gap-3" dir={isArabic ? "rtl" : "ltr"}>
      {/* ------------------------------ Header ------------------------------ */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-tone-success text-tone-success-fg">
          <WhatsAppIcon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold leading-6 text-foreground">
            {t("الرسائل والواتساب", "Messages & WhatsApp")}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {t(
              "شكل ومحتوى الرسائل المرسلة عبر واتساب و SMS من جميع الشاشات",
              "Look and content of WhatsApp & SMS messages sent from every screen",
            )}
          </p>
        </div>
        <span
          role="status"
          aria-live="polite"
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium",
            saveState === "error"
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : saveState === "saved"
                ? "border-transparent bg-tone-success text-tone-success-fg"
                : "border-border/60 bg-muted/50 text-muted-foreground",
          )}
        >
          {saveState === "saving" || isLoading ? (
            <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
          ) : saveState === "error" ? (
            <AlertCircle className="size-3" aria-hidden="true" />
          ) : (
            <Check className="size-3" aria-hidden="true" />
          )}
          {statusLabel}
        </span>
      </div>

      {!canEdit && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-border/60 bg-tone-warning px-3 py-2 text-xs text-tone-warning-fg"
        >
          <Lock className="size-3.5 shrink-0" aria-hidden="true" />
          {t(
            "عرض فقط — تحتاج صلاحية المالك أو المدير لتعديل هذه الإعدادات.",
            "View only — owner or manager access is required to change these settings.",
          )}
        </p>
      )}

      {/* ------------------------------- Stats ------------------------------ */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <StatTile
          tone="success"
          icon={<Smartphone />}
          label={t("القنوات المفعلة", "Active channels")}
          value={`${activeChannels}/2`}
        />
        <StatTile
          tone="primary"
          icon={<Layers />}
          label={t("النمط الافتراضي", "Default style")}
          value={defaultStyleMeta ? t(defaultStyleMeta.ar, defaultStyleMeta.en) : "—"}
        />
        <StatTile
          tone="info"
          icon={<Sliders />}
          label={t("عناصر المحتوى", "Content elements")}
          value={`${activeFields}/${ALL_FIELD_KEYS.length}`}
        />
        <StatTile
          tone="warning"
          icon={<LayoutGrid />}
          label={t("القوالب المفعلة", "Active templates")}
          value={`${activeEvents}/${ALL_EVENT_KEYS.length}`}
        />
      </div>

      {/* ------------------------------- Body ------------------------------- */}
      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]">
        <div className="flex min-w-0 flex-col gap-3">
          {/* Channels + default style */}
          <div className="grid gap-3 md:grid-cols-2">
            <Panel
              icon={<MessageSquareText />}
              title={t("قنوات الإرسال", "Delivery channels")}
              meta={<CountPill value={activeChannels} total={2} />}
              bodyClassName="space-y-0.5 p-1.5"
            >
              <SwitchRow
                id="comm-whatsapp"
                icon={<WhatsAppIcon />}
                iconClassName="bg-tone-success text-tone-success-fg"
                label={t("واتساب", "WhatsApp")}
                hint={t("مشاركة الرسائل بتنسيق كامل", "Share fully formatted messages")}
                checked={draft.channels.whatsapp}
                disabled={disabled}
                onChange={(value) => update({ channels: { ...draft.channels, whatsapp: value } })}
              />
              <SwitchRow
                id="comm-sms"
                icon={<Smartphone />}
                iconClassName="bg-tone-info text-tone-info-fg"
                label={t("رسائل SMS", "SMS")}
                hint={t("رسائل نصية قصيرة للجوال", "Short text messages")}
                checked={draft.channels.sms}
                disabled={disabled}
                onChange={(value) => update({ channels: { ...draft.channels, sms: value } })}
              />
              <div className="mx-2 my-1 border-t border-dashed border-border/60" />
              <SwitchRow
                id="comm-sms-compact"
                label={t("النمط الموجز تلقائياً في SMS", "Auto compact style for SMS")}
                hint={t("يقلل عدد الأحرف وتكلفة الرسالة", "Fewer characters, lower cost")}
                checked={draft.smsPreferCompact}
                disabled={disabled || !draft.channels.sms}
                onChange={(value) => update({ smsPreferCompact: value })}
              />
            </Panel>

            <Panel
              icon={<Layers />}
              title={t("النمط الافتراضي للرسائل", "Default message style")}
              bodyClassName="p-1.5"
            >
              <div
                role="radiogroup"
                aria-label={t("النمط الافتراضي", "Default style")}
                className="space-y-1"
              >
                {STYLE_OPTIONS.map((style) => {
                  const selected = draft.defaultStyle === style.key;
                  const Icon = style.icon;
                  return (
                    <button
                      key={style.key}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={disabled}
                      onClick={() => update({ defaultStyle: style.key })}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg border px-2 py-1.5 text-start transition-all",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60",
                        selected
                          ? "border-primary/50 bg-primary/10"
                          : "border-transparent hover:bg-muted/50",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-7 shrink-0 place-items-center rounded-md [&_svg]:size-3.5",
                          selected
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        <Icon />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-foreground">
                            {t(style.ar, style.en)}
                          </span>
                          <span className="rounded bg-muted px-1 text-[10px] font-medium text-muted-foreground">
                            {t(style.sizeAr, style.sizeEn)}
                          </span>
                        </span>
                        <span className="block truncate text-[11px] leading-4 text-muted-foreground">
                          {t(style.descAr, style.descEn)}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "grid size-4 shrink-0 place-items-center rounded-full border",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border",
                        )}
                        aria-hidden="true"
                      >
                        {selected ? <Check className="size-2.5" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Panel>
          </div>

          {/* Per-screen styles */}
          <Panel
            icon={<LayoutGrid />}
            title={t("نمط الرسالة لكل شاشة", "Style per screen")}
            meta={
              <div className="flex items-center gap-1.5">
                {customizedModules > 0 ? (
                  <span className="text-[11px] text-muted-foreground">
                    {t(`${customizedModules} مخصصة`, `${customizedModules} custom`)}
                  </span>
                ) : null}
                <TextAction
                  onClick={applyDefaultToAllModules}
                  disabled={disabled || customizedModules === 0}
                >
                  <RotateCcw aria-hidden="true" />
                  {t("توحيد بالافتراضي", "Reset to default")}
                </TextAction>
              </div>
            }
            bodyClassName="p-0"
          >
            <ul className="grid gap-px bg-border/50 lg:grid-cols-2">
              {MODULE_PAGES.filter((mod) => isMillingActive || mod.key !== "milling_custody").map(
                (mod) => {
                  const Icon = mod.icon;
                  const value = draft.moduleStyles[mod.key] || draft.defaultStyle;
                  const custom = value !== draft.defaultStyle;
                  return (
                    <li
                      key={mod.key}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 bg-card px-3 py-2 transition-colors hover:bg-muted/30 lg:last:odd:col-span-2"
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground [&_svg]:size-3.5">
                        <Icon aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-foreground">
                            {t(mod.ar, mod.en)}
                          </span>
                          {custom ? (
                            <span className="rounded bg-tone-primary px-1 text-[10px] font-medium text-tone-primary-fg">
                              {t("مخصص", "Custom")}
                            </span>
                          ) : null}
                        </div>
                        <p className="truncate text-[11px] leading-4 text-muted-foreground">
                          {t(mod.descAr, mod.descEn)}
                        </p>
                      </div>
                      <StyleSegment
                        value={value}
                        onChange={(style) => setModuleStyle(mod.key, style)}
                        disabled={disabled}
                        isArabic={isArabic}
                        label={t(mod.ar, mod.en)}
                      />
                    </li>
                  );
                },
              )}
            </ul>
          </Panel>

          {/* Content fields + greeting/closing */}
          <div className="grid gap-3 md:grid-cols-2">
            <Panel
              icon={<Sliders />}
              title={t("الافتراضيات العامة للمحتوى", "Default content settings")}
              meta={
                <div className="flex items-center gap-1">
                  <CountPill value={activeFields} total={ALL_FIELD_KEYS.length} />
                  <TextAction
                    onClick={() => setAllFields(activeFields !== ALL_FIELD_KEYS.length)}
                    disabled={disabled}
                  >
                    {activeFields === ALL_FIELD_KEYS.length
                      ? t("إخفاء الكل", "None")
                      : t("إظهار الكل", "All")}
                  </TextAction>
                </div>
              }
              bodyClassName="space-y-2.5"
            >
              <p className="rounded-lg border border-dashed border-border/70 bg-muted/20 px-2 py-1.5 text-[11px] leading-4 text-muted-foreground">
                {t(
                  "هذه القيم افتراضية فقط. لتعديل رسالة صفحة محددة افتح الصفحة من قائمة القوالب وعدّل حقولها؛ التعديل هناك يطبق على تلك الصفحة فقط.",
                  "These values are defaults only. Expand a page in the templates list to customize its fields; that change applies to that page only.",
                )}
              </p>
              {FIELD_GROUPS.map((group) => (
                <div key={group.en}>
                  <div className="mb-1 px-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {t(group.ar, group.en)}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {group.fields.map((field) => {
                      const on = draft.fields[field.key];
                      return (
                        <button
                          key={field.key}
                          type="button"
                          aria-pressed={on}
                          title={t(field.hintAr, field.hintEn)}
                          disabled={disabled}
                          onClick={() => setField(field.key, !on)}
                          className={cn(
                            "flex min-h-8 min-w-0 items-center gap-1 rounded-lg border px-1.5 py-1 text-start text-[11px] font-medium transition-all",
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60",
                            on
                              ? "border-primary/40 bg-primary/10 text-foreground"
                              : "border-border/60 bg-transparent text-muted-foreground line-through decoration-muted-foreground/40 hover:bg-muted/50",
                          )}
                        >
                          <span
                            className={cn(
                              "grid size-3.5 shrink-0 place-items-center rounded-sm border",
                              on
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border",
                            )}
                            aria-hidden="true"
                          >
                            {on ? <Check className="size-2.5" /> : null}
                          </span>
                          <span className="min-w-0 truncate">{t(field.ar, field.en)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </Panel>

            <Panel
              icon={<Sparkles />}
              title={t("التحية والخاتمة", "Greeting & closing")}
              bodyClassName="space-y-2"
            >
              {(
                [
                  {
                    id: "comm-greeting",
                    fieldKey: "showGreeting" as const,
                    textKey: "customGreeting" as const,
                    label: t("افتتاحية الرسالة", "Opening line"),
                    placeholder: t("السلام عليكم ورحمة الله وبركاته،", "Hello, and warm regards."),
                  },
                  {
                    id: "comm-closing",
                    fieldKey: "showClosing" as const,
                    textKey: "customClosing" as const,
                    label: t("خاتمة الرسالة", "Closing line"),
                    placeholder: t(
                      "شكراً لتعاملكم معنا — نسعد بخدمتكم دائماً ✨",
                      "Thank you for your business ✨",
                    ),
                  },
                ] as const
              ).map((row) => {
                const on = draft.fields[row.fieldKey];
                return (
                  <div key={row.id} className="rounded-lg border border-border/60 bg-muted/20 p-2">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label
                        htmlFor={`${row.id}-switch`}
                        className="text-xs font-medium text-foreground"
                      >
                        {row.label}
                      </label>
                      <Switch
                        id={`${row.id}-switch`}
                        checked={on}
                        disabled={disabled}
                        onCheckedChange={(value) => setField(row.fieldKey, value)}
                      />
                    </div>
                    <Input
                      id={row.id}
                      aria-label={row.label}
                      value={draft[row.textKey]}
                      onChange={(event) => updateLocal({ [row.textKey]: event.target.value })}
                      onBlur={commitText}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.currentTarget.blur();
                      }}
                      placeholder={row.placeholder}
                      disabled={!canEdit || isLoading || !on}
                      className="h-8 bg-card text-xs"
                    />
                  </div>
                );
              })}
              <SwitchRow
                id="comm-separators"
                label={t("الفواصل التجميلية ━━━", "Decorative dividers ━━━")}
                hint={t("خطوط تفصل الترويسة عن البيانات", "Lines between header and body")}
                checked={draft.showSeparators}
                disabled={disabled}
                onChange={(value) => update({ showSeparators: value })}
              />
            </Panel>
          </div>

          {/* Event templates */}
          <Panel
            icon={<Smartphone />}
            title={t("القوالب المفعلة حسب العملية", "Enabled templates")}
            meta={
              <div className="flex items-center gap-1">
                <CountPill value={activeEvents} total={ALL_EVENT_KEYS.length} />
                <TextAction
                  onClick={() => setEvents(ALL_EVENT_KEYS, activeEvents !== ALL_EVENT_KEYS.length)}
                  disabled={disabled}
                >
                  {activeEvents === ALL_EVENT_KEYS.length
                    ? t("تعطيل الكل", "Disable all")
                    : t("تفعيل الكل", "Enable all")}
                </TextAction>
              </div>
            }
            bodyClassName="p-2"
          >
            <div className="mb-2 flex items-center gap-2">
              <Input
                value={eventSearch}
                onChange={(event) => setEventSearch(event.target.value)}
                placeholder={t("ابحث عن صفحة أو رسالة…", "Search pages or messages…")}
                aria-label={t("بحث في صفحات الرسائل", "Search communication pages")}
                className="h-8 bg-card text-xs"
              />
              {eventSearch.trim() ? (
                <TextAction onClick={() => setEventSearch("")} disabled={disabled}>
                  {t("مسح", "Clear")}
                </TextAction>
              ) : null}
            </div>
            <p className="mb-2 px-1 text-[11px] text-muted-foreground">
              {t(
                "إيقاف القالب يخفي زر إرساله من شاشته فقط دون التأثير على بقية العمليات.",
                "Turning a template off hides its send button on that screen only.",
              )}
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {COMMUNICATION_EVENT_KEYS.filter((eventKey) => {
                if (!isMillingActive && eventKey.startsWith("milling_")) return false;
                if (!eventSearch.trim()) return true;
                const def = EVENT_DEFINITIONS[eventKey];
                const query = eventSearch.trim().toLocaleLowerCase();
                return `${def.ar} ${def.en} ${getCommunicationTemplateKey(eventKey)}`
                  .toLocaleLowerCase()
                  .includes(query);
              }).map((eventKey) => {
                const def = EVENT_DEFINITIONS[eventKey];
                const enabled = draft.events[eventKey] !== false;
                const v2Config = draft.v2Events?.[eventKey];
                const expanded = expandedEvent === eventKey;
                return (
                  <div
                    key={eventKey}
                    className={cn(
                      "rounded-lg border bg-muted/20 transition-colors",
                      expanded ? "border-primary/40 bg-card" : "border-border/60",
                      !enabled && "opacity-75",
                    )}
                  >
                    <div className="flex items-center gap-2 px-2 py-1.5">
                      <Switch
                        id={`comm-event-${eventKey}`}
                        checked={enabled}
                        disabled={disabled}
                        onCheckedChange={(value) => updateEventConfig(eventKey, { enabled: value })}
                      />
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => {
                          setExpandedEvent(expanded ? null : eventKey);
                          setPreviewTab(eventKey);
                        }}
                        className="group min-w-0 flex-1 text-start"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="block min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
                            {t(def.ar, def.en)}
                          </span>
                          <ChevronDown
                            className={cn(
                              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-500 ease-out group-hover:text-foreground",
                              expanded && "rotate-180 text-primary",
                            )}
                          />
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {t(
                            `${def.fields.length} حقل · نمط ${
                              v2Config?.style === "inherit" || !v2Config
                                ? "توريث"
                                : v2Config.style === "detailed"
                                  ? "مفصلة"
                                  : v2Config.style === "standard"
                                    ? "قياسية"
                                    : "موجزة"
                            }`,
                            `${def.fields.length} fields · ${getCommunicationTemplateKey(eventKey)} · ${
                              v2Config?.style === "inherit" || !v2Config
                                ? "inherit style"
                                : v2Config.style
                            }`,
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab(eventKey)}
                        title={t("معاينة هذا الحدث", "Preview this event")}
                        className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Eye className="size-3.5" />
                      </button>
                    </div>

                    <div
                      aria-hidden={!expanded}
                      className={cn(
                        "overflow-hidden border-t border-border/50 transition-[max-height,opacity] duration-500 ease-out",
                        expanded
                          ? "max-h-[1600px] opacity-100"
                          : "max-h-0 border-t-transparent opacity-0",
                      )}
                    >
                      <div className="space-y-2 p-2">
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-gradient-to-l from-muted/70 via-muted/30 to-transparent p-1.5 shadow-sm">
                          <div className="min-w-0 px-1">
                            <span className="block text-[11px] font-semibold text-foreground">
                              {t("حالة العملية", "Operation status")}
                            </span>
                            <span className="block truncate text-[10px] text-muted-foreground">
                              {enabled
                                ? t("الرسالة مفعلة لهذه الصفحة", "Message is enabled for this page")
                                : t(
                                    "الرسالة متوقفة لهذه الصفحة",
                                    "Message is disabled for this page",
                                  )}
                            </span>
                          </div>
                          <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border/60 bg-card/80 p-1">
                            <button
                              type="button"
                              aria-pressed={enabled}
                              disabled={disabled}
                              onClick={() => updateEventConfig(eventKey, { enabled: true })}
                              className={cn(
                                "h-7 rounded-md px-2.5 text-[10.5px] font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50",
                                enabled
                                  ? "bg-emerald-500 text-white shadow-[0_4px_14px_-4px_rgba(16,185,129,0.8)]"
                                  : "text-muted-foreground hover:bg-emerald-500/10 hover:text-emerald-600",
                              )}
                            >
                              {t("تشغيل", "Enable")}
                            </button>
                            <button
                              type="button"
                              aria-pressed={!enabled}
                              disabled={disabled}
                              onClick={() => updateEventConfig(eventKey, { enabled: false })}
                              className={cn(
                                "h-7 rounded-md px-2.5 text-[10.5px] font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50",
                                !enabled
                                  ? "bg-rose-500 text-white shadow-[0_4px_14px_-4px_rgba(244,63,94,0.8)]"
                                  : "text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600",
                              )}
                            >
                              {t("إيقاف", "Disable")}
                            </button>
                          </div>
                        </div>
                        {/* نمط الحدث */}
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-muted-foreground">
                            {t("النمط", "Style")}
                          </span>
                          <div className="inline-flex items-center gap-0.5 rounded-lg border border-border/60 bg-muted/50 p-0.5">
                            {(
                              [
                                { key: "inherit", ar: "توريث", en: "Inherit" },
                                { key: "detailed", ar: "مفصلة", en: "Full" },
                                { key: "standard", ar: "قياسية", en: "Std" },
                                { key: "compact", ar: "موجزة", en: "Short" },
                              ] as const
                            ).map((option) => (
                              <button
                                key={option.key}
                                type="button"
                                aria-pressed={(v2Config?.style ?? "inherit") === option.key}
                                disabled={disabled}
                                onClick={() => updateEventConfig(eventKey, { style: option.key })}
                                className={cn(
                                  "h-6 rounded-md px-1.5 text-[10.5px] font-medium transition-all disabled:opacity-50",
                                  (v2Config?.style ?? "inherit") === option.key
                                    ? "bg-card text-foreground shadow-sm ring-1 ring-border/60"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {t(option.ar, option.en)}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* قنوات مستقلة لهذا الحدث */}
                        <div className="grid gap-2 border-t border-border/50 pt-2 sm:grid-cols-2">
                          {(["whatsapp", "sms"] as const).map((channel) => {
                            const override = v2Config?.channelOverrides?.[channel];
                            const mode =
                              override === undefined ? "inherit" : override ? "on" : "off";
                            const label = channel === "whatsapp" ? t("واتساب", "WhatsApp") : "SMS";
                            return (
                              <div
                                key={channel}
                                className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-2 py-1.5"
                              >
                                <span className="text-[11px] font-medium text-foreground">
                                  {label}
                                </span>
                                <div className="inline-flex items-center gap-0.5 rounded-md border border-border/60 bg-muted/50 p-0.5">
                                  {(
                                    [
                                      { key: "inherit", ar: "موروث", en: "Inherit" },
                                      { key: "on", ar: "مفعّل", en: "On" },
                                      { key: "off", ar: "متوقف", en: "Off" },
                                    ] as const
                                  ).map((option) => (
                                    <button
                                      key={option.key}
                                      type="button"
                                      aria-pressed={mode === option.key}
                                      disabled={disabled}
                                      onClick={() =>
                                        updateEventConfig(eventKey, {
                                          channelOverrides: {
                                            ...v2Config?.channelOverrides,
                                            [channel]:
                                              option.key === "inherit"
                                                ? undefined
                                                : option.key === "on",
                                          },
                                        })
                                      }
                                      className={cn(
                                        "h-5 rounded px-1.5 text-[10px] font-medium disabled:opacity-50",
                                        mode === option.key
                                          ? "bg-card text-foreground shadow-sm ring-1 ring-border/60"
                                          : "text-muted-foreground hover:text-foreground",
                                      )}
                                    >
                                      {t(option.ar, option.en)}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* تحية وخاتمة مستقلة لهذا الحدث */}
                        <div className="grid gap-2 border-t border-border/50 pt-2 sm:grid-cols-2">
                          {(
                            [
                              {
                                key: "greeting" as const,
                                textKey: "greetingText" as const,
                                label: t("تحية الصفحة", "Page greeting"),
                              },
                              {
                                key: "closing" as const,
                                textKey: "closingText" as const,
                                label: t("خاتمة الصفحة", "Page closing"),
                              },
                            ] as const
                          ).map((row) => {
                            const template =
                              v2Config?.template ?? defaultEventConfig(eventKey).template;
                            const mode = template[row.key];
                            return (
                              <div
                                key={row.key}
                                className="rounded-lg border border-border/60 bg-muted/20 p-2"
                              >
                                <div className="mb-1.5 flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-medium text-foreground">
                                    {row.label}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={disabled}
                                    onClick={() =>
                                      updateEventConfig(eventKey, {
                                        template: {
                                          ...template,
                                          [row.key]: mode === "inherit" ? "custom" : "inherit",
                                        },
                                      })
                                    }
                                    className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                                  >
                                    {mode === "inherit"
                                      ? t("تخصيص", "Customize")
                                      : t("استخدام الافتراضي", "Use default")}
                                  </button>
                                </div>
                                <Input
                                  value={
                                    template[row.textKey] ??
                                    (row.key === "greeting"
                                      ? draft.customGreeting
                                      : draft.customClosing)
                                  }
                                  disabled={disabled || mode === "inherit" || mode === "none"}
                                  onChange={(event) =>
                                    updateEventConfig(eventKey, {
                                      template: {
                                        ...template,
                                        [row.key]: "custom",
                                        [row.textKey]: event.target.value,
                                      },
                                    })
                                  }
                                  className="h-8 bg-card text-xs"
                                />
                              </div>
                            );
                          })}
                        </div>

                        {/* حقول هذا الحدث فقط — من سجل الحدث */}
                        <div className="grid gap-x-3 gap-y-0.5 sm:grid-cols-2">
                          {def.fields.map((fieldKey) => {
                            const checked =
                              v2Config?.fields?.[fieldKey] ??
                              resolveEventFields(
                                draftV2,
                                eventKey,
                                draft.fields as unknown as Record<string, unknown>,
                                v2Config?.fields,
                              )[fieldKey];
                            return (
                              <SwitchRow
                                key={fieldKey}
                                id={`comm-field-${eventKey}-${fieldKey}`}
                                label={t(FIELD_LABELS[fieldKey].ar, FIELD_LABELS[fieldKey].en)}
                                checked={checked}
                                disabled={disabled}
                                onChange={(value) =>
                                  updateEventConfig(eventKey, {
                                    fields: {
                                      ...v2Config?.fields,
                                      [fieldKey]: value,
                                    },
                                  })
                                }
                              />
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>

        {/* ----------------------------- Preview ---------------------------- */}
        <aside className="min-w-0 xl:sticky xl:top-3">
          <Panel
            icon={<Eye />}
            title={t("معاينة مباشرة", "Live preview")}
            meta={
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-border/60 bg-muted/50 p-0.5">
                {(["whatsapp", "sms"] as const).map((channel) => (
                  <button
                    key={channel}
                    type="button"
                    aria-pressed={previewChannel === channel}
                    onClick={() => setPreviewChannel(channel)}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-all [&_svg]:size-3",
                      previewChannel === channel
                        ? "bg-card text-foreground shadow-sm ring-1 ring-border/60"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {channel === "whatsapp" ? <WhatsAppIcon /> : <Smartphone />}
                    {channel === "whatsapp" ? t("واتساب", "WhatsApp") : "SMS"}
                  </button>
                ))}
              </div>
            }
            bodyClassName="space-y-2"
          >
            {/* Scenario — كل حدث له معاينة من سجل السيناريوهات */}
            <div
              ref={scenarioListRef}
              tabIndex={0}
              role="listbox"
              aria-label={t("الصفحة التي ستتم معاينتها", "Page to preview")}
              className="grid max-h-40 grid-cols-2 gap-1 overflow-y-auto overscroll-contain touch-pan-y custom-scrollbar sm:grid-cols-3"
            >
              {Object.values(COMMUNICATION_PREVIEW_SCENARIOS)
                .filter((scenario) => isMillingActive || !scenario.event.startsWith("milling_"))
                .map((scenario) => {
                  const active = previewTab === scenario.event;
                  return (
                    <button
                      key={scenario.event}
                      type="button"
                      role="option"
                      aria-pressed={active}
                      aria-selected={active}
                      onClick={() => setPreviewTab(scenario.event)}
                      className={cn(
                        "flex h-8 items-center justify-center gap-1 rounded-lg border px-1.5 text-[10.5px] font-medium transition-all truncate",
                        active
                          ? "border-primary/50 bg-primary/10 text-foreground"
                          : "border-border/60 text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                      )}
                    >
                      {t(scenario.titleAr, scenario.titleEn)}
                    </button>
                  );
                })}
            </div>

            {/* Style override */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">{t("النمط", "Style")}</span>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-border/60 bg-muted/50 p-0.5">
                {(
                  [
                    { key: "auto", ar: "حسب الشاشة", en: "Auto" },
                    { key: "detailed", ar: "مفصلة", en: "Full" },
                    { key: "standard", ar: "قياسية", en: "Std" },
                    { key: "compact", ar: "موجزة", en: "Short" },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={previewStyle === option.key}
                    onClick={() => setPreviewStyle(option.key)}
                    className={cn(
                      "h-6 rounded-md px-1.5 text-[10.5px] font-medium transition-all",
                      previewStyle === option.key
                        ? "bg-card text-foreground shadow-sm ring-1 ring-border/60"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(option.ar, option.en)}
                  </button>
                ))}
              </div>
            </div>

            {/* Phone-like chat */}
            <div className="overflow-hidden rounded-xl border border-border/60">
              <div className="flex items-center gap-2 border-b border-border/50 bg-muted/40 px-2.5 py-1.5">
                <span className="grid size-7 place-items-center rounded-full bg-tone-success text-[11px] font-bold text-tone-success-fg">
                  فج
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-xs font-semibold text-foreground">فيصل الجماعي</div>
                  <div className="truncate text-[10.5px] text-muted-foreground" dir="ltr">
                    +967 771 234 567
                  </div>
                </div>
                <button
                  type="button"
                  onClick={copyPreview}
                  disabled={!previewText}
                  aria-label={t("نسخ نص الرسالة", "Copy message")}
                  className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                >
                  <Copy className="size-3.5" />
                </button>
              </div>

              <div
                ref={messageScrollRef}
                tabIndex={0}
                className="max-h-[52vh] min-h-48 overflow-y-auto overscroll-contain touch-pan-y bg-muted/30 p-2.5 custom-scrollbar"
                aria-label={t("نص الرسالة المعاينة", "Preview message text")}
              >
                {!previewChannelEnabled ? (
                  <div className="grid min-h-40 place-items-center text-center text-xs text-muted-foreground">
                    {previewChannel === "whatsapp"
                      ? t("قناة واتساب متوقفة حالياً", "WhatsApp channel is off")
                      : t("قناة SMS متوقفة حالياً", "SMS channel is off")}
                  </div>
                ) : previewText ? (
                  <div
                    className={cn(
                      "ms-auto w-fit max-w-[95%] rounded-xl rounded-ss-sm px-3 py-2 shadow-sm",
                      previewChannel === "whatsapp"
                        ? "bg-tone-success"
                        : "bg-card ring-1 ring-border/60",
                    )}
                  >
                    <pre className="whitespace-pre-wrap break-words font-sans text-[12px] leading-[1.7] text-foreground">
                      {previewText}
                    </pre>
                    <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
                      <span dir="ltr">10:24</span>
                      <CheckCheck className="size-3 text-tone-info-fg" aria-hidden="true" />
                    </div>
                  </div>
                ) : (
                  <div className="grid min-h-40 place-items-center text-center text-xs text-muted-foreground">
                    {t("هذا القالب معطل من قائمة القوالب.", "This template is currently disabled.")}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 divide-x divide-border/50 border-t border-border/50 text-center rtl:divide-x-reverse">
                {[
                  { label: t("حرف", "chars"), value: previewText.length },
                  { label: t("سطر", "lines"), value: previewLines },
                  { label: t("رسالة SMS", "SMS parts"), value: smsSegments },
                ].map((stat) => (
                  <div key={stat.label} className="py-1.5">
                    <div className="text-xs font-bold tabular-nums text-foreground">
                      {stat.value}
                    </div>
                    <div className="text-[10px] text-muted-foreground">{stat.label}</div>
                  </div>
                ))}
              </div>
            </div>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
