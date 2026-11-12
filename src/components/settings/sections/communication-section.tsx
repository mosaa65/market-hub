import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  Eye,
  FileText,
  Layers,
  LayoutGrid,
  LoaderCircle,
  MessageCircle,
  MessageSquareText,
  Receipt,
  Settings2,
  Sliders,
  Smartphone,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import {
  normalizeCommunicationSettings,
  type CommunicationSettings,
  type ModuleStyleSettings,
} from "@/lib/communication/settings";
import { useCommunicationSettings } from "@/lib/communication/settings-store";
import type { CommunicationEventType, MessageStyle } from "@/lib/communication/types";

interface CommunicationSectionProps {
  canEdit: boolean;
  lang: string;
}

const STYLE_OPTIONS: Array<{
  key: MessageStyle;
  labelAr: string;
  labelEn: string;
  descAr: string;
  descEn: string;
}> = [
  {
    key: "detailed",
    labelAr: "مفصلة واحترافية (كبيرة)",
    labelEn: "Detailed & Professional (Large)",
    descAr: "تنسيق متكامل بالفواصل التجميلية، الأيقونات، تفاصيل الأصناف، والأرصدة.",
    descEn: "Full layout with decorative borders, emojis, line items, and balances.",
  },
  {
    key: "standard",
    labelAr: "قياسية ومتوازنة (متوسطة)",
    labelEn: "Standard & Balanced (Medium)",
    descAr: "رسالة واضحة وأنيقة بدون فواصل ثقيلة، مناسبة للمراسلات اليومية.",
    descEn: "Clean and neat layout without heavy borders, suitable for regular notices.",
  },
  {
    key: "compact",
    labelAr: "موجزة ومختصرة (صغيرة)",
    labelEn: "Compact & Brief (Small)",
    descAr: "فقرة واحدة مركزة توفر تكلفة رسائل SMS وتناسب الإشعارات السريعة.",
    descEn: "Concise single-block format optimized for SMS character limits.",
  },
];

const MODULE_PAGES: Array<{
  key: keyof ModuleStyleSettings;
  labelAr: string;
  labelEn: string;
  descAr: string;
  descEn: string;
}> = [
  {
    key: "pos_sales",
    labelAr: "نقطة البيع وفواتير المبيعات",
    labelEn: "POS & Sales Invoices",
    descAr: "شاشات المبيعات وإصدار الفواتير ومشاركتها مع العملاء.",
    descEn: "Point of sale and sales invoices shared with customers.",
  },
  {
    key: "collections",
    labelAr: "التحصيل وسندات القبض",
    labelEn: "Collections & Receipts",
    descAr: "شاشة استلام الدفعات وسندات القبض وإشعارات التحصيل.",
    descEn: "Payment collection sheets and receipts sent to customers.",
  },
  {
    key: "milling_custody",
    labelAr: "المطحنة وإدارة الأمانات",
    labelEn: "Milling & Custody",
    descAr: "سندات استلام الحبوب، طحن الأمانات، وتسليم النواتج والمتبقي.",
    descEn: "Grain intake, milling, and custody delivery balance vouchers.",
  },
  {
    key: "debts_statements",
    labelAr: "الديون وكشوفات الحساب",
    labelEn: "Debts & Statements",
    descAr: "تذكير العملاء بالديون ومشاركة ملخصات كشف الحساب.",
    descEn: "Customer debt reminders and account statement summaries.",
  },
  {
    key: "purchases",
    labelAr: "المشتريات والموردين",
    labelEn: "Purchases & Suppliers",
    descAr: "فواتير المشتريات وإشعارات حسابات الموردين.",
    descEn: "Purchase invoices and supplier balance notices.",
  },
];

