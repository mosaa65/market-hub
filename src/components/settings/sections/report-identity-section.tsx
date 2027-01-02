import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  Building2,
  Eye,
  ImagePlus,
  LoaderCircle,
  Palette,
  PenLine,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { SettingsPanel, SettingsReadOnlyNote, SettingsSwitchRow } from "../settings-blocks";
import {
  DEFAULT_REPORT_IDENTITY,
  IDENTITY_ACCENT_PALETTE,
  IDENTITY_PRIMARY_PALETTE,
  isHexColor,
  reportIdentityFromRow,
  normalizeReportIdentity,
  type ReportIdentity,
  type ReportTableCurrency,
} from "@/lib/print/report-identity";
import { buildReportIdentityPreviewHtml } from "@/lib/print/report-identity-preview";
import { uploadCompanyLogo } from "@/lib/printing/company-logo-upload";

interface ReportIdentitySectionProps {
  form: Record<string, unknown>;
  setForm: Dispatch<SetStateAction<Record<string, unknown>>>;
  canEdit: boolean;
  lang: string;
}

type CompanyField = "name_ar" | "name" | "address" | "phone" | "contact_numbers";

const TOGGLES: {
  key: keyof ReportIdentity;
  ar: string;
  en: string;
  hintAr: string;
  hintEn: string;
}[] = [
  {
    key: "showLogo",
    ar: "الشعار",
    en: "Logo",
    hintAr: "في منتصف رأس التقرير",
    hintEn: "Centred in the header",
  },
  {
    key: "showCompanyName",
    ar: "اسم المنشأة",
    en: "Company name",
    hintAr: "تحت الشعار",
    hintEn: "Under the logo",
  },
  {
    key: "showTagline",
    ar: "العبارة التعريفية",
    en: "Tagline",
    hintAr: "سطر قصير تحت الاسم",
    hintEn: "Short line under the name",
  },
  {
    key: "showAddress",
    ar: "العنوان",
    en: "Address",
    hintAr: "سطر التواصل في الرأس",
    hintEn: "Header contact line",
  },
  {
    key: "showContacts",
    ar: "أرقام التواصل",
    en: "Contact numbers",
    hintAr: "الهاتف وأرقام التواصل الإضافية",
    hintEn: "Phone and extra numbers",
  },
  {
    key: "showTaxNumber",
    ar: "الرقم الضريبي",
    en: "Tax number",
    hintAr: "عند تسجيله في بيانات المنشأة",
    hintEn: "When it is set",
  },
  {
    key: "showIssuedAt",
    ar: "تاريخ ووقت الإصدار",
    en: "Issue date & time",
    hintAr: "أعلى التقرير",
    hintEn: "At the top of the report",
  },
  {
    key: "showSignatures",
    ar: "التوقيعات",
    en: "Signatures",
    hintAr: "خانات التوقيع أسفل المحتوى",
    hintEn: "Signature boxes after the content",
  },
  {
    key: "showPageNumbers",
    ar: "ترقيم الصفحات",
    en: "Page numbers",
    hintAr: "«صفحة 1 من 3» في هامش الورقة",
    hintEn: "“Page 1 of 3” in the margin",
  },
  {
    key: "showDecorations",
    ar: "الزخرفة",
    en: "Decoration",
    hintAr: "زخرفة خفيفة في زاوية الرأس فقط",
    hintEn: "Subtle corner ornament only",
  },
  {
    key: "showPageFrame",
    ar: "إطار الصفحة",
    en: "Page frame",
    hintAr: "موجة علوية وشريط سفلي برقم الصفحة في كل صفحة",
    hintEn: "Top wave and bottom band with the page number on every page",
  },
];

const TABLE_CURRENCY_OPTIONS: { value: ReportTableCurrency; ar: string; en: string }[] = [
  { value: "last", ar: "آخر عمود مالي", en: "Last money column" },
  { value: "all", ar: "كل الأعمدة المالية", en: "Every money column" },
  { value: "none", ar: "بدون رمز", en: "No symbol" },
];

