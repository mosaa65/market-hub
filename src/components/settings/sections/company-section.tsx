import {
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type DragEvent,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  AtSign,
  BadgeCheck,
  Building2,
  Camera,
  Check,
  CircleDashed,
  Coins,
  Eye,
  FileText,
  Hash,
  ImagePlus,
  Languages,
  ListChecks,
  LoaderCircle,
  MapPin,
  Phone,
  PhoneCall,
  Receipt,
  ScrollText,
  Store,
  Trash2,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { SettingsPanel, SettingsReadOnlyNote } from "../settings-blocks";

interface CompanySectionProps {
  form: Record<string, unknown>;
  setForm: Dispatch<SetStateAction<Record<string, unknown>>>;
  canEdit: boolean;
  lang: string;
}

type FieldKey =
  | "name_ar"
  | "name_en"
  | "name"
  | "legal_name"
  | "logo_url"
  | "tax_number"
  | "phone"
  | "email"
  | "address";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ACCEPTED_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];

/**
 * Company profile — the identity printed on every invoice, voucher and report.
 *
 * Layout: a compact identity header (logo, names, completeness), then the
 * form in two dense panels with a sticky live header preview beside it on
 * wide screens. On phones everything stacks in one column with 40px touch
 * targets. Saving stays with the unified settings save bar.
 */
