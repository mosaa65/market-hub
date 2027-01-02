import { useMemo, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  Eye,
  FileText,
  Layers,
  Palette,
  PenLine,
  Printer,
  Receipt,
  RotateCcw,
  Scale,
  Settings2,
  ShoppingBag,
  Truck,
  Undo2,
  Wheat,
  Zap,
} from "lucide-react";
import {
  getPrintSettings,
  savePrintSettings,
  PrintSettings,
  type PaperProfileId,
} from "@/lib/templates";
import type { InvoiceTemplateId } from "@/lib/templates";
import {
  getUnifiedPrintSettings,
  commitPrintSettings,
  normalizePrintSettings,
  PRINT_PAPERS,
  DEFAULT_STANDARD_COLOR,
  DEFAULT_LUXURY_COLOR,
  STANDARD_COLOR_PALETTE,
  LUXURY_COLOR_PALETTE,
  deriveThemeTokens,
  type PrintBehavior,
  type PrintMethod,
  type PrintingDocumentType,
  type PrintPaperId,
  type PrintTheme,
} from "@/lib/printing";
import {
  templateDisplayName,
  templateFamily,
  templateOptionsFor,
  type PrintTemplateFamily,
} from "@/lib/printing/template-catalog";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { useMillingMode } from "@/lib/milling-mode";
import { sampleDocumentFor } from "@/lib/printing/samples";
import {
  SettingsPanel,
  SettingsReadOnlyNote,
  SettingsSaveBar,
  SettingsStat,
  SettingsSwitchRow,
  toneClass,
  type SettingsTone,
} from "@/components/settings/settings-blocks";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/sonner";

interface PrintSettingsCardProps {
  canEdit?: boolean;
  lang?: string;
}

type SettingsTab = "documents" | "identity" | "content" | "general";

interface DocumentConfig {
  id: PrintingDocumentType;
  titleAr: string;
  descAr: string;
  icon: typeof ShoppingBag;
  tone: SettingsTone;
  defaultTemplate: InvoiceTemplateId;
  defaultPaper: PrintPaperId;
  /** Template chosen when switching to thermal / page printing. */
  thermalTemplate: InvoiceTemplateId;
  pageTemplate: InvoiceTemplateId;
  /** Only these screens honour "print automatically after saving". */
  supportsAutoPrint: boolean;
  /** Behaviour restored when automatic printing is switched off. */
  manualBehavior: PrintBehavior;
}

/*
 * Only documents that a screen actually prints are listed. Inventory documents
 * and daily tickets had cards here before but no screen prints them, so their
 * settings changed nothing and were removed.
 */
const DOCUMENTS: DocumentConfig[] = [
  {
    id: "customer_invoice",
    titleAr: "فواتير المبيعات",
    descAr: "نقطة البيع وفواتير العملاء",
    icon: ShoppingBag,
    tone: "success",
    defaultTemplate: "thermal-milling",
    defaultPaper: "thermal-80",
    thermalTemplate: "thermal-milling",
    pageTemplate: "vortex-identity",
    supportsAutoPrint: true,
    manualBehavior: "ask",
  },
  {
    id: "purchase_invoice",
    titleAr: "فواتير المشتريات",
    descAr: "فواتير الموردين واستلام البضائع",
    icon: Truck,
    tone: "info",
    defaultTemplate: "vortex-identity",
    defaultPaper: "a4",
    thermalTemplate: "thermal-milling",
    pageTemplate: "vortex-identity",
    supportsAutoPrint: true,
    manualBehavior: "ask",
  },
  {
    id: "sales_return",
    titleAr: "المرتجعات",
    descAr: "إشعارات مرتجعات المبيعات والمشتريات",
    icon: RotateCcw,
    tone: "danger",
    defaultTemplate: "thermal-milling",
    defaultPaper: "thermal-80",
    thermalTemplate: "thermal-milling",
    pageTemplate: "vortex-identity",
    supportsAutoPrint: false,
    manualBehavior: "ask",
  },
  {
    id: "payment_receipt",
    titleAr: "سندات القبض والصرف",
    descAr: "التحصيل والمدفوعات النقدية",
    icon: Receipt,
    tone: "warning",
    defaultTemplate: "vortex-identity",
    defaultPaper: "a4",
    thermalTemplate: "thermal-milling",
    pageTemplate: "vortex-identity",
    supportsAutoPrint: false,
    manualBehavior: "ask",
  },
  {
    id: "delivery_note",
    titleAr: "فواتير التسليم",
    descAr: "تسليم البضائع ونواتج الطحن للعملاء",
    icon: Layers,
    tone: "primary",
    defaultTemplate: "milling-thermal",
    defaultPaper: "thermal-80",
    thermalTemplate: "milling-thermal",
    pageTemplate: "milling-master",
    supportsAutoPrint: true,
    manualBehavior: "ask",
  },
  {
    id: "mill_document",
    titleAr: "فواتير الاستلام",
    descAr: "استلام حبوب العملاء وأجور الطحن",
    icon: Wheat,
    tone: "neutral",
    defaultTemplate: "milling-thermal",
    defaultPaper: "thermal-80",
    thermalTemplate: "milling-thermal",
    pageTemplate: "milling-master",
    supportsAutoPrint: true,
    manualBehavior: "off",
  },
];

