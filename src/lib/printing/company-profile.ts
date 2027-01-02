import { supabase } from "@/integrations/supabase/client";
import { syncNumberFormatFromCompanyRow } from "@/lib/number-format-settings";
import { reportIdentityFromRow, type ReportIdentity } from "@/lib/print/report-identity";

export interface CompanyProfile {
  name: string;
  arabicName?: string;
  englishName?: string;
  legalName?: string;
  phone?: string;
  contacts: string[];
  address?: string;
  email?: string;
  taxNumber?: string;
  logoUrl?: string;
  /** رمز عرض العملة الأساسية (ر.ي، $) — من `currency_symbol`. */
  currency?: string;
  /** رمز ISO للعملة الأساسية (YER، USD) — من `currency`. */
  currencyCode?: string;
  /** هوية التقارير المطبوعة — من `catalog_modules.reportIdentity`. */
  reportIdentity?: ReportIdentity;
}

const CACHE_KEY = "company_settings_cache";
/** In-memory mirror used where localStorage does not exist (SSR, Node, tests). */
let memoryProfile: CompanyProfile | null = null;
/** Empty profile used until real company settings are available. */
const DEFAULT_PROFILE: CompanyProfile = {
  name: "",
  contacts: [],
};

function fromRow(row: Record<string, unknown> | null | undefined): CompanyProfile {
  const phone = String(row?.phone ?? "").trim();
  const extra = String(row?.contact_numbers ?? "")
    .split(/[,،\n]/)
    .map((v) => v.trim())
    .filter(Boolean);
  const contacts = Array.from(new Set([phone, ...extra].filter(Boolean)));
  const rawName = String(row?.name ?? "").trim();
  const name = !rawName || rawName === "My Company" ? "" : rawName;
  const rawAddress = String(row?.address ?? "").trim();
  return {
    name,
    arabicName: String(row?.name_ar ?? "").trim() || undefined,
    englishName: String(row?.name_en ?? "").trim() || undefined,
    legalName: String(row?.legal_name ?? "").trim() || undefined,
    phone: phone || undefined,
    contacts,
    address: rawAddress || undefined,
    email: String(row?.email ?? "").trim() || undefined,
    taxNumber: String(row?.tax_number ?? "").trim() || undefined,
    logoUrl: String(row?.logo_url ?? "").trim() || undefined,
    currency: String(row?.currency_symbol ?? row?.currency ?? "").trim() || undefined,
    currencyCode:
      String(row?.currency ?? "")
        .trim()
        .toUpperCase() || undefined,
    reportIdentity: reportIdentityFromRow(row),
  };
}

export function getCachedCompanyProfile(): CompanyProfile {
  if (typeof window === "undefined") {
    /*
     * No localStorage outside the browser. Server rendering, tests and the
     * report builders running in Node still need the profile, so fall back to
     * the in-memory copy written by `cacheCompanyProfile` instead of returning
     * a blank company — otherwise every footer renders empty.
     */
    return memoryProfile ? { ...DEFAULT_PROFILE, ...memoryProfile } : DEFAULT_PROFILE;
  }
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? { ...DEFAULT_PROFILE, ...fromRow(JSON.parse(raw)) } : DEFAULT_PROFILE;
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function cacheCompanyProfile(row: Record<string, unknown>): CompanyProfile {
  if (typeof window === "undefined") {
    memoryProfile = fromRow(row);
    return memoryProfile;
  }
  // ندمج مع الصف المخزّن حتى لا تفقد التحديثات الجزئية بقية الحقول.
  let merged: Record<string, unknown> = row;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const current = raw ? JSON.parse(raw) : {};
    merged = { ...current, ...row };
  } catch {
    merged = row;
  }
  localStorage.setItem(CACHE_KEY, JSON.stringify(merged));
  // إعداد دقة العرض المركزي يُحفظ مع إعدادات المنشأة؛ نطبّقه فور وصول الصف.
  syncNumberFormatFromCompanyRow(row);
  return fromRow(merged);
}

/**
 * تحديث جزئي للكاش (مثل تغيير رمز العملة) دون فقدان بقية حقول الشركة.
 * هذا هو المسار الوحيد المسموح لتحديث كاش Company Profile.
 *
 * يقبل إما أسماء أعمدة قاعدة البيانات (`currency_symbol`) أو أسماء
 * `CompanyProfile` (`currency`) — يُترجم الاثنان إلى نفس المفتاح المخزّن.
 */
export function patchCompanyProfileCache(patch: Partial<CompanyProfile>): CompanyProfile {
  const rowPatch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    // خريطة أسماء CompanyProfile → أعمدة قاعدة البيانات.
    const column =
      key === "currency"
        ? "currency_symbol"
        : key === "currencyCode"
          ? "currency"
          : key === "logoUrl"
            ? "logo_url"
            : key === "taxNumber"
              ? "tax_number"
              : key === "arabicName"
                ? "name_ar"
                : key === "englishName"
                  ? "name_en"
                  : key === "legalName"
                    ? "legal_name"
                    : key;
    rowPatch[column] = value;
  }
  return cacheCompanyProfile(rowPatch);
}

/** يمسح الكاش — يُستخدم عند تسجيل الخروج أو تغيير المنشأة. */
export function clearCompanyProfileCache(): void {
  if (typeof window !== "undefined") localStorage.removeItem(CACHE_KEY);
}

async function loadCompanyProfile(): Promise<CompanyProfile> {
  const cached = getCachedCompanyProfile();
  const { data, error } = await supabase
    .from("company_settings")
    .select("*")
    .order("id")
    .limit(1)
    .maybeSingle();
  if (error || !data) return cached;
  return cacheCompanyProfile(data as Record<string, unknown>);
}

export const DEFAULT_COMPANY_PROFILE = DEFAULT_PROFILE;
