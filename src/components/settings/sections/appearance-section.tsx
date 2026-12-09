import { useEffect, useState } from "react";
import {
  Languages,
  Palette,
  Sun,
  Moon,
  Check,
  Sparkles,
  Plus,
  Trash2,
  RotateCcw,
  CheckCircle2,
  Eye,
  Sliders,
  ShieldAlert,
  Cloud,
  CloudCheck,
  RefreshCw,
  Laptop,
  Layers,
  Type,
  Bell,
  Volume2,
  VolumeX,
  AlertTriangle,
  AlertOctagon,
  Info,
} from "lucide-react";
import { toast } from "@/components/ui/sonner";
import {
  isToastSoundEnabled,
  setToastSoundEnabled,
  getStoredToastPosition,
  setStoredToastPosition,
  type ToastPositionType,
} from "@/lib/toast-sound";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { MODE_VARIANTS, type ModeVariantId } from "@/lib/color-theme";
import { CURATED_FONTS, DEFAULT_FONT_THEME, type FontThemeId } from "@/lib/font-theme";
import { AutoSaveBadge } from "@/components/settings/auto-save-badge";
import { ThemeVisualTestSuite } from "@/components/theme/theme-visual-test-suite";
import { CURATED_THEMES, type AccentThemeId, type ArchivedColor } from "@/lib/color-theme";

interface AppearanceSectionProps {
  canEdit?: boolean;
}