/**
 * هوية التقارير — مكان واحد يتحكم في رأس كل التقارير والكشوف والمستندات:
 * الشعار وبيانات المنشأة والألوان والتوقيعات وما يظهر منها. يحفظ في
 * `company_settings` عبر شريط الحفظ الموحّد: حقول المنشأة في أعمدتها،
 * وإعدادات الهوية في `catalog_modules.reportIdentity`.
 */
export function ReportIdentitySection({
  form,
  setForm,
  canEdit,
  lang,
}: ReportIdentitySectionProps) {
  const isAr = lang === "ar";
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const identity = reportIdentityFromRow(form);
  const value = (key: string) => String(form[key] ?? "");
  const setField = (key: CompanyField | "logo_url", next: string | null) =>
    setForm((current) => ({ ...current, [key]: next }));
  const updateIdentity = (patch: Partial<ReportIdentity>) =>
    setForm((current) => {
      const catalog = (current.catalog_modules as Record<string, unknown> | null) ?? {};
      return {
        ...current,
        catalog_modules: {
          ...catalog,
          reportIdentity: normalizeReportIdentity({ ...reportIdentityFromRow(current), ...patch }),
        },
      };
    });

  const onLogo = async (file?: File) => {
    if (!file || !canEdit) return;
    setUploading(true);
    try {
      const result = await uploadCompanyLogo(file);
      if (!result.ok) {
        toast.error(
          result.reason === "type"
            ? t("اختر صورة PNG أو JPG أو WebP.", "Choose a PNG, JPG, or WebP image.")
            : t("يجب ألا يتجاوز حجم الشعار 3 ميجابايت.", "Logo must be 3 MB or smaller."),
        );
        return;
      }
      setField("logo_url", result.url);
      toast.success(
        t("تم رفع الشعار. احفظ التغييرات لتطبيقه.", "Logo uploaded. Save to apply it."),
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("تعذر رفع الشعار.", "Could not upload the logo."),
      );
    } finally {
      setUploading(false);
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  };

  const logoUrl = value("logo_url");
  const currency = String(form.currency_symbol ?? "ر.ي") || "ر.ي";
  const previewHtml = useMemo(() => {
    const contacts = value("contact_numbers")
      .split(/[,،\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return buildReportIdentityPreviewHtml(
      {
        name: value("name_ar").trim() || value("name").trim() || t("اسم المنشأة", "Company name"),
        legalName: value("legal_name") || null,
        logoUrl: logoUrl || null,
        address: value("address") || null,
        phone: value("phone") || null,
        contacts,
        taxNumber: value("tax_number") || null,
      },
      identity,
      currency,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  const colorField = (
    key: "primaryColor" | "accentColor",
    palette: typeof IDENTITY_PRIMARY_PALETTE,
    title: string,
  ) => (
    <div className="space-y-1.5">
      <div className="text-xs font-semibold text-foreground">{title}</div>
      <div className="flex flex-wrap items-center gap-1.5">
        {palette.map((p) => (
          <button
            key={p.color}
            type="button"
            disabled={!canEdit}
            onClick={() => updateIdentity({ [key]: p.color })}
            title={isAr ? p.labelAr : p.labelEn}
            aria-label={isAr ? p.labelAr : p.labelEn}
            aria-pressed={identity[key].toLowerCase() === p.color}
            className={cn(
              "size-8 rounded-full border-2 border-background shadow ring-1 ring-border transition",
              identity[key].toLowerCase() === p.color && "ring-2 ring-primary ring-offset-1",
            )}
            style={{ background: p.color }}
          />
        ))}
        <label className="flex h-8 items-center gap-1.5 rounded-lg border border-border/60 px-2 text-[11px] text-muted-foreground">
          <input
            type="color"
            disabled={!canEdit}
            value={identity[key]}
            onChange={(e) =>
              isHexColor(e.target.value) && updateIdentity({ [key]: e.target.value })
            }
            className="size-5 cursor-pointer rounded border-0 bg-transparent p-0"
            aria-label={t("لون مخصص", "Custom colour")}
          />
          <span dir="ltr" className="font-mono">
            {identity[key]}
          </span>
        </label>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {!canEdit ? (
        <SettingsReadOnlyNote>
          {t(
            "يمكنك عرض هوية التقارير فقط. التعديل لصاحب المنشأة أو المدير.",
            "View only. Owners and managers can edit.",
          )}
        </SettingsReadOnlyNote>
      ) : null}
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 space-y-3">
          <SettingsPanel
            icon={<Building2 />}
            title={t("الشعار وبيانات المنشأة", "Logo & company details")}
            description={t(
              "تظهر في منتصف رأس كل تقرير ومستند",
              "Shown centred on every report and document",
            )}
          >
            <input
              ref={logoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              disabled={!canEdit || uploading}
              onChange={(e) => void onLogo(e.target.files?.[0])}
            />
            <div className="flex items-center gap-3 pb-2.5">
              <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-border bg-muted/40">
                {uploading ? (
                  <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
                ) : logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={t("شعار المنشأة", "Company logo")}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <ImagePlus className="size-5 text-muted-foreground" />
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!canEdit || uploading}
                  onClick={() => logoInputRef.current?.click()}
                >
                  <ImagePlus className="size-3.5" />
                  {logoUrl ? t("تغيير الشعار", "Change logo") : t("رفع الشعار", "Upload logo")}
                </Button>
                {logoUrl ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!canEdit || uploading}
                    onClick={() => setField("logo_url", null)}
                  >
                    <Trash2 className="size-3.5" />
                    {t("إزالة", "Remove")}
                  </Button>
                ) : null}
                <p className="w-full text-[11px] text-muted-foreground">
                  {t(
                    "PNG أو JPG أو WebP حتى 3 ميجابايت. يُفضّل خلفية شفافة.",
                    "PNG, JPG or WebP up to 3 MB. Transparent background works best.",
                  )}
                </p>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["name_ar", t("اسم المنشأة (عربي)", "Company name (Arabic)")],
                  ["name", t("الاسم التجاري", "Trade name")],
                  ["phone", t("الهاتف", "Phone")],
                  ["contact_numbers", t("أرقام تواصل إضافية", "More contact numbers")],
                ] as [CompanyField, string][]
              ).map(([key, label]) => (
                <label key={key} className="space-y-1">
                  <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
                  <Input
                    value={value(key)}
                    disabled={!canEdit}
                    dir={key === "phone" || key === "contact_numbers" ? "ltr" : undefined}
                    onChange={(e) => setField(key, e.target.value)}
                    className="h-9"
                  />
                </label>
              ))}
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {t("العنوان", "Address")}
                </span>
                <Input
                  value={value("address")}
                  disabled={!canEdit}
                  onChange={(e) => setField("address", e.target.value)}
                  className="h-9"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {t("عبارة تعريفية تحت الاسم (اختياري)", "Tagline under the name (optional)")}
                </span>
                <Input
                  value={identity.tagline}
                  maxLength={80}
                  disabled={!canEdit}
                  placeholder={t("مثال: للتجارة والمقاولات", "e.g. Trading & Contracting")}
                  onChange={(e) => updateIdentity({ tagline: e.target.value })}
                  className="h-9"
                />
              </label>
            </div>
          </SettingsPanel>

          <SettingsPanel
            icon={<Palette />}
            title={t("الألوان", "Colours")}
            description={t(
              "تنعكس على رؤوس الجداول وبطاقات الإجماليات والخطوط",
              "Applied to table headers, totals and lines",
            )}
          >
            <div className="space-y-3">
              {colorField(
                "primaryColor",
                IDENTITY_PRIMARY_PALETTE,
                t("اللون الأساسي", "Primary colour"),
              )}
              {colorField(
                "accentColor",
                IDENTITY_ACCENT_PALETTE,
                t("لون التمييز", "Accent colour"),
              )}
            </div>
          </SettingsPanel>

          <SettingsPanel
            icon={<SlidersHorizontal />}
            title={t("ما يظهر في التقارير", "What reports show")}
          >
            <div className="grid gap-0.5 sm:grid-cols-2">
              {TOGGLES.map((tg) => (
                <SettingsSwitchRow
                  key={tg.key}
                  id={`identity-${tg.key}`}
                  label={isAr ? tg.ar : tg.en}
                  hint={isAr ? tg.hintAr : tg.hintEn}
                  checked={Boolean(identity[tg.key])}
                  disabled={!canEdit}
                  onChange={(checked) =>
                    updateIdentity({ [tg.key]: checked } as Partial<ReportIdentity>)
                  }
                />
              ))}
            </div>
            <div className="mt-3 space-y-1.5 border-t border-border/50 pt-3">
              <div className="text-xs font-semibold text-foreground">
                {t("رمز العملة داخل الجداول", "Currency symbol in tables")}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {t(
                  "العملة تظهر دائماً في شريط البيانات وبطاقات الإجماليات",
                  "The currency always shows in the info strip and total cards",
                )}
              </p>
              <div
                role="radiogroup"
                aria-label={t("رمز العملة داخل الجداول", "Currency symbol in tables")}
                className="inline-flex flex-wrap gap-1 rounded-lg border border-border/60 p-1"
              >
                {TABLE_CURRENCY_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={identity.tableCurrency === o.value}
                    disabled={!canEdit}
                    onClick={() => updateIdentity({ tableCurrency: o.value })}
                    className={cn(
                      "h-8 rounded-md px-3 text-xs font-medium text-muted-foreground transition",
                      identity.tableCurrency === o.value &&
                        "bg-primary text-primary-foreground shadow-sm",
                    )}
                  >
                    {isAr ? o.ar : o.en}
                  </button>
                ))}
              </div>
            </div>
          </SettingsPanel>

          <SettingsPanel
            icon={<PenLine />}
            title={t("مسميات التوقيعات", "Signature titles")}
            description={t(
              "اتركها فارغة لاستخدام المسميات المناسبة لكل مستند",
              "Leave empty to use each document's own titles",
            )}
          >
            <div className="grid gap-2 sm:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Input
                  key={i}
                  value={identity.signatureLabels[i] ?? ""}
                  maxLength={40}
                  disabled={!canEdit || !identity.showSignatures}
                  placeholder={
                    [
                      t("المحاسب المسؤول", "Accountant"),
                      t("المراجع والمدقق", "Auditor"),
                      t("المدير العام", "General manager"),
                    ][i]
                  }
                  onChange={(e) => {
                    const next = [0, 1, 2].map((j) =>
                      j === i ? e.target.value : (identity.signatureLabels[j] ?? ""),
                    );
                    updateIdentity({ signatureLabels: next });
                  }}
                  className="h-9"
                />
              ))}
            </div>
          </SettingsPanel>

          {canEdit ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                updateIdentity({ ...DEFAULT_REPORT_IDENTITY, tagline: identity.tagline })
              }
            >
              <RotateCcw className="size-3.5" />
              {t("استعادة الهوية الافتراضية", "Restore default identity")}
            </Button>
          ) : null}
        </div>

        <div className="min-w-0 xl:sticky xl:top-2 xl:self-start">
          <SettingsPanel
            icon={<Eye />}
            title={t("معاينة مباشرة", "Live preview")}
            description={t(
              "نموذج بأرقام توضيحية — كل التقارير تتبع هذه الهوية بعد الحفظ",
              "Sample figures — every report follows this identity once saved",
            )}
            bodyClassName="p-0"
          >
            <iframe
              title={t("معاينة هوية التقارير", "Report identity preview")}
              srcDoc={previewHtml}
              sandbox=""
              className="h-[640px] w-full border-0 bg-[#e9e5dc]"
            />
          </SettingsPanel>
        </div>
      </div>
    </div>
  );
}