export function CompanySection({ form, setForm, canEdit, lang }: CompanySectionProps) {
  const isAr = lang === "ar";
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isDraggingLogo, setIsDraggingLogo] = useState(false);
  const [previewMode, setPreviewMode] = useState<"a4" | "receipt">("a4");

  const value = (key: string) => String(form[key] ?? "");
  const setField = (key: string, next: string | null) =>
    setForm((current) => ({ ...current, [key]: next }));

  const logoUrl = value("logo_url");
  const displayName =
    value("name_ar").trim() || value("name").trim() || (isAr ? "اسم المنشأة" : "Company name");
  const displayNameEn = value("name_en").trim();
  const legalName = value("legal_name").trim();
  const currencyCode = value("currency") || "YER";
  const currencySymbol = value("currency_symbol") || currencyCode;
  const email = value("email").trim();
  const emailInvalid = Boolean(email) && !EMAIL_RE.test(email);
  const hasName = Boolean(value("name_ar").trim() || value("name").trim());
  // One letter, like the party avatars used across the system.
  const initials = hasName ? Array.from(displayName.trim())[0] : "";

  const checklist = useMemo(
    () =>
      [
        { key: "name_ar", labelAr: "الاسم بالعربية", labelEn: "Arabic name" },
        { key: "name_en", labelAr: "الاسم بالإنجليزية", labelEn: "English name" },
        { key: "name", labelAr: "الاسم التجاري", labelEn: "Trade name" },
        { key: "legal_name", labelAr: "الاسم القانوني", labelEn: "Legal name" },
        { key: "logo_url", labelAr: "الشعار", labelEn: "Logo" },
        { key: "tax_number", labelAr: "الرقم الضريبي", labelEn: "Tax number" },
        { key: "phone", labelAr: "الهاتف", labelEn: "Phone" },
        { key: "email", labelAr: "البريد الإلكتروني", labelEn: "Email" },
        { key: "address", labelAr: "العنوان", labelEn: "Address" },
      ].map((item) => ({
        ...item,
        key: item.key as FieldKey,
        done: String(form[item.key] ?? "").trim().length > 0,
      })),
    [form],
  );
  const doneCount = checklist.filter((item) => item.done).length;
  const completion = Math.round((doneCount / checklist.length) * 100);

  const focusField = (key: FieldKey) => {
    if (key === "logo_url") {
      if (canEdit) logoInputRef.current?.click();
      return;
    }
    const el = document.getElementById(`company-${key}`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    (el as HTMLInputElement | null)?.focus({ preventScroll: true });
  };

  const fileToCompactLogoDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Failed to read image file"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Invalid image file"));
        img.onload = () => {
          const maxDim = 360;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const width = Math.max(1, Math.round((img.width || 1) * scale));
          const height = Math.max(1, Math.round((img.height || 1) * scale));
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(String(reader.result));
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const mime = file.type === "image/png" ? "image/png" : "image/webp";
          resolve(canvas.toDataURL(mime, 0.9));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

  const uploadLogo = async (file?: File) => {
    if (!file || !canEdit) return;
    if (!ACCEPTED_LOGO_TYPES.includes(file.type)) {
      toast.error(isAr ? "اختر صورة PNG أو JPG أو WebP." : "Choose a PNG, JPG, or WebP image.");
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      toast.error(isAr ? "يجب ألا يتجاوز حجم الشعار 3 ميجابايت." : "Logo must be 3 MB or smaller.");
      return;
    }

    setIsUploadingLogo(true);
    const extension =
      file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `company/logo-${Date.now()}.${extension}`;
    try {
      let nextLogoUrl: string | null = null;
      const { error } = await supabase.storage.from("company-logos").upload(path, file, {
        contentType: file.type,
        cacheControl: "31536000",
        upsert: false,
      });

      if (!error) {
        const { data } = supabase.storage.from("company-logos").getPublicUrl(path);
        nextLogoUrl = data.publicUrl;
      } else {
        // Fallback to a compact embedded data URL if the bucket is unavailable.
        nextLogoUrl = await fileToCompactLogoDataUrl(file);
      }

      setField("logo_url", nextLogoUrl);
      toast.success(
        isAr ? "تم رفع الشعار. احفظ التغييرات لتطبيقه." : "Logo uploaded. Save to apply it.",
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : isAr
            ? "تعذر رفع الشعار. حاول مرة أخرى."
            : "Could not upload the logo. Try again.",
      );
    } finally {
      setIsUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  };

  const onLogoDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setIsDraggingLogo(false);
    void uploadLogo(event.dataTransfer.files?.[0]);
  };

  const logoEditable = canEdit && !isUploadingLogo;

  return (
    <div className="space-y-3" dir={isAr ? "rtl" : "ltr"}>
      {!canEdit && (
        <SettingsReadOnlyNote>
          {isAr
            ? "عرض فقط — تعديل بيانات المنشأة متاح للمالك والمدير."
            : "View only — owners and managers can edit the company profile."}
        </SettingsReadOnlyNote>
      )}

      <input
        ref={logoInputRef}
        type="file"
        accept={ACCEPTED_LOGO_TYPES.join(",")}
        className="sr-only"
        tabIndex={-1}
        disabled={!logoEditable}
        onChange={(event) => void uploadLogo(event.target.files?.[0])}
      />

      {/* ── Identity header ─────────────────────────────────────────── */}
      <section className="relative overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-l from-primary/15 via-primary/5 to-transparent sm:h-full sm:bg-gradient-to-l sm:from-primary/10 sm:via-transparent"
        />
        <div className="relative flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-4 sm:p-4">
          <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
            {/* Logo tile — click or drop an image to replace it */}
            <div className="relative shrink-0">
              <button
                type="button"
                disabled={!logoEditable}
                onClick={() => logoInputRef.current?.click()}
                onDragOver={(event) => {
                  if (!logoEditable) return;
                  event.preventDefault();
                  setIsDraggingLogo(true);
                }}
                onDragLeave={() => setIsDraggingLogo(false)}
                onDrop={onLogoDrop}
                aria-label={isAr ? "تغيير شعار المنشأة" : "Change company logo"}
                title={
                  canEdit
                    ? isAr
                      ? "اضغط أو اسحب صورة الشعار هنا"
                      : "Click or drop a logo"
                    : undefined
                }
                className={cn(
                  "group relative grid size-16 place-items-center overflow-hidden rounded-2xl border bg-background shadow-sm ring-4 ring-background transition-all sm:size-20",
                  "focus-visible:outline-none focus-visible:ring-primary/30",
                  isDraggingLogo
                    ? "border-primary border-dashed ring-primary/20"
                    : "border-border/70",
                  logoEditable && "cursor-pointer hover:border-primary/50",
                )}
              >
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt={isAr ? "شعار المنشأة" : "Company logo"}
                    className="max-h-[85%] max-w-[85%] object-contain"
                    onError={(event) => {
                      event.currentTarget.style.display = "none";
                    }}
                  />
                ) : (
                  <span className="grid size-full place-items-center bg-gradient-to-br from-primary to-primary/70 text-xl font-black text-primary-foreground sm:text-2xl">
                    {initials || <Building2 className="size-7" />}
                  </span>
                )}
                {logoEditable && (
                  <span className="absolute inset-0 grid place-items-center bg-foreground/45 text-background opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                    <Camera className="size-5" />
                  </span>
                )}
                {isUploadingLogo && (
                  <span className="absolute inset-0 grid place-items-center bg-background/80">
                    <LoaderCircle className="size-5 animate-spin text-primary" />
                  </span>
                )}
              </button>
              {canEdit && (
                <span className="absolute -bottom-1 -end-1 grid size-6 place-items-center rounded-full border-2 border-card bg-primary text-primary-foreground shadow-sm">
                  <ImagePlus className="size-3" />
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <h2 className="truncate text-base font-black leading-6 text-foreground sm:text-lg">
                  {displayName}
                </h2>
                {doneCount === checklist.length && (
                  <BadgeCheck
                    className="size-4 shrink-0 text-primary"
                    aria-label={isAr ? "ملف مكتمل" : "Complete"}
                  />
                )}
              </div>
              {displayNameEn ? (
                <p
                  dir="ltr"
                  className={cn(
                    "truncate text-xs font-medium text-muted-foreground",
                    isAr && "text-right",
                  )}
                >
                  {displayNameEn}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <Chip icon={<Coins />}>
                  {currencySymbol} · {currencyCode}
                </Chip>
                {value("tax_number") ? (
                  <Chip icon={<Hash />} mono>
                    {value("tax_number")}
                  </Chip>
                ) : null}
                {legalName ? (
                  <Chip icon={<ScrollText />} className="hidden sm:inline-flex">
                    <span className="max-w-[16rem] truncate">{legalName}</span>
                  </Chip>
                ) : null}
              </div>
            </div>
          </div>

          {/* Completeness + logo actions */}
          <div className="flex items-center gap-3 border-t border-border/50 pt-3 sm:border-0 sm:pt-0">
            <div className="flex flex-1 items-center gap-2.5 sm:flex-none">
              <CompletionRing percent={completion} />
              <div className="min-w-0 leading-tight">
                <div className="text-xs font-bold text-foreground">
                  {isAr ? "اكتمال الملف" : "Profile"}
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {isAr
                    ? `${doneCount} من ${checklist.length} حقول`
                    : `${doneCount} of ${checklist.length} fields`}
                </div>
              </div>
            </div>
            {canEdit && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!logoEditable}
                  onClick={() => logoInputRef.current?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/70 bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                >
                  <Camera className="size-3.5" />
                  {logoUrl
                    ? isAr
                      ? "تغيير الشعار"
                      : "Change logo"
                    : isAr
                      ? "رفع شعار"
                      : "Upload logo"}
                </button>
                {logoUrl ? (
                  <button
                    type="button"
                    disabled={!logoEditable}
                    onClick={() => setField("logo_url", null)}
                    aria-label={isAr ? "إزالة الشعار" : "Remove logo"}
                    title={isAr ? "إزالة الشعار" : "Remove logo"}
                    className="grid size-9 place-items-center rounded-lg border border-border/70 bg-background text-muted-foreground transition-colors hover:border-destructive/40 hover:text-destructive disabled:opacity-50"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
        {/* ── Form ─────────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-3">
          <SettingsPanel
            icon={<Languages />}
            title={isAr ? "الهوية والأسماء" : "Identity & names"}
            description={
              isAr
                ? "تظهر في ترويسة الفواتير والسندات والتقارير"
                : "Printed on invoice, voucher and report headers"
            }
            bodyClassName="p-3"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                id="company-name_ar"
                icon={<Building2 />}
                label={isAr ? "الاسم بالعربية" : "Arabic name"}
              >
                <Input
                  id="company-name_ar"
                  dir="rtl"
                  value={value("name_ar")}
                  onChange={(e) => setField("name_ar", e.target.value)}
                  disabled={!canEdit}
                  placeholder={isAr ? "الاسم العربي المعتمد" : "Official Arabic name"}
                  className={inputClass(isAr)}
                />
              </Field>
              <Field
                id="company-name_en"
                icon={<Languages />}
                label={isAr ? "الاسم بالإنجليزية" : "English name"}
              >
                <Input
                  id="company-name_en"
                  dir="ltr"
                  value={value("name_en")}
                  onChange={(e) => setField("name_en", e.target.value)}
                  disabled={!canEdit}
                  placeholder="Official English name"
                  className={inputClass(isAr)}
                />
              </Field>
              <Field
                id="company-name"
                icon={<Store />}
                label={isAr ? "الاسم التجاري" : "Trade name"}
                hint={isAr ? "الاسم الشائع المعروض للعملاء" : "The name customers know"}
              >
                <Input
                  id="company-name"
                  value={value("name")}
                  onChange={(e) => setField("name", e.target.value)}
                  disabled={!canEdit}
                  placeholder={isAr ? "اسم المتجر أو المؤسسة" : "Store or trade name"}
                  className={inputClass(isAr)}
                />
              </Field>
              <Field
                id="company-legal_name"
                icon={<ScrollText />}
                label={isAr ? "الاسم القانوني" : "Legal name"}
                hint={isAr ? "كما في السجل التجاري" : "As in the commercial register"}
              >
                <Input
                  id="company-legal_name"
                  value={value("legal_name")}
                  onChange={(e) => setField("legal_name", e.target.value)}
                  disabled={!canEdit}
                  placeholder={isAr ? "الاسم الرسمي حسب السجل" : "Official legal entity name"}
                  className={inputClass(isAr)}
                />
              </Field>
            </div>
          </SettingsPanel>

          <SettingsPanel
            icon={<PhoneCall />}
            tone="info"
            title={isAr ? "التواصل والعنوان" : "Contact & address"}
            description={
              isAr
                ? "بيانات التواصل الرسمية والرقم الضريبي"
                : "Official contact details and tax number"
            }
            bodyClassName="p-3"
          >
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <Field
                id="company-tax_number"
                icon={<Hash />}
                label={isAr ? "الرقم الضريبي" : "Tax number"}
              >
                <Input
                  id="company-tax_number"
                  dir="ltr"
                  inputMode="numeric"
                  value={value("tax_number")}
                  onChange={(e) => setField("tax_number", e.target.value)}
                  disabled={!canEdit}
                  placeholder="300000000000003"
                  className={cn(inputClass(isAr), "font-mono", isAr && "text-right")}
                />
              </Field>
              <Field
                id="company-phone"
                icon={<Phone />}
                label={isAr ? "الهاتف الرئيسي" : "Main phone"}
              >
                <Input
                  id="company-phone"
                  type="tel"
                  dir="ltr"
                  inputMode="tel"
                  value={value("phone")}
                  onChange={(e) => setField("phone", e.target.value)}
                  disabled={!canEdit}
                  placeholder="+967 7XX XXX XXX"
                  className={cn(inputClass(isAr), "font-mono", isAr && "text-right")}
                />
              </Field>
              <Field
                id="company-email"
                icon={<AtSign />}
                label={isAr ? "البريد الإلكتروني" : "Email"}
                error={
                  emailInvalid
                    ? isAr
                      ? "صيغة البريد غير صحيحة"
                      : "Invalid email format"
                    : undefined
                }
                className="sm:col-span-2 xl:col-span-1"
              >
                <Input
                  id="company-email"
                  type="email"
                  dir="ltr"
                  inputMode="email"
                  autoComplete="email"
                  value={value("email")}
                  onChange={(e) => setField("email", e.target.value)}
                  disabled={!canEdit}
                  aria-invalid={emailInvalid || undefined}
                  placeholder="info@company.com"
                  className={cn(
                    inputClass(isAr),
                    "font-mono",
                    isAr && "text-right",
                    emailInvalid && "border-destructive focus-visible:ring-destructive/40",
                  )}
                />
              </Field>
              <Field
                id="company-contact_numbers"
                icon={<PhoneCall />}
                label={isAr ? "أرقام تواصل إضافية" : "Extra contact numbers"}
                hint={
                  isAr
                    ? "افصل بينها بفاصلة — تُطبع بجانب الهاتف"
                    : "Comma separated — printed next to the phone"
                }
                className="sm:col-span-2 xl:col-span-3"
              >
                <Input
                  id="company-contact_numbers"
                  dir="ltr"
                  inputMode="tel"
                  value={value("contact_numbers")}
                  onChange={(e) => setField("contact_numbers", e.target.value)}
                  disabled={!canEdit}
                  placeholder="+967 1 234 567, +967 7XX XXX XXX"
                  className={cn(inputClass(isAr), "font-mono", isAr && "text-right")}
                />
              </Field>
              <Field
                id="company-address"
                icon={<MapPin />}
                label={isAr ? "العنوان" : "Address"}
                className="sm:col-span-2 xl:col-span-3"
              >
                <Textarea
                  id="company-address"
                  rows={2}
                  value={value("address")}
                  onChange={(e) => setField("address", e.target.value)}
                  disabled={!canEdit}
                  placeholder={
                    isAr
                      ? "المدينة، الشارع، المبنى، الرمز البريدي"
                      : "City, street, building, postal code"
                  }
                  className={cn(
                    "min-h-[4.5rem] resize-none rounded-lg text-sm",
                    isAr ? "pr-9 pl-3" : "pl-9 pr-3",
                  )}
                />
              </Field>
            </div>
          </SettingsPanel>
        </div>

        {/* ── Live preview + checklist ─────────────────────────────── */}
        <aside className="min-w-0 space-y-3 lg:sticky lg:top-0">
          <SettingsPanel
            icon={<Eye />}
            tone="success"
            title={isAr ? "معاينة الترويسة" : "Header preview"}
            meta={
              <div
                role="tablist"
                aria-label={isAr ? "نوع المعاينة" : "Preview type"}
                className="flex shrink-0 items-center rounded-lg border border-border/60 bg-muted/40 p-0.5"
              >
                <PreviewTab
                  active={previewMode === "a4"}
                  onClick={() => setPreviewMode("a4")}
                  icon={<FileText />}
                  label="A4"
                />
                <PreviewTab
                  active={previewMode === "receipt"}
                  onClick={() => setPreviewMode("receipt")}
                  icon={<Receipt />}
                  label={isAr ? "إيصال" : "Receipt"}
                />
              </div>
            }
            bodyClassName="bg-muted/30 p-3"
          >
            {previewMode === "a4" ? (
              <div className="rounded-lg border border-border/60 bg-background p-3 shadow-xs">
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b-2 border-primary/30 pb-2.5">
                  <div dir="rtl" className="min-w-0 space-y-0.5 text-right">
                    <div className="truncate text-[12px] font-black text-foreground">
                      {displayName}
                    </div>
                    {legalName ? (
                      <div className="truncate text-[9.5px] text-muted-foreground">{legalName}</div>
                    ) : null}
                    {value("tax_number") ? (
                      <div className="truncate font-mono text-[9.5px] font-bold text-foreground">
                        {value("tax_number")}
                      </div>
                    ) : null}
                  </div>
                  <PreviewLogo url={logoUrl} initials={initials} size="md" />
                  <div dir="ltr" className="min-w-0 space-y-0.5 text-left">
                    <div className="truncate text-[12px] font-black text-foreground">
                      {displayNameEn || (isAr ? "—" : displayName)}
                    </div>
                    {value("phone") ? (
                      <div className="truncate font-mono text-[9.5px] text-muted-foreground">
                        {value("phone")}
                      </div>
                    ) : null}
                    {email ? (
                      <div className="truncate font-mono text-[9.5px] text-muted-foreground">
                        {email}
                      </div>
                    ) : null}
                  </div>
                </div>
                {value("address") ? (
                  <div className="mt-2 flex items-center justify-center gap-1 text-[9.5px] text-muted-foreground">
                    <MapPin className="size-2.5 shrink-0" />
                    <span className="truncate">{value("address")}</span>
                  </div>
                ) : null}
                <div className="mt-2.5 space-y-1.5" aria-hidden="true">
                  <div className="h-1.5 w-2/3 rounded-full bg-muted" />
                  <div className="h-1.5 w-full rounded-full bg-muted/70" />
                  <div className="h-1.5 w-5/6 rounded-full bg-muted/70" />
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-[220px] space-y-1 rounded-lg border border-border/60 bg-background px-3 py-3 text-center font-mono shadow-xs">
                <div className="flex justify-center pb-1">
                  <PreviewLogo url={logoUrl} initials={initials} size="sm" />
                </div>
                <div className="truncate text-[12px] font-black text-foreground">{displayName}</div>
                {displayNameEn ? (
                  <div dir="ltr" className="truncate text-[10px] text-muted-foreground">
                    {displayNameEn}
                  </div>
                ) : null}
                {value("tax_number") ? (
                  <div className="truncate text-[10px] font-bold text-foreground">
                    {isAr ? "ض.ر: " : "VAT: "}
                    {value("tax_number")}
                  </div>
                ) : null}
                {value("phone") ? (
                  <div dir="ltr" className="truncate text-[10px] text-muted-foreground">
                    {value("phone")}
                  </div>
                ) : null}
                {value("address") ? (
                  <div className="line-clamp-2 text-[9.5px] text-muted-foreground">
                    {value("address")}
                  </div>
                ) : null}
                <div className="my-1.5 border-b border-dashed border-border" />
                <div className="text-[9.5px] text-muted-foreground">
                  {isAr ? "*** إيصال مبيعات ***" : "*** Sales receipt ***"}
                </div>
              </div>
            )}
          </SettingsPanel>

          <SettingsPanel
            icon={<ListChecks />}
            tone={doneCount === checklist.length ? "success" : "warning"}
            title={isAr ? "جاهزية الملف" : "Profile checklist"}
            meta={
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold tabular-nums text-muted-foreground">
                {doneCount}/{checklist.length}
              </span>
            }
            bodyClassName="p-2"
          >
            <div className="h-1.5 overflow-hidden rounded-full bg-muted mx-1 mb-2">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-500",
                  doneCount === checklist.length ? "bg-emerald-500" : "bg-primary",
                )}
                style={{ width: `${completion}%` }}
              />
            </div>
            <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-2">
              {checklist.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    onClick={() => focusField(item.key)}
                    className={cn(
                      "flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-start text-[11.5px] transition-colors hover:bg-muted/60",
                      item.done ? "text-muted-foreground" : "font-semibold text-foreground",
                    )}
                  >
                    {item.done ? (
                      <span className="grid size-4 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        <Check className="size-2.5" strokeWidth={3} />
                      </span>
                    ) : (
                      <CircleDashed className="size-4 shrink-0 text-amber-500" />
                    )}
                    <span className="truncate">{isAr ? item.labelAr : item.labelEn}</span>
                  </button>
                </li>
              ))}
            </ul>
          </SettingsPanel>
        </aside>
      </div>
    </div>
  );
}

/**
 * Padding is physical (not ps/pe) because some inputs are forced to dir="ltr"
 * (phone, email, tax number) while the icon follows the page direction.
 */
const inputClass = (isAr: boolean) =>
  cn("h-10 rounded-lg text-sm", isAr ? "pr-9 pl-3" : "pl-9 pr-3");

function Field({
  id,
  icon,
  label,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  icon: ReactNode;
  label: string;
  hint?: string;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("grid min-w-0 gap-1", className)}>
      <label htmlFor={id} className="text-[11.5px] font-semibold text-foreground/80">
        {label}
      </label>
      <div className="relative">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute start-3 top-[0.7rem] text-muted-foreground [&_svg]:size-4"
        >
          {icon}
        </span>
        {children}
      </div>
      {error ? (
        <span role="alert" className="text-[11px] font-medium text-destructive">
          {error}
        </span>
      ) : hint ? (
        <span className="text-[11px] leading-4 text-muted-foreground">{hint}</span>
      ) : null}
    </div>
  );
}