const PAPERS: Record<PrintTemplateFamily, { id: PrintPaperId; label: string; hint: string }[]> = {
  thermal: [
    { id: "thermal-80", label: "80 مم", hint: "معظم الطابعات" },
    { id: "thermal-58", label: "58 مم", hint: "طابعات صغيرة" },
  ],
  page: [
    { id: "a4", label: "A4", hint: "صفحة كاملة" },
    { id: "a5", label: "A5", hint: "نصف صفحة" },
  ],
};

const CONTENT_GROUPS: {
  title: string;
  icon: ReactNode;
  fields: [keyof PrintSettings, string, string?][];
}[] = [
  {
    title: "الترويسة",
    icon: <FileText />,
    fields: [
      ["showLogo", "شعار المنشأة"],
      ["showCompanyInfo", "بيانات المنشأة", "العنوان والهاتف والرقم الضريبي"],
      ["showDocNumberDate", "رقم المستند والتاريخ"],
      ["showCustomerInfo", "بيانات العميل أو المورد"],
    ],
  },
  {
    title: "التفاصيل والتذييل",
    icon: <Receipt />,
    fields: [
      ["showMovementInfo", "المستودع ونوع الحركة"],
      ["showFinancialDetails", "الضريبة والخصومات"],
      ["showPaymentInfo", "السداد والمدفوع والمتبقي"],
      ["showNotes", "الملاحظات والشروط"],
      ["showFooter", "تذييل المستند"],
    ],
  },
];

const FIELD_TOGGLE_KEYS = [
  "showLogo",
  "showCompanyInfo",
  "showCustomerInfo",
  "showDocNumberDate",
  "showMovementInfo",
  "showFinancialDetails",
  "showPaymentInfo",
  "showNotes",
  "showFooter",
] as const;

const TABS: { id: SettingsTab; label: string; icon: typeof Printer }[] = [
  { id: "documents", label: "المستندات", icon: Printer },
  { id: "identity", label: "الألوان", icon: Palette },
  { id: "content", label: "محتوى المستند", icon: PenLine },
  { id: "general", label: "عام", icon: Settings2 },
];

function themeFor(templateId: InvoiceTemplateId): PrintTheme {
  return templateId === "elegant" ? "luxury" : templateId === "formal" ? "formal" : "standard";
}

function copiesLabel(n: number) {
  return n === 1 ? "نسخة" : n === 2 ? "نسختان" : `${n} نسخ`;
}

/** Small segmented control shared by every choice on this screen. */
function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex w-full gap-0.5 rounded-lg bg-muted/70 p-0.5"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex min-h-8 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
              active
                ? "bg-card text-primary shadow-sm ring-1 ring-primary/20"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function FieldLabel({ children }: { children: ReactNode }) {
  return <div className="mb-1 text-[11px] font-semibold text-muted-foreground">{children}</div>;
}