const FIELD_OPTIONS = [
  {
    key: "showCustomerName",
    ar: "اسم العميل",
    en: "Customer name",
    descriptionAr: "إظهار اسم المستلم في بداية الرسالة.",
    descriptionEn: "Show the recipient name near the start of the message.",
  },
  {
    key: "showPrices",
    ar: "الأسعار والمبالغ",
    en: "Prices and amounts",
    descriptionAr: "إظهار الإجماليات والمدفوعات والأجور في جميع القوالب.",
    descriptionEn: "Include invoice totals, payments, and service fees in templates.",
  },
  {
    key: "showBalances",
    ar: "الأرصدة المتبقية",
    en: "Outstanding balances",
    descriptionAr: "إظهار الرصيد المتبقي وحالة الحساب.",
    descriptionEn: "Include remaining balances and account status.",
  },
  {
    key: "showDates",
    ar: "التواريخ والفترات",
    en: "Dates and periods",
    descriptionAr: "إظهار تاريخ السند أو فترة كشف الحساب بشكل صحيح دائماً.",
    descriptionEn: "Include valid document dates or statement periods.",
  },
  {
    key: "showReferences",
    ar: "أرقام المراجع والسندات",
    en: "Reference numbers",
    descriptionAr: "إظهار أرقام الفواتير والسندات وعدد الحركات.",
    descriptionEn: "Include invoice and receipt numbers and transaction counts.",
  },
  {
    key: "showPaymentMethods",
    ar: "طريقة الدفع",
    en: "Payment method",
    descriptionAr: "إظهار وسيلة الدفع (نقداً، تحويل بنكي، شبكة، آجل).",
    descriptionEn: "Include the payment method in receipts.",
  },
  {
    key: "showQuantities",
    ar: "الكميات والأوزان",
    en: "Quantities and weights",
    descriptionAr: "إظهار الأكياس والأوزان والنواتج ورصيد الأمانة المتبقي طرفنا.",
    descriptionEn: "Include bags, weights, outputs, and remaining custody balance.",
  },
  {
    key: "showCompanyName",
    ar: "اسم المنشأة",
    en: "Company name",
    descriptionAr: "إظهار اسم منشأتك كترويسة للرسالة.",
    descriptionEn: "Show your company name as the message heading.",
  },
  {
    key: "showCompanyPhone",
    ar: "هاتف المنشأة",
    en: "Company phone",
    descriptionAr: "إضافة رقم المنشأة في التوقيع عند توفره.",
    descriptionEn: "Add the company phone to the signature when available.",
  },
] as const;

const EVENT_OPTIONS: Array<{ key: CommunicationEventType; ar: string; en: string }> = [
  {
    key: "milling_document_share",
    ar: "سندات المطحنة والأمانات",
    en: "Milling and custody documents",
  },
  { key: "invoice_created", ar: "إصدار فاتورة مبيعات", en: "Invoice issued" },
  { key: "invoice_share", ar: "مشاركة فاتورة مبيعات", en: "Share sales invoice" },
  { key: "payment_received", ar: "إشعار استلام دفعة (سند قبض)", en: "Payment receipt" },
  { key: "payment_request", ar: "طلب سداد مستحقات", en: "Payment request" },
  { key: "debt_reminder", ar: "تذكير بالرصيد المستحق", en: "Balance reminder" },
  { key: "statement_share", ar: "ملخص كشف الحساب", en: "Account statement summary" },
  {
    key: "purchase_invoice_share",
    ar: "إشعار فاتورة مشتريات للمورد",
    en: "Purchase invoice notice",
  },
  { key: "supplier_notice", ar: "إشعار حساب المورد", en: "Supplier account notice" },
  { key: "general_customer_notice", ar: "رسالة عامة للعميل", en: "General customer notice" },
];

function ToggleRow({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-4 rounded-xl border border-border/70 bg-background/70 p-3">
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer text-sm font-medium text-foreground">
          {label}
        </label>
        <p id={`${id}-description`} className="mt-1 text-xs leading-5 text-muted-foreground">
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        aria-describedby={`${id}-description`}
      />
    </div>
  );
}

