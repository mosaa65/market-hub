import { useEffect, useState } from "react";
import { syncNumberFormatFromCompanyRow } from "@/lib/number-format-settings";
import { supabase } from "@/integrations/supabase/client";

/** إعدادات أبعاد الفهرس، قابلة للاختيار لكل نشاط. */
export interface CatalogModulesConfig {
  enableUnits: boolean; // الوحدات والعبوات
  enableGrainGrades: boolean; // درجات وأصناف الحبوب
  enablePackagingBags: boolean; // مستلزمات التعبئة والتغليف

  enableMakesAndModels: boolean;
  enableOrigins: boolean;
  enableQualityGrades: boolean;
  enableBrands: boolean;

  /**
   * تفعيل الباركود و QR فعلياً في الكاشير والفاتورة المطبوعة.
   * كان هذا المفتاح يُحفظ في `company_settings.barcode_enabled` دون أن يقرأه
   * أي مسار تشغيلي، فيبدو التفعيل بلا أثر. الآن هو مصدر الحقيقة للحالة،
   * ويكتب أيضاً في `company_settings` للتوافق مع الأجهزة الأخرى.
   */
  enableBarcode: boolean;
}

const STORAGE_KEY = "vortex_catalog_modules_v1";
const EVENT_NAME = "vortex_catalog_modules_changed";

/* ------------------------------------------------------------------ */
/* قناة Realtime مشتركة (singleton) — تمنع «callbacks after subscribe» */
/* ------------------------------------------------------------------ */

const LIVE_CHANNEL_NAME = "catalog-modules-live";
let liveChannel: ReturnType<typeof supabase.channel> | null = null;
let liveRefCount = 0;
const liveListeners = new Set<(row: any) => void>();

function ensureLiveChannel(): void {
  if (liveChannel) return;
  liveChannel = supabase
    .channel(LIVE_CHANNEL_NAME)
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "company_settings", filter: "id=eq.1" },
      (payload) => {
        liveListeners.forEach((listener) => listener((payload as any).new));
      },
    );
  liveChannel.subscribe();
}

function releaseLiveChannel(): void {
  if (liveChannel && liveRefCount <= 0) {
    void supabase.removeChannel(liveChannel);
    liveChannel = null;
  }
}

/** تسجيل مستمع على قناة الإعدادات المشتركة — يعيد دالة الفصل. */
function subscribeCatalogModulesLive(listener: (row: any) => void): () => void {
  liveListeners.add(listener);
  liveRefCount++;
  ensureLiveChannel();
  return () => {
    liveListeners.delete(listener);
    liveRefCount--;
    releaseLiveChannel();
  };
}

const DEFAULT_CATALOG_CONFIG: CatalogModulesConfig = {
  enableUnits: true,
  enableGrainGrades: true,
  enablePackagingBags: true,
  /* الباركود وQR مغلقان افتراضياً في الكاشير والفواتير — تفعيلها خيار يدوي. */
  enableBarcode: false,
  enableMakesAndModels: false,
  enableOrigins: false,
  enableQualityGrades: false,
  enableBrands: false,
};

/**
 * يقبل الإعدادات القديمة والجديدة، ويكمل المفاتيح غير الموجودة بالقيم الافتراضية.
 */
function coerceConfig(raw: unknown): CatalogModulesConfig | null {
  if (typeof raw !== "object" || raw === null) return null;
  const source = raw as Record<string, unknown>;
  const pick = (key: keyof CatalogModulesConfig): boolean | undefined =>
    typeof source[key] === "boolean" ? (source[key] as boolean) : undefined;

  const units = pick("enableUnits");
  const grades = pick("enableGrainGrades");
  const bags = pick("enablePackagingBags");
  // `barcodeEnabled` اسم تاريخي مبكر — يُقرأ للترحيل فقط.
  const barcode = pick("enableBarcode") ?? (source.barcodeEnabled === true ? true : undefined);
  if (units === undefined && grades === undefined && bags === undefined && barcode === undefined)
    return null;

  return {
    ...DEFAULT_CATALOG_CONFIG,
    enableUnits: units ?? DEFAULT_CATALOG_CONFIG.enableUnits,
    enableGrainGrades: grades ?? DEFAULT_CATALOG_CONFIG.enableGrainGrades,
    enablePackagingBags: bags ?? DEFAULT_CATALOG_CONFIG.enablePackagingBags,
    enableMakesAndModels:
      pick("enableMakesAndModels") ?? DEFAULT_CATALOG_CONFIG.enableMakesAndModels,
    enableOrigins: pick("enableOrigins") ?? DEFAULT_CATALOG_CONFIG.enableOrigins,
    enableQualityGrades: pick("enableQualityGrades") ?? DEFAULT_CATALOG_CONFIG.enableQualityGrades,
    enableBrands: pick("enableBrands") ?? DEFAULT_CATALOG_CONFIG.enableBrands,
    enableBarcode: barcode ?? DEFAULT_CATALOG_CONFIG.enableBarcode,
  };
}