export function PrintSettingsCard({ canEdit = true, lang = "ar" }: PrintSettingsCardProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("documents");
  const [expanded, setExpanded] = useState<PrintingDocumentType | null>("customer_invoice");
  const [settings, setSettings] = useState<PrintSettings>(() => getPrintSettings());
  const [unified, setUnified] = useState(() => getUnifiedPrintSettings());
  const [savedSnapshot, setSavedSnapshot] = useState(() => ({
    settings: getPrintSettings(),
    unified: getUnifiedPrintSettings(),
  }));
  const [isSaving, setIsSaving] = useState(false);

  // Preview modal
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewDocType, setPreviewDocType] = useState<PrintingDocumentType>("customer_invoice");
  const [previewTemplateOverride, setPreviewTemplateOverride] = useState<InvoiceTemplateId | null>(
    null,
  );
  const [previewPaperOverride, setPreviewPaperOverride] = useState<PrintPaperId | null>(null);

  const isDirty = useMemo(
    () =>
      JSON.stringify(settings) !== JSON.stringify(savedSnapshot.settings) ||
      JSON.stringify(unified) !== JSON.stringify(savedSnapshot.unified),
    [settings, unified, savedSnapshot],
  );

  function updateUnified(patch: Partial<typeof unified>) {
    setUnified((current) => normalizePrintSettings({ ...current, ...patch }));
  }

  function patchOverride(
    docType: PrintingDocumentType,
    patch: Partial<NonNullable<(typeof unified.overrides)[PrintingDocumentType]>>,
  ) {
    setUnified((current) =>
      normalizePrintSettings({
        ...current,
        overrides: {
          ...current.overrides,
          [docType]: { ...current.overrides[docType], ...patch },
        },
      }),
    );
  }

  function handleFieldToggle(key: keyof PrintSettings, next: boolean) {
    setSettings((current) => ({ ...current, [key]: next }));
    if ((FIELD_TOGGLE_KEYS as readonly string[]).includes(key)) {
      updateUnified({ [key]: next } as never);
    }
  }

  function handleDocumentLayout(
    doc: DocumentConfig,
    templateId: InvoiceTemplateId,
    paperId: PrintPaperId,
  ) {
    const method: PrintMethod = paperId.startsWith("thermal") ? "thermal" : "browser";
    patchOverride(doc.id, { templateId, paperId, method, theme: themeFor(templateId) });
    // The legacy profile store still feeds older print paths for sales invoices.
    if (doc.id === "customer_invoice") {
      setSettings((current) => ({
        ...current,
        defaultCustomerTemplate: templateId,
        defaultCustomerPaperProfile: paperId as PaperProfileId,
      }));
    }
  }

  function handleColor(kind: "standard" | "luxury", color: string | undefined) {
    if (kind === "standard") {
      updateUnified({ standardAccentColor: color });
      setSettings((cur) => ({ ...cur, standardAccentColor: color }));
    } else {
      updateUnified({ luxuryAccentColor: color });
      setSettings((cur) => ({ ...cur, luxuryAccentColor: color }));
    }
  }

  function saveAll() {
    if (!canEdit || !isDirty) return;
    setIsSaving(true);
    try {
      const savedSettings = savePrintSettings(settings);
      const savedUnified = commitPrintSettings(unified);
      setSettings(savedSettings);
      setUnified(savedUnified);
      setSavedSnapshot({ settings: savedSettings, unified: savedUnified });
      toast.success("تم حفظ إعدادات الطباعة");
    } finally {
      setIsSaving(false);
    }
  }

  function discard() {
    setSettings(savedSnapshot.settings);
    setUnified(savedSnapshot.unified);
  }

  function openPreview(
    docType: PrintingDocumentType,
    templateId: InvoiceTemplateId | null = null,
    paperId: PrintPaperId | null = null,
  ) {
    setPreviewDocType(docType);
    setPreviewTemplateOverride(templateId);
    setPreviewPaperOverride(paperId);
    setPreviewOpen(true);
  }

  function resolveDoc(doc: DocumentConfig) {
    const override = unified.overrides[doc.id] ?? {};
    const templateId = (override.templateId || doc.defaultTemplate) as InvoiceTemplateId;
    const paperId = (override.paperId || doc.defaultPaper) as PrintPaperId;
    const family: PrintTemplateFamily =
      paperId.startsWith("thermal") || templateFamily(templateId) === "thermal"
        ? "thermal"
        : "page";
    return {
      override,
      templateId,
      paperId,
      family,
      copies: override.copies ?? unified.copies,
      autoPrint: override.behavior === "direct",
      showBarcode: override.showBarcode ?? unified.showBarcode ?? false,
      showQrCode: override.showQrCode ?? unified.showQrCode ?? false,
    };
  }

  const { isMillingActive } = useMillingMode();
  const visibleDocuments = useMemo(
    () =>
      isMillingActive
        ? DOCUMENTS
        : DOCUMENTS.filter((d) => d.id !== "mill_document" && d.id !== "delivery_note"),
    [isMillingActive],
  );

  const autoPrintCount = visibleDocuments.filter(
    (d) => d.supportsAutoPrint && unified.overrides[d.id]?.behavior === "direct",
  ).length;
  const autoPrintCapable = visibleDocuments.filter((d) => d.supportsAutoPrint).length;

  const sampleDoc = useMemo(() => sampleDocumentFor(previewDocType), [previewDocType]);

  const previewRequest = useMemo(() => {
    const doc = DOCUMENTS.find((d) => d.id === previewDocType);
    const override = unified.overrides[previewDocType];
    const templateId =
      previewTemplateOverride || override?.templateId || doc?.defaultTemplate || "thermal-milling";
    const paperId =
      previewPaperOverride ||
      override?.paperId ||
      doc?.defaultPaper ||
      (templateFamily(templateId) === "thermal" ? "thermal-80" : "a4");
    const theme = themeFor(templateId as InvoiceTemplateId);
    const accentColor =
      override?.accentColor ??
      (theme === "luxury" ? unified.luxuryAccentColor : unified.standardAccentColor) ??
      undefined;
    const method: PrintMethod = paperId.startsWith("thermal") ? "thermal" : "browser";

    return {
      doc: sampleDoc,
      documentType: previewDocType,
      method,
      paperId,
      templateId,
      theme,
      settings: unified,
      rtl: true,
      accentColor,
      showBarcode: override?.showBarcode ?? unified.showBarcode ?? false,
      showQrCode: override?.showQrCode ?? unified.showQrCode ?? false,
      showSignatures: override?.showSignatures ?? unified.showSignatures ?? false,
    };
  }, [sampleDoc, previewDocType, previewTemplateOverride, previewPaperOverride, unified]);

  return (
    <div className="space-y-3">
      {!canEdit && (
        <SettingsReadOnlyNote>
          عرض فقط — تحتاج صلاحية المالك أو المدير لتعديل إعدادات الطباعة.
        </SettingsReadOnlyNote>
      )}

      {/* Status strip */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <SettingsStat
          icon={<Printer />}
          tone="primary"
          label="مستندات مهيأة للطباعة"
          value={`${visibleDocuments.length} مستندات`}
        />
        <SettingsStat
          icon={<Zap />}
          tone={autoPrintCount > 0 ? "warning" : "neutral"}
          label="طباعة تلقائية بعد الحفظ"
          value={autoPrintCount > 0 ? `${autoPrintCount} من ${autoPrintCapable}` : "يدوية"}
        />
        <SettingsStat
          icon={<Layers />}
          tone="info"
          label="النسخ الافتراضية"
          value={copiesLabel(unified.copies)}
        />
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="أقسام إعدادات الطباعة"
        className="flex gap-1 overflow-x-auto rounded-xl border border-border/60 bg-card p-1 shadow-sm custom-scrollbar"
      >
        {TABS.map((tab) => {
          const active = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "flex min-h-9 flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors",
                active
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <tab.icon className="size-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ── Documents: a chat-list of documents, one expands to edit ── */}
      {activeTab === "documents" && (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm">
          <ul className="divide-y divide-border/50">
            {visibleDocuments.map((doc) => {
              const state = resolveDoc(doc);
              const open = expanded === doc.id;
              const Icon = doc.icon;
              return (
                <li key={doc.id}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`print-doc-${doc.id}`}
                    onClick={() => setExpanded(open ? null : doc.id)}
                    className={cn(
                      "flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-start transition-colors",
                      open ? "bg-primary/[0.04]" : "hover:bg-muted/40",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-10 shrink-0 place-items-center rounded-full [&_svg]:size-[18px]",
                        toneClass(doc.tone),
                      )}
                    >
                      <Icon />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-semibold text-foreground">
                          {doc.titleAr}
                        </span>
                        {state.autoPrint && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-tone-warning px-1.5 py-px text-[10px] font-semibold text-tone-warning-fg">
                            <Zap className="size-2.5" />
                            تلقائي
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {templateDisplayName(state.templateId)} ·{" "}
                        {PRINT_PAPERS[state.paperId]?.nameAr ?? state.paperId} ·{" "}
                        {copiesLabel(state.copies)}
                      </span>
                    </span>
                    <ChevronDown
                      className={cn(
                        "size-4 shrink-0 text-muted-foreground transition-transform",
                        open && "rotate-180",
                      )}
                      aria-hidden
                    />
                  </button>

                  {open && (
                    <div
                      id={`print-doc-${doc.id}`}
                      className="space-y-3 border-t border-border/40 bg-muted/20 px-3 py-3 sm:ps-16"
                    >
                      <p className="text-[11px] text-muted-foreground">{doc.descAr}</p>

                      <div className="grid gap-3 md:grid-cols-2">
                        <div>
                          <FieldLabel>نوع الطباعة</FieldLabel>
                          <Segmented
                            label="نوع الطباعة"
                            value={state.family}
                            disabled={!canEdit}
                            onChange={(family) =>
                              family !== state.family &&
                              handleDocumentLayout(
                                doc,
                                family === "thermal" ? doc.thermalTemplate : doc.pageTemplate,
                                family === "thermal" ? "thermal-80" : "a4",
                              )
                            }
                            options={[
                              {
                                value: "thermal",
                                label: (
                                  <>
                                    <Printer className="size-3.5" /> حرارية
                                  </>
                                ),
                              },
                              {
                                value: "page",
                                label: (
                                  <>
                                    <FileText className="size-3.5" /> صفحات
                                  </>
                                ),
                              },
                            ]}
                          />
                        </div>
                        <div>
                          <FieldLabel>مقاس الورق</FieldLabel>
                          <Segmented
                            label="مقاس الورق"
                            value={state.paperId}
                            disabled={!canEdit}
                            onChange={(paperId) =>
                              handleDocumentLayout(doc, state.templateId, paperId)
                            }
                            options={PAPERS[state.family].map((p) => ({
                              value: p.id,
                              label: (
                                <span className="flex flex-col items-center leading-tight sm:flex-row sm:gap-1">
                                  <span>{p.label}</span>
                                  <span className="text-[10px] font-normal opacity-70">
                                    {p.hint}
                                  </span>
                                </span>
                              ),
                            }))}
                          />
                        </div>
                      </div>

                      <div>
                        <FieldLabel>القالب</FieldLabel>
                        <div
                          role="radiogroup"
                          aria-label="القالب"
                          className="grid gap-1.5 sm:grid-cols-2"
                        >
                          {templateOptionsFor(state.family).map((tpl) => {
                            const selected = tpl.id === state.templateId;
                            return (
                              <button
                                key={tpl.id}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                disabled={!canEdit}
                                onClick={() => handleDocumentLayout(doc, tpl.id, state.paperId)}
                                className={cn(
                                  "flex min-w-0 items-start gap-2 rounded-lg border px-2.5 py-2 text-start transition-colors disabled:cursor-not-allowed",
                                  selected
                                    ? "border-primary/50 bg-card ring-1 ring-primary/20"
                                    : "border-border/60 bg-card/60 hover:bg-card",
                                )}
                              >
                                <span
                                  className={cn(
                                    "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                                    selected
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-border",
                                  )}
                                >
                                  {selected && <Check className="size-2.5" strokeWidth={3} />}
                                </span>
                                <span className="min-w-0">
                                  <span className="block truncate text-xs font-semibold text-foreground">
                                    {tpl.nameAr}
                                  </span>
                                  <span className="block truncate text-[11px] text-muted-foreground">
                                    {tpl.descAr}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid gap-3 md:grid-cols-2">
                        <div>
                          <FieldLabel>عدد النسخ</FieldLabel>
                          <Segmented
                            label="عدد النسخ"
                            value={state.copies}
                            disabled={!canEdit}
                            onChange={(copies) => patchOverride(doc.id, { copies })}
                            options={[1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))}
                          />
                        </div>
                        <div className="rounded-lg border border-border/60 bg-card">
                          {doc.supportsAutoPrint && (
                            <SettingsSwitchRow
                              id={`auto-${doc.id}`}
                              label="طباعة تلقائية بعد الحفظ"
                              hint="يُرسل المستند للطابعة فور الحفظ دون الضغط على زر الطباعة"
                              checked={state.autoPrint}
                              disabled={!canEdit}
                              onChange={(on) =>
                                patchOverride(doc.id, {
                                  behavior: on ? "direct" : doc.manualBehavior,
                                })
                              }
                            />
                          )}
                          <SettingsSwitchRow
                            id={`barcode-${doc.id}`}
                            label="الباركود"
                            checked={state.showBarcode}
                            disabled={!canEdit}
                            onChange={(on) => patchOverride(doc.id, { showBarcode: on })}
                          />
                          <SettingsSwitchRow
                            id={`qr-${doc.id}`}
                            label="رمز QR"
                            checked={state.showQrCode}
                            disabled={!canEdit}
                            onChange={(on) => patchOverride(doc.id, { showQrCode: on })}
                          />
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => openPreview(doc.id)}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-primary/30 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                        >
                          <Eye className="size-3.5" />
                          معاينة
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* ── Identity: accent colours of the page templates ── */}
      {activeTab === "identity" && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {[
            {
              kind: "standard" as const,
              title: "لون القوالب القياسية",
              hint: "الفاتورة المبسطة والقياسية والرسمية وفواتير الاستلام والتسليم",
              color: unified.standardAccentColor,
              fallback: DEFAULT_STANDARD_COLOR,
              palette: STANDARD_COLOR_PALETTE,
              previewTemplate: "standard" as InvoiceTemplateId,
              theme: "standard" as PrintTheme,
            },
            {
              kind: "luxury" as const,
              title: "لون الفاتورة المميزة",
              hint: "يُطبق على قالب «فاتورة مميزة» فقط",
              color: unified.luxuryAccentColor,
              fallback: DEFAULT_LUXURY_COLOR,
              palette: LUXURY_COLOR_PALETTE,
              previewTemplate: "elegant" as InvoiceTemplateId,
              theme: "luxury" as PrintTheme,
            },
          ].map((item) => {
            const current = item.color || item.fallback;
            const tokens = deriveThemeTokens(item.theme, current);
            return (
              <SettingsPanel
                key={item.kind}
                icon={<Palette />}
                title={item.title}
                meta={
                  <button
                    type="button"
                    onClick={() => openPreview("customer_invoice", item.previewTemplate, "a4")}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-primary/10"
                  >
                    <Eye className="size-3" />
                    معاينة
                  </button>
                }
                bodyClassName="space-y-2.5"
              >
                <p className="text-[11px] text-muted-foreground">{item.hint}</p>

                {/* Mini document strip */}
                <div className="overflow-hidden rounded-lg border border-border/60 bg-white text-[11px] dark:bg-zinc-950">
                  <div
                    className="flex items-center justify-between px-2.5 py-1.5 font-bold"
                    style={{ backgroundColor: tokens.accentSoft, color: tokens.accent }}
                  >
                    <span>فاتورة مبيعات · INV-1024</span>
                    <span
                      className="rounded-full px-1.5 py-px text-[10px] text-white"
                      style={{ backgroundColor: tokens.accent }}
                    >
                      مدفوعة
                    </span>
                  </div>
                  <div
                    className="flex items-center justify-between px-2.5 py-1.5 font-bold text-white"
                    style={{ backgroundColor: item.kind === "luxury" ? tokens.accent : "#1e293b" }}
                  >
                    <span>الإجمالي</span>
                    <span className="font-mono">12,500</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {item.palette.map((p) => {
                    const selected = current.toLowerCase() === p.color.toLowerCase();
                    return (
                      <button
                        key={p.color}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => handleColor(item.kind, p.color)}
                        title={p.labelAr}
                        aria-label={p.labelAr}
                        aria-pressed={selected}
                        className={cn(
                          "grid size-8 place-items-center rounded-full text-white shadow-sm transition-transform hover:scale-105 disabled:cursor-not-allowed",
                          selected && "ring-2 ring-primary ring-offset-2 ring-offset-card",
                        )}
                        style={{ backgroundColor: p.color }}
                      >
                        {selected && <Check className="size-3.5" />}
                      </button>
                    );
                  })}
                  <label
                    className="relative grid size-8 cursor-pointer place-items-center overflow-hidden rounded-full border border-dashed border-border text-muted-foreground hover:text-foreground"
                    title="لون مخصص"
                  >
                    <PenLine className="size-3.5" />
                    <input
                      type="color"
                      disabled={!canEdit}
                      value={current}
                      onChange={(e) => handleColor(item.kind, e.target.value)}
                      className="absolute inset-0 cursor-pointer opacity-0"
                      aria-label="لون مخصص"
                    />
                  </label>
                  <span className="ms-auto font-mono text-[11px] uppercase text-muted-foreground">
                    {current}
                  </span>
                  <button
                    type="button"
                    disabled={!canEdit || !item.color}
                    onClick={() => handleColor(item.kind, undefined)}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                  >
                    <Undo2 className="size-3" />
                    الافتراضي
                  </button>
                </div>
              </SettingsPanel>
            );
          })}
        </div>
      )}

      {/* ── Content: what appears on every printed document ── */}
      {activeTab === "content" && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {CONTENT_GROUPS.map((group) => (
            <SettingsPanel
              key={group.title}
              icon={group.icon}
              title={group.title}
              bodyClassName="space-y-0.5"
            >
              {group.fields.map(([key, label, hint]) => (
                <SettingsSwitchRow
                  key={key}
                  id={`field-${key}`}
                  label={label}
                  hint={hint}
                  checked={Boolean(settings[key])}
                  disabled={!canEdit}
                  onChange={(on) => handleFieldToggle(key, on)}
                />
              ))}
            </SettingsPanel>
          ))}
          <SettingsPanel icon={<PenLine />} title="التوقيعات" tone="info">
            <SettingsSwitchRow
              id="field-signatures"
              label="خانات التوقيع والختم"
              hint="تظهر في المعاينة والطباعة وملف PDF"
              checked={unified.showSignatures}
              disabled={!canEdit}
              onChange={(on) => updateUnified({ showSignatures: on })}
            />
          </SettingsPanel>
        </div>
      )}

      {/* ── General ── */}
      {activeTab === "general" && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <SettingsPanel
            icon={<Layers />}
            title="النسخ الافتراضية"
            tone="info"
            bodyClassName="space-y-2"
          >
            <p className="text-[11px] text-muted-foreground">
              تُستخدم لكل مستند لم تحدد له عدد نسخ خاص.
            </p>
            <Segmented
              label="النسخ الافتراضية"
              value={unified.copies}
              disabled={!canEdit}
              onChange={(copies) => updateUnified({ copies })}
              options={[1, 2, 3, 4].map((n) => ({ value: n, label: copiesLabel(n) }))}
            />
          </SettingsPanel>

          <SettingsPanel
            icon={<Scale />}
            title="عمليات المطحنة"
            tone="neutral"
            bodyClassName="space-y-0.5"
          >
            <SettingsSwitchRow
              id="print-preview"
              label="فتح المعاينة بعد الحفظ"
              hint="لفواتير الاستلام والتسليم عند عدم تفعيل الطباعة التلقائية"
              checked={unified.preview}
              disabled={!canEdit}
              onChange={(on) => updateUnified({ preview: on })}
            />
            <SettingsSwitchRow
              id="quick-receipt"
              label="الإيصال السريع بعد استلام الحبوب"
              hint="يعرض بيانات العميل وأزرار الإرسال والطباعة"
              checked={unified.showQuickReceipt}
              disabled={!canEdit}
              onChange={(on) => updateUnified({ showQuickReceipt: on })}
            />
          </SettingsPanel>
        </div>
      )}

      {canEdit && (
        <SettingsSaveBar
          lang={lang}
          dirty={isDirty}
          saving={isSaving}
          onSave={saveAll}
          onDiscard={discard}
        />
      )}

      <LuxuryPrintPreviewModal
        open={previewOpen}
        onClose={() => {
          setPreviewOpen(false);
          setPreviewTemplateOverride(null);
          setPreviewPaperOverride(null);
        }}
        request={previewRequest}
        doc={sampleDoc}
        documentType={previewDocType}
        title={`معاينة: ${DOCUMENTS.find((d) => d.id === previewDocType)?.titleAr ?? "المستند"}`}
      />
    </div>
  );
}