export function CommunicationSection({ canEdit, lang }: CommunicationSectionProps) {
  const isArabic = lang === "ar";
  const { settings, isLoading, save } = useCommunicationSettings();
  const [draft, setDraft] = useState(settings);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [previewTab, setPreviewTab] = useState<"custody" | "sales" | "collection">("custody");
  const [previewStyle, setPreviewStyle] = useState<MessageStyle | "auto">("auto");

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
          : isArabic
            ? "تعذر حفظ إعدادات الرسائل."
            : "Could not save communication settings.",
      );
    }
  };

  const preview = useMemo(() => {
    const forced = previewStyle === "auto" ? undefined : previewStyle;

    if (previewTab === "custody") {
      const context = buildUnifiedContext({
        event: "milling_document_share",
        moduleKey: "milling_custody",
        language: isArabic ? "ar" : "en",
        style: forced,
        customer: {
          id: "preview-cust",
          name: "فيصل الجماعي",
          phone: "771234567",
        },
        milling: {
          stage: "delivery",
          ticketNumber: "CD-202611-0011",
          date: new Date().toISOString(),
          status: "delivered",
          items: [
            {
              name: "حبوب بُر سمراء كيس 50 كيلوجرام",
              bags: 10,
              weightKg: 500,
              remainingBags: 40,
            },
          ],
        },
        millingDocumentNumber: "CD-202611-0011",
      });
      return renderMessage(context, { settings: draft, forcedStyle: forced });
    }

    if (previewTab === "sales") {
      const context = buildUnifiedContext({
        event: "invoice_share",
        moduleKey: "pos_sales",
        language: isArabic ? "ar" : "en",
        style: forced,
        customer: {
          id: "preview-sales",
          name: "فيصل الجماعي",
          phone: "771234567",
          balance: 20000,
        },
        invoice: {
          id: "inv-preview",
          invoiceNumber: "INV-202611-0012",
          date: new Date().toISOString(),
          total: 50000,
          paid: 30000,
          remaining: 20000,
          status: "partial",
        },
        payment: {
          receiptNumber: "INV-202611-0012",
          date: new Date().toISOString(),
          amount: 30000,
          method: "cash",
          remainingBalance: 20000,
        },
      });
      return renderMessage(context, { settings: draft, forcedStyle: forced });
    }

    // collection preview
    const context = buildUnifiedContext({
      event: "payment_received",
      moduleKey: "collections",
      language: isArabic ? "ar" : "en",
      style: forced,
      customer: {
        id: "preview-coll",
        name: "فيصل الجماعي",
        phone: "771234567",
        balance: 5000,
      },
      payment: {
        receiptNumber: "REC-202611-0089",
        date: new Date().toISOString(),
        amount: 15000,
        method: "cash",
        remainingBalance: 5000,
        invoiceNumber: "INV-202611-0012",
        notes: "دفعة نقدية من الحساب",
      },
    });
    return renderMessage(context, { settings: draft, forcedStyle: forced });
  }, [draft, isArabic, previewTab, previewStyle]);

  const changeChannel = (key: keyof CommunicationSettings["channels"], value: boolean) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        channels: { ...draft.channels, [key]: value },
      }),
    );
  };

  const changeDefaultStyle = (value: MessageStyle) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        defaultStyle: value,
      }),
    );
  };

  const changeModuleStyle = (moduleKey: keyof ModuleStyleSettings, style: MessageStyle) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        moduleStyles: {
          ...draft.moduleStyles,
          [moduleKey]: style,
        },
      }),
    );
  };

  const changeGreetingToggle = (enabled: boolean) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        fields: {
          ...draft.fields,
          showGreeting: enabled,
        },
      }),
    );
  };

  const changeClosingToggle = (enabled: boolean) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        fields: {
          ...draft.fields,
          showClosing: enabled,
        },
      }),
    );
  };

  const changeGreetingText = (text: string) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        customGreeting: text,
      }),
    );
  };

  const changeClosingText = (text: string) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        customClosing: text,
      }),
    );
  };

  const changeSeparators = (enabled: boolean) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        showSeparators: enabled,
      }),
    );
  };

  const changeSmsCompact = (enabled: boolean) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        smsPreferCompact: enabled,
      }),
    );
  };

  const changeField = (key: keyof CommunicationSettings["fields"], value: boolean) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        fields: { ...draft.fields, [key]: value },
      }),
    );
  };

  const changeEvent = (key: CommunicationEventType, value: boolean) => {
    void persist(
      normalizeCommunicationSettings({
        ...draft,
        events: { ...draft.events, [key]: value },
      }),
    );
  };

  const disabled = !canEdit || isLoading || saveState === "saving";

  return (
    <div className="flex flex-col gap-6" dir={isArabic ? "rtl" : "ltr"}>
      {!canEdit && (
        <p
          role="status"
          className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
        >
          {isArabic
            ? "تحتاج صلاحية المالك أو المدير لتعديل هذه الإعدادات."
            : "Owner or manager access is required to change these settings."}
        </p>
      )}

      {/* Header & Save Indicator */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">
            {isArabic ? "إعدادات المراسلات الموحدة" : "Unified Communication Settings"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {isArabic
              ? "تحكم احترافي بالرسائل المرسلة عبر واتساب و SMS لجميع شاشات النظام."
              : "Professional control of messages sent via WhatsApp and SMS across all system screens."}
          </p>
        </div>
        <Badge
          variant={saveState === "error" ? "destructive" : "secondary"}
          className="h-8 gap-1.5 px-3"
          role="status"
          aria-live="polite"
        >
          {saveState === "saving" ? (
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
          ) : null}
          {saveState === "saved" ? (
            <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
          ) : null}
          {saveState === "error" ? <AlertCircle className="size-3.5" aria-hidden="true" /> : null}
          <span className="font-medium">
            {isLoading
              ? isArabic
                ? "جارٍ التحميل"
                : "Loading"
              : saveState === "saving"
                ? isArabic
                  ? "جارٍ الحفظ..."
                  : "Saving..."
                : saveState === "saved"
                  ? isArabic
                    ? "تم الحفظ تلقائياً"
                    : "Saved"
                  : saveState === "error"
                    ? isArabic
                      ? "تعذر الحفظ"
                      : "Save failed"
                    : isArabic
                      ? "محفوظ"
                      : "Saved"}
          </span>
        </Badge>
      </div>

      {/* 1. Delivery Channels */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <MessageSquareText className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <CardTitle>{isArabic ? "قنوات الإرسال المعتمدة" : "Delivery Channels"}</CardTitle>
              <CardDescription className="mt-1">
                {isArabic
                  ? "حدد القنوات المسموح بها في النظام للتواصل مع العملاء والموردين."
                  : "Choose active delivery channels for communicating with clients."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <ToggleRow
            id="comm-whatsapp"
            label={isArabic ? "مراسلات واتساب (WhatsApp)" : "WhatsApp Messages"}
            description={
              isArabic
                ? "إتاحة فتح ومشاركة الرسائل بتنسيق احترافي عبر واتساب مباشرة."
                : "Enable formatted messaging directly through WhatsApp."
            }
            checked={draft.channels.whatsapp}
            disabled={disabled}
            onChange={(val) => changeChannel("whatsapp", val)}
          />
          <ToggleRow
            id="comm-sms"
            label={isArabic ? "الرسائل النصية (SMS)" : "SMS Text Messages"}
            description={
              isArabic
                ? "إتاحة إرسال الرسائل كنص SMS مع خيار الاختصار لتوفير التكلفة."
                : "Enable sending SMS with automatic compact formatting."
            }
            checked={draft.channels.sms}
            disabled={disabled}
            onChange={(val) => changeChannel("sms", val)}
          />
        </CardContent>
      </Card>

      {/* 2. Message Styles (3 Types) */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <Layers className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <CardTitle>
                {isArabic ? "أنماط الرسائل (3 أنواع)" : "Message Styles (3 Types)"}
              </CardTitle>
              <CardDescription className="mt-1">
                {isArabic
                  ? "اختر النمط العام الافتراضي لشكل وتنسيق الرسائل في النظام."
                  : "Select the default layout style for system messages."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {STYLE_OPTIONS.map((style) => {
              const isSelected = draft.defaultStyle === style.key;
              return (
                <div
                  key={style.key}
                  onClick={() => !disabled && changeDefaultStyle(style.key)}
                  className={`relative cursor-pointer rounded-xl border p-4 transition-all ${
                    isSelected
                      ? "border-primary bg-primary/5 ring-2 ring-primary/20 shadow-sm"
                      : "border-border/70 bg-card hover:border-border hover:bg-muted/30"
                  } ${disabled ? "pointer-events-none opacity-60" : ""}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground text-sm">
                      {isArabic ? style.labelAr : style.labelEn}
                    </span>
                    {isSelected && (
                      <span className="flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs">
                        ✓
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">
                    {isArabic ? style.descAr : style.descEn}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="pt-2">
            <ToggleRow
              id="comm-sms-compact"
              label={
                isArabic
                  ? "اعتماد النمط الموجز تلقائياً عند الإرسال عبر SMS"
                  : "Auto-use compact style when sending via SMS"
              }
              description={
                isArabic
                  ? "يحافظ على تكلفة الرسائل النصية القصيرة بعدم تجاوز حد الأحرف المسموح به."
                  : "Reduces SMS character counts and cost by sending the compact version."
              }
              checked={draft.smsPreferCompact}
              disabled={disabled}
              onChange={changeSmsCompact}
            />
          </div>
        </CardContent>
      </Card>

      {/* 3. Screen-by-Screen Customization (تخصيص نمط الرسالة لكل شاشة) */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <LayoutGrid className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <CardTitle>
                {isArabic ? "تخصيص نمط الرسائل حسب الشاشة" : "Per-Screen Message Style"}
              </CardTitle>
              <CardDescription className="mt-1">
                {isArabic
                  ? "حدد نوع الرسالة المناسب لكل صفحة (مفصلة أو قياسية أو موجزة)."
                  : "Customize the preferred message style for each system screen."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="divide-y divide-border/60">
          {MODULE_PAGES.map((mod) => (
            <div
              key={mod.key}
              className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <span className="font-medium text-foreground text-sm">
                  {isArabic ? mod.labelAr : mod.labelEn}
                </span>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {isArabic ? mod.descAr : mod.descEn}
                </p>
              </div>
              <div className="w-full sm:w-56 shrink-0">
                <Select
                  value={draft.moduleStyles[mod.key] || draft.defaultStyle}
                  onValueChange={(val) => changeModuleStyle(mod.key, val as MessageStyle)}
                  disabled={disabled}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="detailed">
                      {isArabic ? "📄 مفصلة واحترافية" : "Detailed"}
                    </SelectItem>
                    <SelectItem value="standard">
                      {isArabic ? "📝 قياسية ومتوازنة" : "Standard"}
                    </SelectItem>
                    <SelectItem value="compact">
                      {isArabic ? "💬 موجزة ومختصرة" : "Compact"}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* 4. Greeting, Closing & Aesthetic Customization (التحكم بالسلام والخاتمة والفواصل) */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <Sparkles className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <CardTitle>
                {isArabic ? "التحكم بالتحية والخاتمة والمظهر" : "Greeting, Closing & Layout"}
              </CardTitle>
              <CardDescription className="mt-1">
                {isArabic
                  ? "يمكنك تفعيل أو إلغاء 'السلام عليكم' أو 'شكراً لتعاملكم' وتخصيص نص كل منهما بالكامل."
                  : "Enable, disable, or customize greeting and closing phrases to match your preference."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Greeting Toggle & Custom Text */}
          <div className="rounded-xl border border-border/70 bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <span className="font-medium text-foreground text-sm">
                  {isArabic ? "افتتاحية الرسالة (التحية والسلام)" : "Message Greeting"}
                </span>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {isArabic
                    ? "إظهار أو إلغاء عبارة التحية (مثل السلام عليكم ورحمة الله)."
                    : "Show or hide the opening greeting line."}
                </p>
              </div>
              <Switch
                checked={draft.fields.showGreeting}
                disabled={disabled}
                onCheckedChange={changeGreetingToggle}
              />
            </div>
            {draft.fields.showGreeting && (
              <div className="pt-2">
                <label className="text-xs font-medium text-muted-foreground block mb-1">
                  {isArabic ? "نص التحية المخصص:" : "Custom greeting phrase:"}
                </label>
                <Input
                  value={draft.customGreeting}
                  onChange={(e) => changeGreetingText(e.target.value)}
                  placeholder={
                    isArabic ? "السلام عليكم ورحمة الله وبركاته،" : "Hello, and warm regards."
                  }
                  disabled={disabled}
                  className="text-sm h-9"
                />
              </div>
            )}
          </div>

          {/* Closing Toggle & Custom Text */}
          <div className="rounded-xl border border-border/70 bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <span className="font-medium text-foreground text-sm">
                  {isArabic ? "خاتمة الرسالة والتوقيع" : "Closing & Sign-off"}
                </span>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {isArabic
                    ? "إظهار أو إلغاء عبارة الشكر والتقدير (مثل شكراً لتعاملكم معنا)."
                    : "Show or hide the closing thank-you sentence."}
                </p>
              </div>
              <Switch
                checked={draft.fields.showClosing}
                disabled={disabled}
                onCheckedChange={changeClosingToggle}
              />
            </div>
            {draft.fields.showClosing && (
              <div className="pt-2">
                <label className="text-xs font-medium text-muted-foreground block mb-1">
                  {isArabic ? "نص الخاتمة المخصص:" : "Custom closing phrase:"}
                </label>
                <Input
                  value={draft.customClosing}
                  onChange={(e) => changeClosingText(e.target.value)}
                  placeholder={
                    isArabic
                      ? "شكراً لتعاملكم معنا — نسعد بخدمتكم دائماً ✨"
                      : "Thank you for your business ✨"
                  }
                  disabled={disabled}
                  className="text-sm h-9"
                />
              </div>
            )}
          </div>

          {/* Decorative Separators */}
          <ToggleRow
            id="comm-separators"
            label={
              isArabic ? "إظهار الفواصل التجميلية (━━━━━━━━━━━━━━━)" : "Show decorative dividers"
            }
            description={
              isArabic
                ? "تأطير نص الرسالة بخطوط أنيقة تفصل الترويسة والبيانات عن الخاتمة."
                : "Draw elegant line dividers between header, body, and closing."
            }
            checked={draft.showSeparators}
            disabled={disabled}
            onChange={changeSeparators}
          />
        </CardContent>
      </Card>

      {/* 5. Detailed Content Fields */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <Sliders className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <CardTitle>{isArabic ? "عناصر وبيانات المحتوى" : "Content Elements"}</CardTitle>
              <CardDescription className="mt-1">
                {isArabic
                  ? "تحكم بالبيانات الظاهرة في نص الرسالة (الأسماء، المبالغ، التواريخ، الأرصدة)."
                  : "Control which data elements appear inside the message."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {FIELD_OPTIONS.map((option) => (
            <ToggleRow
              key={option.key}
              id={`comm-field-${option.key}`}
              label={isArabic ? option.ar : option.en}
              description={isArabic ? option.descriptionAr : option.descriptionEn}
              checked={draft.fields[option.key]}
              disabled={disabled}
              onChange={(val) => changeField(option.key, val)}
            />
          ))}
        </CardContent>
      </Card>

      {/* 6. Message Event Types */}
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <Smartphone className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <CardTitle>
                {isArabic ? "قوالب العمليات المفعلة" : "Active Event Templates"}
              </CardTitle>
              <CardDescription className="mt-1">
                {isArabic
                  ? "تعطيل نوع محدد يخفي زر إرساله في شاشته الخاصة دون التأثير على بقية العمليات."
                  : "Disable specific events to hide their send button from their respective screen."}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {EVENT_OPTIONS.map((option) => (
            <ToggleRow
              key={option.key}
              id={`comm-event-${option.key}`}
              label={isArabic ? option.ar : option.en}
              description={
                isArabic
                  ? "تفعيل هذا القالب وإتاحته في شاشته المرتبطة."
                  : "Enable this template in its corresponding screen."
              }
              checked={draft.events[option.key]}
              disabled={disabled}
              onChange={(val) => changeEvent(option.key, val)}
            />
          ))}
        </CardContent>
      </Card>

      {/* 7. Interactive Live Preview */}
      <Card className="border-primary/30 shadow-sm">
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Eye className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <CardTitle>
                  {isArabic ? "معاينة حية ومباشرة" : "Live Interactive Preview"}
                </CardTitle>
                <CardDescription className="mt-1">
                  {isArabic
                    ? "شاهد كيف تبدو رسائلك فوراً بعد تطبيق كل الإعدادات والأنماط."
                    : "Real-time preview of how messages render with your current settings."}
                </CardDescription>
              </div>
            </div>

            {/* Style switch in preview */}
            <div className="flex items-center gap-1.5 self-start sm:self-auto rounded-lg bg-muted p-1">
              <button
                type="button"
                onClick={() => setPreviewStyle("auto")}
                className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors ${
                  previewStyle === "auto"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {isArabic ? "حسب الشاشة" : "Per Screen"}
              </button>
              <button
                type="button"
                onClick={() => setPreviewStyle("detailed")}
                className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors ${
                  previewStyle === "detailed"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {isArabic ? "مفصلة" : "Detailed"}
              </button>
              <button
                type="button"
                onClick={() => setPreviewStyle("standard")}
                className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors ${
                  previewStyle === "standard"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {isArabic ? "قياسية" : "Standard"}
              </button>
              <button
                type="button"
                onClick={() => setPreviewStyle("compact")}
                className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors ${
                  previewStyle === "compact"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {isArabic ? "موجزة (SMS)" : "Compact"}
              </button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Tabs
            value={previewTab}
            onValueChange={(val) => setPreviewTab(val as "custody" | "sales" | "collection")}
          >
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="custody" className="text-xs sm:text-sm">
                📄 {isArabic ? "سند تسليم أمانات" : "Custody Delivery"}
              </TabsTrigger>
              <TabsTrigger value="sales" className="text-xs sm:text-sm">
                🧾 {isArabic ? "فاتورة مبيعات" : "Sales Invoice"}
              </TabsTrigger>
              <TabsTrigger value="collection" className="text-xs sm:text-sm">
                💵 {isArabic ? "سند استلام دفعة" : "Payment Receipt"}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="relative rounded-xl border border-border/80 bg-muted/40 p-5 shadow-inner">
            {preview.text ? (
              <pre className="whitespace-pre-wrap font-sans text-sm leading-7 text-foreground selection:bg-primary/20">
                {preview.text}
              </pre>
            ) : (
              <p className="p-4 text-center text-sm text-muted-foreground">
                {isArabic
                  ? "هذا القالب معطل حالياً من قائمة أنواع الرسائل."
                  : "This template is currently disabled."}
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