export function AppearanceSection({ canEdit = true }: AppearanceSectionProps) {
  const { lang, setLang } = useI18n();
  const isAr = lang === "ar";
  const {
    theme,
    setTheme,
    modeVariant,
    setModeVariant,
    fontTheme,
    setFontTheme,
    accentTheme,
    setAccentTheme,
    customColor,
    setCustomColor,
    colorArchive,
    addToArchive,
    removeFromArchive,
    resetArchive,
    userId,
    isCloudSynced,
    syncStatus,
    lastSyncedAt,
    forceSyncCloud,
  } = useTheme();

  const [hexInput, setHexInput] = useState(customColor);
  const [colorNameInput, setColorNameInput] = useState("");
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => isToastSoundEnabled());
  const [toastPosition, setToastPositionState] = useState<ToastPositionType>(() =>
    getStoredToastPosition(),
  );
  // كل تغيير في المظهر/اللغة/اللون/الخط يُحفظ فوراً في مخزن التفضيلات —
  // الشارة تُعلم المستخدم بذلك دون زر حفظ.
  const [savePulse, setSavePulse] = useState(0);
  useEffect(() => {
    setSavePulse((n) => n + 1);
  }, [theme, lang, accentTheme, customColor, fontTheme, soundEnabled, toastPosition]);

  const handleHexChange = (value: string) => {
    let clean = value.trim();
    if (!clean.startsWith("#") && clean.length > 0) clean = "#" + clean;
    setHexInput(clean);
    if (/^#[0-9A-Fa-f]{6}$/.test(clean)) {
      setCustomColor(clean);
      if (accentTheme === "custom") {
        // live update
      }
    }
  };

  const handleSaveToArchive = () => {
    if (!/^#[0-9A-Fa-f]{6}$/.test(hexInput)) return;
    const name = colorNameInput.trim() || undefined;
    addToArchive(hexInput, name, name);
    setColorNameInput("");
    setCopyFeedback(isAr ? "تمت الإضافة للأرشيف بنجاح" : "Added to archive");
    setTimeout(() => setCopyFeedback(null), 2500);
  };

  return (
    <div className="space-y-6">
      {/* 1. السمة العامة (فاتح / مظلم) ولغة الواجهة */}
      <Card className="rounded-3xl border-border/80 shadow-xs">
        <CardHeader className="border-b border-border/50 pb-4">
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <div className="p-2 rounded-xl bg-primary/10 text-primary">
              <Sun className="h-5 w-5 dark:hidden" />
              <Moon className="h-5 w-5 hidden dark:block text-amber-400" />
            </div>
            <div>
              <div>{isAr ? "وضع العرض ولغة الواجهة" : "Display Mode & Language"}</div>
              <div className="text-xs text-muted-foreground font-normal mt-0.5">
                {isAr
                  ? "تحديد البيئة الضوئية للنظام (ليلي / نهاري) ولغة الخطوط والاتجاه — تُحفظ تلقائياً"
                  : "Choose light/dark display mode and interface language — saved automatically"}
              </div>
            </div>
            <AutoSaveBadge lang={isAr ? "ar" : "en"} trigger={savePulse} className="ms-auto" />
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-5 space-y-4">
          {/* اختيار درجة الوضع النهاري / الليلي */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-border/80 bg-surface/70 p-4">
            <div>
              <div className="text-sm font-semibold flex items-center gap-2">
                <span>{isAr ? "وضع العرض ودرجاته" : "Display Mode & Variants"}</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium">
                  {theme === "dark"
                    ? MODE_VARIANTS[modeVariant].base === "dark"
                      ? isAr
                        ? MODE_VARIANTS[modeVariant].name_ar
                        : MODE_VARIANTS[modeVariant].name_en
                      : isAr
                        ? "ليلي فاخر"
                        : "Dark Obsidian"
                    : MODE_VARIANTS[modeVariant].base === "light"
                      ? isAr
                        ? MODE_VARIANTS[modeVariant].name_ar
                        : MODE_VARIANTS[modeVariant].name_en
                      : isAr
                        ? "نهاري معتمد"
                        : "Default Light"}
                </span>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {isAr
                  ? "اختر الدرجة المناسبة: أبيض بورسلان، فخم عاجي، أبيض نقي، ليلي أصلي، رمادي فحمي، أو معتم عميق."
                  : "Pick a variant: porcelain, ivory, pure white, classic dark, charcoal, or deep midnight."}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 shrink-0">
              {[
                {
                  variant: "porcelain" as ModeVariantId,
                  base: "light" as const,
                  label_ar: "أبيض فخم أنيق",
                  label_en: "Luxe Porcelain",
                  icon: Sparkles,
                },
                {
                  variant: "default" as ModeVariantId,
                  base: "light" as const,
                  label_ar: "دافئ أصلي",
                  label_en: "Warm Original",
                  icon: Sun,
                },
                {
                  variant: "luxe" as ModeVariantId,
                  base: "light" as const,
                  label_ar: "فخم عاجي",
                  label_en: "Ivory Luxe",
                  icon: Sparkles,
                },
                {
                  variant: "pure" as ModeVariantId,
                  base: "light" as const,
                  label_ar: "أبيض نقي",
                  label_en: "Pure White",
                  icon: Sun,
                },
                {
                  variant: "sand" as ModeVariantId,
                  base: "light" as const,
                  label_ar: "رملي دافئ",
                  label_en: "Warm Sand",
                  icon: Sparkles,
                },
                {
                  variant: "mist" as ModeVariantId,
                  base: "light" as const,
                  label_ar: "رمادي ناعم",
                  label_en: "Soft Mist",
                  icon: Sun,
                },
                {
                  variant: "default" as ModeVariantId,
                  base: "dark" as const,
                  label_ar: "ليلي أصلي",
                  label_en: "Classic Dark",
                  icon: Moon,
                },
                {
                  variant: "slate" as ModeVariantId,
                  base: "dark" as const,
                  label_ar: "رمادي فحمي",
                  label_en: "Charcoal",
                  icon: Moon,
                },
                {
                  variant: "deep" as ModeVariantId,
                  base: "dark" as const,
                  label_ar: "معتم عميق",
                  label_en: "Deep Midnight",
                  icon: Moon,
                },
                {
                  variant: "navy" as ModeVariantId,
                  base: "dark" as const,
                  label_ar: "أزرق نيلي",
                  label_en: "Midnight Navy",
                  icon: Moon,
                },
                {
                  variant: "cocoa" as ModeVariantId,
                  base: "dark" as const,
                  label_ar: "قهوة دافئة",
                  label_en: "Warm Cocoa",
                  icon: Moon,
                },
              ].map((opt) => {
                const isActive = theme === opt.base && modeVariant === opt.variant;
                const Icon = opt.icon;
                return (
                  <button
                    key={`${opt.base}-${opt.variant}`}
                    type="button"
                    onClick={() => {
                      setTheme(opt.base);
                      setModeVariant(opt.variant);
                    }}
                    className={`flex flex-col items-center gap-1 rounded-xl border px-3 py-2 text-[11px] font-bold transition-all ${
                      isActive
                        ? "bg-primary text-primary-foreground border-primary shadow-xs"
                        : "border-border bg-surface text-muted-foreground hover:text-foreground hover:border-primary/40"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{isAr ? opt.label_ar : opt.label_en}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* تبديل اللغة */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-border/80 bg-surface/70 p-4">
            <div>
              <div className="text-sm font-semibold flex items-center gap-2">
                <Languages className="h-4 w-4 text-primary" />
                <span>{isAr ? "لغة عرض الواجهة" : "Interface Language"}</span>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {isAr
                  ? "اختر لغة الواجهة الرئيسية للنظام، يتم ضبط الاتجاه والمحاذاة تلقائياً."
                  : "Select the primary display language. Layout direction updates automatically."}
              </div>
            </div>
            <div className="inline-flex rounded-full border border-border bg-surface p-1 shadow-xs shrink-0">
              <button
                type="button"
                onClick={() => setLang("ar")}
                className={`h-9 rounded-full px-5 text-xs font-bold transition-all ${
                  lang === "ar"
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                العربية
              </button>
              <button
                type="button"
                onClick={() => setLang("en")}
                className={`h-9 rounded-full px-5 text-xs font-bold transition-all ${
                  lang === "en"
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                English
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* شريط حالة مزامنة تفضيلات المستخدم بين الأجهزة والسحابة */}
      <div className="rounded-2xl border border-border/80 bg-surface/80 p-4 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`p-2.5 rounded-2xl ${
                userId
                  ? syncStatus === "synced"
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : syncStatus === "syncing"
                      ? "bg-primary/10 text-primary animate-pulse"
                      : "bg-amber-500/10 text-amber-600"
                  : "bg-surface-2 text-muted-foreground"
              }`}
            >
              {userId ? (
                syncStatus === "syncing" ? (
                  <RefreshCw className="h-5 w-5 animate-spin" />
                ) : (
                  <Cloud className="h-5 w-5" />
                )
              ) : (
                <Laptop className="h-5 w-5" />
              )}
            </div>

            <div>
              <div className="text-sm font-bold text-foreground flex items-center gap-2">
                <span>
                  {userId
                    ? isAr
                      ? "المزامنة السحابية لتفضيلات المستخدم"
                      : "User Cloud Preferences Sync"
                    : isAr
                      ? "تفضيلات محلية على هذا الجهاز (الزائر)"
                      : "Local Device Preferences (Guest Mode)"}
                </span>

                {userId && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                      syncStatus === "synced"
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                        : syncStatus === "syncing"
                          ? "bg-primary/10 text-primary border border-primary/20"
                          : "bg-amber-500/10 text-amber-600 border border-amber-500/20"
                    }`}
                  >
                    {syncStatus === "synced" && (isAr ? "متزامن لحظياً" : "Synced")}
                    {syncStatus === "syncing" && (isAr ? "جاري المزامنة..." : "Syncing...")}
                    {syncStatus === "error" && (isAr ? "حفظ محلي مؤقت" : "Local Cached")}
                  </span>
                )}
              </div>

              <div className="text-xs text-muted-foreground mt-0.5">
                {userId
                  ? isAr
                    ? `إعدادات الثيم، والألوان المخصصة، وأرشيف لوحات الألوان محفوظة بحسابك وتتزامن تلقائياً بين كل أجهزتك${
                        lastSyncedAt ? ` (آخر مزامنة: ${lastSyncedAt.toLocaleTimeString()})` : ""
                      }.`
                    : `Active theme, custom palettes & color archive are synced across all your devices.${
                        lastSyncedAt ? ` (Last sync: ${lastSyncedAt.toLocaleTimeString()})` : ""
                      }`
                  : isAr
                    ? "اختياراتك محفوظة محلياً في هذا المتصفح. عند تسجيل الدخول ستتم مزامنتها تلقائياً مع حسابك لتظهر على جميع أجهزتك."
                    : "Preferences stored locally on this device. Sign in to automatically sync across all your devices."}
              </div>
            </div>
          </div>

          {userId && (
            <button
              type="button"
              onClick={forceSyncCloud}
              disabled={syncStatus === "syncing"}
              className="inline-flex items-center gap-1.5 h-8 rounded-full border border-border bg-surface px-3 text-xs font-bold text-foreground hover:bg-surface-2 transition-all shadow-2xs shrink-0 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncStatus === "syncing" ? "animate-spin" : ""}`}
              />
              <span>{isAr ? "مزامنة الآن" : "Sync Now"}</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. خط النظام ونمط النصوص الطباعي (10 خطوط محملة محلياً بالكامل بدون سحابة جوجل) */}
      <Card className="rounded-3xl border-border/80 shadow-xs">
        <CardHeader className="border-b border-border/50 pb-4">
          <CardTitle className="text-base font-bold flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-primary/10 text-primary">
                <Type className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span>{isAr ? "خط النظام ونمط النصوص" : "System Typography & Fonts"}</span>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                    {isAr ? "محلي 100% دون إنترنت" : "100% Local / Offline"}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground font-normal mt-0.5">
                  {isAr
                    ? "اختر الخط المناسب لواجهة النظام من بين 10 خطوط عربية فائقة الجمال محملة محلياً بالكامل، والخط الافتراضي المعتمد هو آي بي إم بلكس."
                    : "Select your preferred typeface from 10 beautiful offline fonts. Default is IBM Plex Sans Arabic."}
                </div>
              </div>
            </div>
            {fontTheme !== DEFAULT_FONT_THEME && canEdit && (
              <button
                type="button"
                onClick={() => setFontTheme(DEFAULT_FONT_THEME)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-surface text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-surface-2 transition-all shadow-2xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{isAr ? "استعادة الخط الافتراضي" : "Reset to Default"}</span>
              </button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-5 space-y-4">
          {/* شريط المعاينة الحية للخط النشط */}
          <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5 text-primary" />
                {isAr ? "معاينة حية للخط المختار حالياً:" : "Live Active Font Preview:"}
                <strong className="text-foreground">
                  {isAr ? CURATED_FONTS[fontTheme]?.name_ar : CURATED_FONTS[fontTheme]?.name_en}
                </strong>
              </span>
              <span className="px-2 py-0.5 rounded-md bg-surface border border-border text-[11px] font-medium text-foreground">
                {CURATED_FONTS[fontTheme]?.category_ar}
              </span>
            </div>
            <div
              className="text-base sm:text-lg font-bold text-foreground transition-all duration-200"
              style={{ fontFamily: CURATED_FONTS[fontTheme]?.fontFamily }}
            >
              {isAr
                ? "نظام فورتيكس ERP المتكامل • إدارة المبيعات، المخزون، ونقاط البيع السريعة بدقة متناهية (123,456 ر.س)"
                : "Vortex ERP Platform • Sales, Inventory & High-Speed POS Operations (SAR 123,456)"}
            </div>
          </div>

          {/* شبكة الخطوط العشرة */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {(Object.keys(CURATED_FONTS) as FontThemeId[]).map((fid) => {
              const fontDef = CURATED_FONTS[fid];
              const isSelected = fontTheme === fid;
              const isDefault = fid === DEFAULT_FONT_THEME;

              return (
                <button
                  key={fid}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setFontTheme(fid)}
                  className={`relative text-start p-4 rounded-2xl border transition-all duration-200 flex flex-col justify-between group ${
                    isSelected
                      ? "border-primary bg-primary/10 shadow-sm ring-2 ring-primary/20"
                      : "border-border/80 bg-surface/60 hover:bg-surface hover:border-primary/40 hover:shadow-2xs"
                  } disabled:opacity-60 disabled:cursor-not-allowed`}
                >
                  {/* رأس بطاقة الخط */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className="text-sm font-bold text-foreground"
                          style={{ fontFamily: fontDef.fontFamily }}
                        >
                          {isAr ? fontDef.name_ar : fontDef.name_en}
                        </span>
                        {isDefault && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                            {isAr ? "الافتراضي المعتمد" : "System Default"}
                          </span>
                        )}
                      </div>
                      <div
                        className={`h-5 w-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? "bg-primary text-primary-foreground"
                            : "border border-border/70 group-hover:border-primary/50"
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                      </div>
                    </div>

                    <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                      {fontDef.description_ar}
                    </p>
                  </div>

                  {/* عينة النص بالخط الفعلي */}
                  <div className="mt-3 pt-3 border-t border-border/50 flex items-center justify-between gap-2">
                    <span
                      className="text-sm font-semibold text-foreground/90 truncate"
                      style={{ fontFamily: fontDef.fontFamily }}
                    >
                      {isAr ? "أبجد هوز حطي كلمن • 123456" : "The quick brown fox • 123456"}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-surface-2 border border-border/60 text-muted-foreground shrink-0 font-medium">
                      {fontDef.category_ar}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 3. منظومة الثيمات التنفيذية الستة (الافتراضي + 5 ألوان مدروسة بعناية) */}
      <Card className="rounded-3xl border-border/80 shadow-xs">
        <CardHeader className="border-b border-border/50 pb-4">
          <CardTitle className="text-base font-bold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-primary/10 text-primary">
                <Palette className="h-5 w-5" />
              </div>
              <div>
                <div>{isAr ? "ثيمات ألوان النظام التنفيذية" : "Executive System Themes"}</div>
                <div className="text-xs text-muted-foreground font-normal mt-0.5">
                  {isAr
                    ? "6 باقات لونية موحدة مدروسة نفسياً وتجارياً مع حماية كاملة لألوان الحالات التنبيهية"
                    : "6 psychologically tuned palettes that tint unified accents while safeguarding status alerts"}
                </div>
              </div>
            </div>
            <span className="hidden sm:inline-flex text-xs px-3 py-1 rounded-full border border-border/80 bg-surface text-muted-foreground">
              {isAr ? "متوافق مع معايير WCAG للتباين" : "WCAG Contrast Certified"}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {(Object.keys(CURATED_THEMES) as Array<keyof typeof CURATED_THEMES>).map((key) => {
              const def = CURATED_THEMES[key];
              const isActive = accentTheme === key;
              const swatchColor = theme === "dark" ? def.dark.primary : def.light.primary;

              return (
                <div
                  key={key}
                  onClick={() => setAccentTheme(key)}
                  className={`group relative rounded-2xl border p-4 cursor-pointer transition-all duration-200 ${
                    isActive
                      ? "border-primary bg-primary/[0.04] shadow-md ring-2 ring-primary/40"
                      : "border-border/70 bg-surface/60 hover:border-border hover:bg-surface/90 hover:shadow-xs"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-3">
                      {/* Swatch Circle */}
                      <div
                        className="h-9 w-9 rounded-full shadow-sm flex items-center justify-center shrink-0 transition-transform group-hover:scale-105"
                        style={{ backgroundColor: swatchColor }}
                      >
                        {isActive ? <Check className="h-4 w-4 text-white stroke-[3]" /> : null}
                      </div>

                      <div>
                        <div className="text-sm font-bold text-foreground flex items-center gap-1.5">
                          <span>{isAr ? def.name_ar : def.name_en}</span>
                          {key === "sapphire" && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold">
                              {isAr ? "الافتراضي" : "Default"}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-muted-foreground">{def.hex}</div>
                      </div>
                    </div>

                    {isActive && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-primary px-2 py-0.5 rounded-full bg-primary/10">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>{isAr ? "نشط" : "Active"}</span>
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                    {isAr ? def.description_ar : def.description_en}
                  </p>

                  {/* Micro Visual Bar */}
                  <div className="mt-3.5 pt-3 border-t border-border/40 flex items-center justify-between text-[11px]">
                    <span className="text-muted-foreground text-[10px]">
                      {isAr ? "تناغم العناصر والأزرار" : "Harmonized elements"}
                    </span>
                    <div className="flex items-center gap-1">
                      <span
                        className="h-2 w-5 rounded-full opacity-90"
                        style={{ backgroundColor: swatchColor }}
                      />
                      <span
                        className="h-2 w-2 rounded-full opacity-60"
                        style={{ backgroundColor: swatchColor }}
                      />
                      <span
                        className="h-2 w-2 rounded-full opacity-30"
                        style={{ backgroundColor: swatchColor }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 3. استوديو اللون المخصص (Bespoke Color Studio) والمعاينة الحية */}
      <Card className="rounded-3xl border-border/80 shadow-xs">
        <CardHeader className="border-b border-border/50 pb-4">
          <CardTitle className="text-base font-bold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-primary/10 text-primary">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <div>
                  {isAr
                    ? "استوديو اللون المخصص والمعاينة الفورية"
                    : "Custom Color Studio & Live Preview"}
                </div>
                <div className="text-xs text-muted-foreground font-normal mt-0.5">
                  {isAr
                    ? "اختر أي كود لوني يعجبك مع توليد تلقائي للظلال، الحلقات، والتباين"
                    : "Pick any custom hex color with automatic shade derivation and contrast safety"}
                </div>
              </div>
            </div>
            {accentTheme === "custom" && (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-primary px-3 py-1 rounded-full bg-primary/10 border border-primary/20">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{isAr ? "اللون المخصص نشط الآن" : "Custom Color Active"}</span>
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* جهة التحكم باللون المخصص */}
            <div className="lg:col-span-6 space-y-4">
              <div className="rounded-2xl border border-border/80 bg-surface/70 p-4 space-y-4">
                <div className="text-xs font-semibold text-foreground">
                  {isAr ? "اختر الدرجة اللونية المطلوبة:" : "Choose your desired color hue:"}
                </div>

                <div className="flex items-center gap-3">
                  {/* منتقي الألوان الأصلي المدمج */}
                  <label
                    className="relative flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-2xl border-2 border-border/80 shadow-sm transition-transform hover:scale-105 overflow-hidden"
                    style={{ backgroundColor: hexInput }}
                    title={isAr ? "اضغط لفتح عجلة الألوان" : "Click to open color wheel"}
                  >
                    <input
                      type="color"
                      value={hexInput.length === 7 ? hexInput : customColor}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase();
                        setHexInput(val);
                        setCustomColor(val);
                      }}
                      className="absolute inset-0 opacity-0 cursor-pointer h-full w-full"
                    />
                  </label>

                  {/* حقل إدخال HEX */}
                  <div className="flex-1 space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      {isAr ? "كود اللون (Hex Code):" : "Hex Color Code:"}
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={hexInput}
                        onChange={(e) => handleHexChange(e.target.value)}
                        placeholder="#2563EB"
                        maxLength={7}
                        className="w-full h-10 rounded-xl border border-border bg-surface px-3 font-mono text-sm font-semibold focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none uppercase"
                      />
                    </div>
                  </div>
                </div>

                {/* تسمية اختيارية لحفظه في الأرشيف */}
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    {isAr
                      ? "تسمية مخصصة للون (اختياري للأرشيف):"
                      : "Optional color nickname (for archive):"}
                  </label>
                  <input
                    type="text"
                    value={colorNameInput}
                    onChange={(e) => setColorNameInput(e.target.value)}
                    placeholder={
                      isAr
                        ? "مثال: أزرق مكتبي، تركواز الشركة..."
                        : "e.g., Corporate Teal, Warm Sky..."
                    }
                    className="w-full h-10 rounded-xl border border-border bg-surface px-3 text-xs focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                  />
                </div>

                {/* أزرار الإجراء */}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (/^#[0-9A-Fa-f]{6}$/.test(hexInput)) {
                        setCustomColor(hexInput);
                        setAccentTheme("custom");
                      }
                    }}
                    className="flex-1 h-10 rounded-xl bg-primary text-primary-foreground font-bold text-xs shadow-xs hover:bg-primary/90 transition-all flex items-center justify-center gap-2"
                  >
                    <Check className="h-4 w-4" />
                    <span>{isAr ? "تطبيق كلون نشط للنظام" : "Apply as Active Theme"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveToArchive}
                    className="h-10 px-4 rounded-xl border border-border bg-surface text-foreground font-semibold text-xs hover:border-primary/40 hover:bg-surface-2 transition-all flex items-center gap-1.5"
                    title={
                      isAr ? "حفظ اللون في الأرشيف للرجوع إليه لاحقاً" : "Save to archive for later"
                    }
                  >
                    <Plus className="h-4 w-4 text-primary" />
                    <span>{isAr ? "حفظ في الأرشيف" : "Save to Archive"}</span>
                  </button>
                </div>

                {copyFeedback && (
                  <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{copyFeedback}</span>
                  </div>
                )}
              </div>
            </div>

            {/* جهة المعاينة الحية الفورية للعناصر الموحدة */}
            <div className="lg:col-span-6 space-y-3">
              <div className="rounded-2xl border border-border/80 bg-surface/50 p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-border/40 pb-2">
                  <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <Eye className="h-3.5 w-3.5 text-primary" />
                    <span>
                      {isAr ? "معاينة حية للمكونات الموحدة" : "Live Unified Component Preview"}
                    </span>
                  </span>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    {accentTheme === "custom" ? customColor : CURATED_THEMES[accentTheme]?.hex}
                  </span>
                </div>

                <p className="text-[11px] text-muted-foreground">
                  {isAr
                    ? "هكذا تظهر الأزرار، وحقول الإدخال، وحلقات التركيز، والشرائح النشطة مع الثيم المختار:"
                    : "How buttons, fields, focus rings, and active tags render with your active theme:"}
                </p>

                {/* صندوق المعاينة */}
                <div className="rounded-xl border border-border/60 bg-surface-2/40 p-3.5 space-y-3">
                  {/* أزرار التجربة */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="h-8 px-3 rounded-full bg-primary text-primary-foreground text-xs font-bold shadow-xs hover:bg-primary/90"
                    >
                      {isAr ? "زر رئيسي تنفيذي" : "Primary Action"}
                    </button>

                    <span className="h-6 px-2.5 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center">
                      {isAr ? "شارة معتمدة" : "Active Badge"}
                    </span>

                    <span className="text-xs text-primary font-semibold underline underline-offset-4 cursor-pointer">
                      {isAr ? "رابط تفاعلي" : "Interactive Link"}
                    </span>
                  </div>

                  {/* حقل إدخال التجربة */}
                  <div className="space-y-1">
                    <label className="text-[10px] font-medium text-muted-foreground">
                      {isAr
                        ? "حقل إدخال مع حلقة توهج الثيم (Focus Ring):"
                        : "Input Field with Active Accent Border:"}
                    </label>
                    <input
                      type="text"
                      defaultValue={isAr ? "نص تجريبي داخل حقل النظام..." : "Sample input text..."}
                      className="w-full h-8 rounded-full border border-primary/50 bg-surface px-3 text-xs focus:ring-4 focus:ring-primary/20 focus:outline-none"
                    />
                  </div>

                  {/* تنويه الأمان اللوني */}
                  <div className="rounded-lg bg-surface/80 p-2 border border-border/40 text-[10px] text-muted-foreground flex items-center gap-2">
                    <div className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                    <span>
                      {isAr
                        ? "ألوان الحالات (الأخضر للنجاح، الأحمر للديون والخطر، البرتقالي للتحذيرات) تبقى كما هي لسلامة العمليات المالية."
                        : "System status alerts (green, red, amber) remain intact for financial safety."}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4. أرشيف الألوان التفاعلي (Interactive Color Archive) */}
          <div className="pt-4 border-t border-border/50">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-primary" />
                <span className="text-sm font-bold text-foreground">
                  {isAr ? "أرشيف وسجل الألوان المحفوظة" : "Saved Color Archive & Repository"}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-surface-2 text-muted-foreground font-mono">
                  {colorArchive.length}
                </span>
              </div>

              <button
                type="button"
                onClick={resetArchive}
                className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors"
                title={isAr ? "إعادة الأرشيف للتشكيلة الافتراضية" : "Reset archive to defaults"}
              >
                <RotateCcw className="h-3 w-3" />
                <span>{isAr ? "استعادة الافتراضي" : "Reset Defaults"}</span>
              </button>
            </div>

            <p className="text-xs text-muted-foreground mb-4">
              {isAr
                ? "انقر على أي لون من الأرشيف لتطبيقه فورياً كنظامك اللوني، أو احذف الدرجات التي لم تعد بحاجة إليها."
                : "Click any color swatch to apply it immediately, or delete swatches you no longer need."}
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
              {colorArchive.map((item) => {
                const isSelected =
                  accentTheme === "custom" && customColor.toUpperCase() === item.hex.toUpperCase();

                return (
                  <div
                    key={item.id}
                    className={`group relative rounded-xl border p-2.5 transition-all duration-150 flex items-center justify-between gap-2 cursor-pointer ${
                      isSelected
                        ? "border-primary bg-primary/10 shadow-xs ring-1 ring-primary/40"
                        : "border-border/70 bg-surface/70 hover:border-border hover:bg-surface-2"
                    }`}
                    onClick={() => {
                      setCustomColor(item.hex);
                      setAccentTheme("custom");
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-6 w-6 rounded-full shadow-2xs shrink-0 flex items-center justify-center transition-transform group-hover:scale-110"
                        style={{ backgroundColor: item.hex }}
                      >
                        {isSelected && <Check className="h-3 w-3 text-white stroke-[3]" />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate text-foreground">
                          {isAr ? item.name_ar : item.name_en}
                        </div>
                        <div className="text-[10px] font-mono text-muted-foreground">
                          {item.hex}
                        </div>
                      </div>
                    </div>

                    {!item.isPreset && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFromArchive(item.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all shrink-0"
                        title={isAr ? "حذف من الأرشيف" : "Remove from archive"}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2.5 نظام التنبيهات والإشعارات التفاعلية والموضع الذكي */}
      <Card className="rounded-3xl border-border/80 shadow-xs overflow-hidden">
        <CardHeader className="border-b border-border/50 pb-4 bg-surface/40">
          <CardTitle className="text-base font-bold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-primary/10 text-primary">
                <Bell className="h-5 w-5" />
              </div>
              <div>
                <div>
                  {isAr
                    ? "نظام التنبيهات والإشعارات التفاعلية"
                    : "Interactive Notification & Alert System"}
                </div>
                <div className="text-xs text-muted-foreground font-normal mt-0.5">
                  {isAr
                    ? "التحكم في النغمات الصوتية، موضع الظهور (علوي لمنع حجب الشاشات)، وتجربة كافة حالات الإشعارات"
                    : "Control chime sounds, screen placement, and preview all toast variants"}
                </div>
              </div>
            </div>
            <span className="text-xs px-3 py-1 rounded-full border border-primary/30 bg-primary/10 text-primary font-bold">
              {isAr ? "نظام موحد" : "Unified Engine"}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-5 space-y-5">
          {/* إعدادات الصوت وموضع الظهور */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* خيار النغمات الصوتية */}
            <div className="rounded-2xl border border-border/70 bg-surface/60 p-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`p-2.5 rounded-xl border transition-colors ${
                    soundEnabled
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-500"
                      : "bg-muted/40 border-border text-muted-foreground"
                  }`}
                >
                  {soundEnabled ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                </div>
                <div>
                  <div className="text-xs font-bold text-foreground">
                    {isAr ? "نغمات الإشعارات التفاعلية" : "Interactive Audio Chimes"}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    {isAr
                      ? "أصوات نقية فورية (Web Audio) بدون أي تأخير"
                      : "Zero-latency pure synth tones for alerts"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !soundEnabled;
                  setSoundEnabledState(next);
                  setToastSoundEnabled(next);
                  if (next) {
                    toast.success(isAr ? "تم تفعيل نغمات الإشعارات" : "Toast sounds enabled");
                  }
                }}
                className={`h-9 px-4 rounded-xl text-xs font-bold transition-all border ${
                  soundEnabled
                    ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25"
                    : "bg-surface border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {soundEnabled ? (isAr ? "مفعلة ✓" : "Enabled") : isAr ? "مكتومة" : "Muted"}
              </button>
            </div>

            {/* خيار موضع ظهور الإشعار */}
            <div className="rounded-2xl border border-border/70 bg-surface/60 p-4 flex flex-col justify-between gap-2.5">
              <div className="text-xs font-bold text-foreground flex items-center justify-between">
                <span>{isAr ? "موضع ظهور الإشعارات" : "Toast Screen Position"}</span>
                <span className="text-[10px] text-primary font-medium">
                  {isAr ? "على الجوال تتوسط الشاشة دائماً" : "Always centered on mobile"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: "top-right" as ToastPositionType, ar: "أعلى اليمين", en: "Top Right" },
                  { id: "top-center" as ToastPositionType, ar: "أعلى الوسط", en: "Top Center" },
                  { id: "top-left" as ToastPositionType, ar: "أعلى اليسار", en: "Top Left" },
                  {
                    id: "bottom-right" as ToastPositionType,
                    ar: "أسفل اليمين",
                    en: "Bottom Right",
                  },
                  {
                    id: "bottom-center" as ToastPositionType,
                    ar: "أسفل الوسط",
                    en: "Bottom Center",
                  },
                  { id: "bottom-left" as ToastPositionType, ar: "أسفل اليسار", en: "Bottom Left" },
                ].map((pos) => {
                  const active = toastPosition === pos.id;
                  return (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => {
                        setToastPositionState(pos.id);
                        setStoredToastPosition(pos.id);
                        toast.info(
                          isAr ? `تم ضبط الموضع: ${pos.ar}` : `Position set to: ${pos.en}`,
                        );
                      }}
                      className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-all truncate text-center ${
                        active
                          ? "bg-primary text-primary-foreground border-primary shadow-xs"
                          : "bg-surface border-border/70 text-muted-foreground hover:text-foreground hover:border-primary/40"
                      }`}
                    >
                      {isAr ? pos.ar : pos.en}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* معمل تجربة الإشعارات بألوانها الفاخرة وأصواتها وأيقوناتها */}
          <div className="rounded-2xl border border-border/80 bg-surface/40 p-4 space-y-3">
            <div className="text-xs font-bold text-foreground flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-primary" />
                {isAr ? "تجربة فورية لحالات الإشعارات الأربعة" : "Live Toast Preview"}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {isAr ? "انقر لاختبار المظهر والنغمة والأنميشن" : "Click to test visuals and sound"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
              {/* 1. تجربة نجاح */}
              <button
                type="button"
                onClick={() => {
                  toast.success(isAr ? "تم حفظ الفاتورة بنجاح" : "Invoice saved successfully", {
                    description: isAr
                      ? "تم ترحيل السند المحاسبي وتحديث أرصدة المخزون فورياً."
                      : "Entry recorded in general ledger and stock updated immediately.",
                  });
                }}
                className="flex items-center justify-center gap-2 py-3 px-3.5 rounded-xl text-xs font-bold transition-all border bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 hover:scale-[1.02] active:scale-[0.98]"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                <span>{isAr ? "نجاح العملية (أخضر)" : "Success Toast"}</span>
              </button>

              {/* 2. تجربة ملاحظة قاعدة تشغيلية تمنع العملية (برتقالي) */}
              <button
                type="button"
                onClick={() => {
                  // هنا يتم استدعاء خطأ يحتوي على قاعدة عمل فيتحول تلقائياً إلى برتقالي
                  toast.error(
                    isAr
                      ? "يرجى اختيار عميل لطريقة الدفع الآجل"
                      : "Please select a customer for credit payment",
                    {
                      description: isAr
                        ? "البيع بالآجل يتطلب ربط الفاتورة بحساب عميل مسجل بالسوق."
                        : "Credit sales require associating an active customer profile.",
                    },
                  );
                }}
                className="flex items-center justify-center gap-2 py-3 px-3.5 rounded-xl text-xs font-bold transition-all border bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 hover:scale-[1.02] active:scale-[0.98]"
              >
                <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                <span>{isAr ? "قاعدة عمل تمنع البيع (برتقالي)" : "Rule Notice"}</span>
              </button>

              {/* 3. تجربة خطأ تقني غير متوقع (أحمر) */}
              <button
                type="button"
                onClick={() => {
                  toast.error(
                    isAr
                      ? "تعذر الاتصال بقاعدة البيانات (Server Crash)"
                      : "Database connection failed",
                    {
                      description: isAr
                        ? "استجابة الخادم غير متوقعة (500 Internal Error) تم إبلاغ الدعم الفني."
                        : "Unexpected 500 error encountered. Technical log submitted.",
                    },
                  );
                }}
                className="flex items-center justify-center gap-2 py-3 px-3.5 rounded-xl text-xs font-bold transition-all border bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 hover:scale-[1.02] active:scale-[0.98]"
              >
                <AlertOctagon className="h-4 w-4 text-rose-500 shrink-0" />
                <span>{isAr ? "خطأ تقني غير متوقع (أحمر)" : "Technical Error"}</span>
              </button>

              {/* 4. تجربة معلومات وتعليمات */}
              <button
                type="button"
                onClick={() => {
                  toast.info(isAr ? "إرشادات النظام الذكي" : "Smart System Instructions", {
                    description: isAr
                      ? "يمكنك الضغط على F2 للبحث السريع أو Ctrl+S لحفظ السندات."
                      : "Press F2 for quick item lookup or Ctrl+S to save vouchers.",
                  });
                }}
                className="flex items-center justify-center gap-2 py-3 px-3.5 rounded-xl text-xs font-bold transition-all border bg-sky-500/10 border-sky-500/30 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 hover:scale-[1.02] active:scale-[0.98]"
              >
                <Info className="h-4 w-4 text-sky-500 shrink-0" />
                <span>{isAr ? "إرشادات وتعليمات (أزرق)" : "Info Toast"}</span>
              </button>
            </div>

            {/* تجربة المكدس: عدة إشعارات متتالية لمعاينة التكديس والتوسع */}
            <button
              type="button"
              onClick={() => {
                const samples = isAr
                  ? [
                      ["success", "تم حفظ فاتورة المبيعات #1042"],
                      ["info", "تمت مزامنة المخزون مع الفروع"],
                      ["warning", "الكمية المتبقية من الصنف أقل من الحد الأدنى"],
                      ["success", "تم ترحيل سند القبض #318"],
                      ["info", "يوجد تحديث جديد لأسعار الموردين"],
                    ]
                  : [
                      ["success", "Sales invoice #1042 saved"],
                      ["info", "Inventory synced across branches"],
                      ["warning", "Remaining item quantity is below the minimum"],
                      ["success", "Receipt voucher #318 posted"],
                      ["info", "New supplier prices are available"],
                    ];
                samples.forEach(([kind, msg], i) => {
                  window.setTimeout(() => {
                    if (kind === "success") toast.success(msg);
                    else if (kind === "warning") toast.warning(msg);
                    else toast.info(msg);
                  }, i * 350);
                });
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3.5 rounded-xl text-xs font-bold transition-all border border-border/70 bg-surface text-muted-foreground hover:text-foreground hover:border-primary/40"
            >
              <Sparkles className="h-4 w-4 text-primary shrink-0" />
              <span>
                {isAr
                  ? "تجربة التكديس (5 إشعارات متتالية — مرّر أو المس المكدس لتوسيعه)"
                  : "Test stacking (5 toasts — hover or tap the stack to expand)"}
              </span>
            </button>
          </div>
        </CardContent>
      </Card>

      {/* 3. معمل الفحص البصري الشامل للثيمات الستة وتدقيق الألوان الوظيفية */}
      <Card className="rounded-3xl border-border/80 shadow-xs">
        <CardHeader className="border-b border-border/50 pb-4">
          <CardTitle className="text-base font-bold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-primary/10 text-primary">
                <Eye className="h-5 w-5" />
              </div>
              <div>
                <div>
                  {isAr
                    ? "معمل الفحص البصري وتدقيق الحالات الوظيفية"
                    : "Visual Theme Lab & Status Audit"}
                </div>
                <div className="text-xs text-muted-foreground font-normal mt-0.5">
                  {isAr
                    ? "محاكاة فورية للثيمات الستة في الوضعين الفاتح والداكن وتأكيد حماية ألوان الحالات (نجاح، تحذير، خطر)"
                    : "Real-time preview of all 6 themes in light & dark modes with verified status color decoupling"}
                </div>
              </div>
            </div>
            <span className="text-xs px-3 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold">
              {isAr ? "مستقل دلالياً 100%" : "Zero Status Conflict"}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-2">
          <ThemeVisualTestSuite />
        </CardContent>
      </Card>
    </div>
  );
}