function Chip({
  icon,
  mono,
  className,
  children,
}: {
  icon: ReactNode;
  mono?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 max-w-full items-center gap-1 rounded-full border border-border/60 bg-background/80 px-2 text-[11px] font-semibold text-muted-foreground [&_svg]:size-3 [&_svg]:shrink-0 [&_svg]:text-primary",
        mono && "font-mono",
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}

function CompletionRing({ percent }: { percent: number }) {
  const radius = 16;
  const circumference = 2 * Math.PI * radius;
  const complete = percent >= 100;
  return (
    <div className="relative grid size-11 shrink-0 place-items-center">
      <svg viewBox="0 0 40 40" className="size-11 -rotate-90">
        <circle cx="20" cy="20" r={radius} fill="none" strokeWidth="4" className="stroke-muted" />
        <circle
          cx="20"
          cy="20"
          r={radius}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - percent / 100)}
          className={cn(
            "transition-[stroke-dashoffset] duration-700",
            complete ? "stroke-emerald-500" : "stroke-primary",
          )}
        />
      </svg>
      <span className="absolute text-[10.5px] font-black tabular-nums text-foreground">
        {complete ? <Check className="size-4 text-emerald-600" strokeWidth={3} /> : `${percent}%`}
      </span>
    </div>
  );
}

function PreviewTab({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-colors [&_svg]:size-3",
        active
          ? "bg-background text-foreground shadow-xs"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function PreviewLogo({
  url,
  initials,
  size,
}: {
  url: string;
  initials: string;
  size: "sm" | "md";
}) {
  const box = size === "md" ? "size-11" : "size-9";
  return (
    <div
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-lg border border-border/60 bg-white",
        box,
      )}
    >
      {url ? (
        <img src={url} alt="" className="max-h-[85%] max-w-[85%] object-contain" />
      ) : (
        <span className="grid size-full place-items-center bg-primary/10 text-xs font-black text-primary">
          {initials || <Building2 className="size-4" />}
        </span>
      )}
    </div>
  );
}