function getCatalogModulesConfig(): CatalogModulesConfig {
  if (typeof window === "undefined") return { ...DEFAULT_CATALOG_CONFIG };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CATALOG_CONFIG };
    const coerced = coerceConfig(JSON.parse(raw));
    if (coerced) return coerced;

    return { ...DEFAULT_CATALOG_CONFIG };
  } catch {
    return { ...DEFAULT_CATALOG_CONFIG };
  }
}

function saveCatalogModulesConfig(config: CatalogModulesConfig): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: config }));

    void supabase
      .from("company_settings")
      .select("catalog_modules" as any)
      .eq("id", 1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) return;
        const currentCatalog = ((data as any)?.catalog_modules ?? {}) as Record<string, unknown>;
        return supabase
          .from("company_settings")
          .update({
            catalog_modules: { ...currentCatalog, ...config },
            // Keep the legacy barcode field synchronized without dropping
            // settings owned by other sections in the shared JSON document.
            barcode_enabled: config.enableBarcode,
          } as any)
          .eq("id", 1);
      })
      .then(
        () => {},
        () => {},
      );
  } catch (err) {
    console.error("Failed to save catalog modules config:", err);
  }
}

export function useCatalogModules() {
  const [config, setConfigState] = useState<CatalogModulesConfig>(() => getCatalogModulesConfig());

  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent<CatalogModulesConfig>;
      if (customEvent.detail) {
        setConfigState(customEvent.detail);
      } else {
        setConfigState(getCatalogModulesConfig());
      }
    };
    window.addEventListener(EVENT_NAME, handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener(EVENT_NAME, handler);
      window.removeEventListener("storage", handler);
    };
  }, []);

  // الإعداد يُخزَّن في القاعدة أيضاً ليصل إلى الأجهزة الأخرى.
  useEffect(() => {
    let active = true;
    const applyRemote = (row: any) => {
      if (!active || !row) return;
      // نفس صف الإعدادات يحمل دقة العرض المركزية؛ تصل للأجهزة الأخرى لحظيًا.
      syncNumberFormatFromCompanyRow(row);
      const remote = coerceConfig({
        ...(row.catalog_modules as Record<string, unknown> | null),
        // علم المنشأة القديم يشارك في الترحيل حين لا يوجد المفتاح الأحدث.
        barcodeEnabled: row.barcode_enabled,
      });
      if (!remote) return;
      setConfigState(remote);
      if (typeof window !== "undefined") {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(remote));
      }
    };

    void supabase
      .from("company_settings")
      .select("catalog_modules, barcode_enabled" as any)
      .eq("id", 1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error || !active || !data) return;
        const row = data as any;
        applyRemote(row);
      });

    /*
     * قناة Realtime مشتركة على مستوى الوحدة (singleton) — كان الخطأ
     * «cannot add postgres_changes callbacks after subscribe()» يظهر لأن
     * أكثر من مكوّن (products + catalog + …) يُنشئ نفس القناة الاسمية،
     * والثانية تستلم قناة مشتركة بالفعل مشتركة فترفض إضافة مستمع جديد.
     * الحل: قناة واحدة تُنشأ عند أول استخدام، وكل مكوّن يضيف مستمعاً
     * على قائمة مشتركة، وتُزال القناة عند آخر فُصل.
     */
    const handleRow = (row: any) => applyRemote(row);
    const unsubscribe = subscribeCatalogModulesLive(handleRow);

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const updateConfig = (updates: Partial<CatalogModulesConfig>) => {
    const next: CatalogModulesConfig = { ...config, ...updates };
    setConfigState(next);
    saveCatalogModulesConfig(next);
  };

  const isTabEnabled = (
    tab:
      | "categories"
      | "units"
      | "grain_grades"
      | "packaging_bags"
      // أبعاد مغلقة: تقبلها الدالة لتبقى الشاشات الأخرى متوافقة، لكنها لا
      // تُدرج في شريط التبويبات أبداً.
      | "brands"
      | "origins"
      | "qualities"
      | "makes"
      | "models",
  ): boolean => {
    switch (tab) {
      case "categories":
        return true; // التصنيف بنية أساسية، لا يُخفى
      case "units":
        return config.enableUnits;
      case "grain_grades":
        return config.enableGrainGrades;
      case "packaging_bags":
        return config.enablePackagingBags;
      case "brands":
        return config.enableBrands;
      case "origins":
        return config.enableOrigins;
      case "qualities":
        return config.enableQualityGrades;
      case "makes":
      case "models":
        return config.enableMakesAndModels;
      default:
        return false;
    }
  };

  return { config, updateConfig, isTabEnabled };
}
