import {
  Box,
  CheckCircle2,
  Globe2,
  Layers,
  Medal,
  ScanBarcode,
  SlidersHorizontal,
  Sprout,
  Tags,
  type LucideIcon,
} from "lucide-react";
import {
  SettingsPanel,
  SettingsStat,
  SettingsSwitchRow,
} from "@/components/settings/settings-blocks";
import { useCatalogModules, type CatalogModulesConfig } from "@/lib/catalog-modules";
import { useAuth } from "@/lib/auth";
import { toSystemDigits } from "@/lib/format-preferences";
import { MillingModeSection } from "./milling-mode-section";
import { toast } from "@/components/ui/sonner";

interface CatalogSectionProps {
  canEdit: boolean;
  lang: string;
}

type ToggleKey = {
  [K in keyof CatalogModulesConfig]: CatalogModulesConfig[K] extends boolean ? K : never;
}[keyof CatalogModulesConfig];

interface ModuleToggle {
  key: ToggleKey;
  titleAr: string;
  titleEn: string;
  descAr: string;
  descEn: string;
  icon: LucideIcon;
}

const DIMENSIONS: ModuleToggle[] = [
  {
    key: "enableUnits",
    titleAr: "وحدات القياس والعبوات",
    titleEn: "Units & packaging sizes",
    descAr: "الوحدة التي يُقاس بها الصنف (كجم، طن، حبة، باكت...). إلغاؤها يبسط إدخال الأصناف.",
    descEn: "Unit of measurement. Disabling simplifies direct item counting.",
    icon: Box,
  },
  {
    key: "enableGrainGrades",
    titleAr: "درجات وأصناف الحبوب",
    titleEn: "Grain grades & varieties",
    descAr: "تصنيف القمح والذرة والشعير إلى أصناف تجارية مختلفة (درجة أولى، ثانية...).",
    descEn: "Commercial grading for wheat, corn, barley, etc.",
    icon: Sprout,
  },
  {
    key: "enableBrands",
    titleAr: "العلامات التجارية",
    titleEn: "Brands",
    descAr: "ربط الأصناف بشركات وعلامات تجارية لتسهيل الفلترة والتقارير.",
    descEn: "Link items to brands for grouping and reporting.",
    icon: Layers,
  },
  {
    key: "enableOrigins",
    titleAr: "بلدان المنشأ",
    titleEn: "Countries of origin",
    descAr: "تحديد بلد الصنع أو بلد الاستيراد للمنتجات.",
    descEn: "Origin country metadata on catalogue items.",
    icon: Globe2,
  },
  {
    key: "enableQualityGrades",
    titleAr: "درجات الجودة",
    titleEn: "Quality grades",
    descAr: "إضافة خيارات ومستويات جودة للصنف التجاري.",
    descEn: "Quality level options for goods.",
    icon: Medal,
  },
  {
    key: "enableMakesAndModels",
    titleAr: "الماركات والموديلات",
    titleEn: "Makes & models",
    descAr: "تنظيم المنتجات وموديلاتها وتوافقها (قطع غيار أو أجهزة).",
    descEn: "Compatible makes and models for parts stores.",
    icon: Tags,
  },
];

/**
 * الأصناف والفهرس — أبعاد الفهرس + الباركود (انتقل إليها من «الفواتير والعملة»
 * لأنه خاصية للأصناف: رمز الصنف ومسحه في نقطة البيع والشراء السريع).
 * كل مفتاح يُحفظ فورًا ويتزامن لحظيًا مع بقية الأجهزة.
 */
export function CatalogSection({ canEdit, lang }: CatalogSectionProps) {
  const isAr = lang === "ar";
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const { isPlatformSuperadmin } = useAuth();
  const { config, updateConfig } = useCatalogModules();

  const toggle = (key: ToggleKey, value: boolean, titleAr: string, titleEn: string) => {
    updateConfig({ [key]: value } as Partial<CatalogModulesConfig>);
    toast.success(
      isAr
        ? `${value ? "تم تفعيل" : "تم تعطيل"}: ${titleAr}`
        : `${value ? "Enabled" : "Disabled"}: ${titleEn}`,
    );
  };

  const enabledCount = DIMENSIONS.filter((d) => Boolean(config[d.key])).length;

  return (
    <div className="flex flex-col gap-3" dir={isAr ? "rtl" : "ltr"}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-tone-primary text-tone-primary-fg">
          <SlidersHorizontal className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold leading-6 text-foreground">
            {t("تخصيص النشاط", "Business type & modules")}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {t(
              "الأبعاد والحقول التي تناسب نشاطك، والباركود. كل تغيير يُحفظ فورًا.",
              "Dimensions that fit your business, plus barcodes. Changes save instantly.",
            )}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
        <SettingsStat
          tone="primary"
          icon={<Layers />}
          label={t("أبعاد مفعّلة", "Active dimensions")}
          value={`${toSystemDigits(enabledCount)} / ${toSystemDigits(DIMENSIONS.length)}`}
        />
        <SettingsStat
          tone={config.enableBarcode ? "success" : "neutral"}
          icon={<ScanBarcode />}
          label={t("الباركود", "Barcode")}
          value={config.enableBarcode ? t("مفعّل", "On") : t("معطّل", "Off")}
        />
        <div className="col-span-2 lg:col-span-1">
          <SettingsStat
            tone="info"
            icon={<CheckCircle2 />}
            label={t("طريقة الحفظ", "Saving")}
            value={t("تلقائي وفوري", "Automatic")}
          />
        </div>
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
        <SettingsPanel
          icon={<SlidersHorizontal />}
          title={t("أبعاد الفهرس", "Catalogue dimensions")}
          description={t(
            "تظهر الحقول المفعّلة فقط في شاشات إضافة الأصناف وتعديلها والتقارير.",
            "Only enabled fields appear in item forms and reports.",
          )}
        >
          <div className="grid gap-0.5 sm:grid-cols-2">
            {DIMENSIONS.map((dim) => {
              const Icon = dim.icon;
              return (
                <SettingsSwitchRow
                  key={dim.key}
                  id={`catalog-${dim.key}`}
                  icon={<Icon />}
                  tone="primary"
                  label={isAr ? dim.titleAr : dim.titleEn}
                  hint={isAr ? dim.descAr : dim.descEn}
                  checked={Boolean(config[dim.key])}
                  disabled={!canEdit}
                  onChange={(v) => toggle(dim.key, v, dim.titleAr, dim.titleEn)}
                />
              );
            })}
          </div>
        </SettingsPanel>

        <SettingsPanel
          icon={<ScanBarcode />}
          tone="info"
          title={t("الباركود والمسح", "Barcode & scanning")}
          description={t(
            "رمز الصنف ومسحه بالقارئ أو الكاميرا.",
            "Item barcodes and scanning by reader or camera.",
          )}
        >
          <SettingsSwitchRow
            id="catalog-enableBarcode"
            icon={<ScanBarcode />}
            tone="info"
            label={t("تفعيل الباركود", "Enable barcodes")}
            hint={t(
              "مسح الأصناف في نقطة البيع والشراء السريع، وطباعة رمز الباركود و QR في الفاتورة.",
              "Scan items in POS and quick purchase, and print barcode & QR on invoices.",
            )}
            checked={config.enableBarcode}
            disabled={!canEdit}
            onChange={(v) => toggle("enableBarcode", v, "الباركود", "Barcodes")}
          />
        </SettingsPanel>
      </div>

      {isPlatformSuperadmin && <MillingModeSection lang={lang} />}
    </div>
  );
}
