/**
 * أسماء أنواع تكاليف الشراء وترتيبها في الواجهة.
 *
 * الأسماء المخزنة في `landed_cost_types` طويلة وبعضها مضلل («شحن ونقل بري/بحري»)،
 * فنعرض اسماً قصيراً موحداً حسب الكود، ونرتب الأنواع بحسب الأكثر استخداماً:
 * الشحن والنقل ← التنزيل والتحميل ← الجمارك ← الباقي. أي نوع مضاف بكود غير
 * معروف يحتفظ باسمه ويأتي في آخر القائمة.
 */
export interface LandedCostTypeOption {
  id: string;
  code: string;
  name: string;
  name_ar: string;
  default_split_method?: string;
}

const LABELS: Record<string, { ar: string; en: string }> = {
  FREIGHT: { ar: "الشحن والنقل", en: "Freight & Transport" },
  HANDLING: { ar: "التنزيل والتحميل", en: "Loading & Unloading" },
  CUSTOMS: { ar: "الجمارك", en: "Customs" },
  CLEARANCE: { ar: "التخليص الجمركي", en: "Customs Clearance" },
  INSURANCE: { ar: "التأمين", en: "Insurance" },
  OTHER: { ar: "تكاليف أخرى", en: "Other Costs" },
};

const ORDER = ["FREIGHT", "HANDLING", "CUSTOMS", "CLEARANCE", "INSURANCE"];

function rank(code: string): number {
  const i = ORDER.indexOf(code);
  if (i >= 0) return i;
  // «تكاليف أخرى» دائماً في النهاية بعد أي نوع مخصص.
  return code === "OTHER" ? ORDER.length + 2 : ORDER.length + 1;
}

/** يوحّد أسماء الأنواع ويرتبها؛ النوع الأول هو الافتراضي (الشحن والنقل). */
export function normalizeLandedCostTypes<T extends LandedCostTypeOption>(types: readonly T[]): T[] {
  return types
    .map((t) => {
      const label = LABELS[t.code];
      return label ? { ...t, name: label.en, name_ar: label.ar } : t;
    })
    .sort((a, b) => rank(a.code) - rank(b.code) || a.name_ar.localeCompare(b.name_ar, "ar"));
}

/** اسم النوع المعروض، ويُرسل كبيان لبند التكلفة بعد إزالة حقل الوصف. */
export function landedCostTypeLabel(
  type: Pick<LandedCostTypeOption, "code" | "name" | "name_ar"> | undefined,
  isRtl: boolean,
): string {
  if (!type) return isRtl ? "تكلفة شراء" : "Purchase cost";
  const label = LABELS[type.code];
  if (label) return isRtl ? label.ar : label.en;
  return (isRtl ? type.name_ar : type.name) || type.name_ar || type.name;
}
