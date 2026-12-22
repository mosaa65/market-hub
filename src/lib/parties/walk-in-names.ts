import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { normalizeForSearch } from "@/design/fuzzy";

/**
 * الاسم العابر (Walk-in name)
 * ───────────────────────────
 * اسم حر يُكتب على فاتورة نقدية دون فتح حساب في دليل العملاء أو الموردين.
 * الفاتورة تُحجز دائماً على الجهة النقدية النظامية (عميل نقدي / مورد نقدي)،
 * فلا رصيد ولا آجل ولا ظهور في الدليل — الاسم للعرض والطباعة والاقتراح فقط.
 *
 * الاقتراحات تُبنى من آخر الفواتير التي حملت اسماً عابراً: الأسماء المكررة
 * تُدمج (مع تجاهل الهمزة والتشكيل والمسافات) ويُحسب عدد مرات استخدامها.
 */
export const WALK_IN_NAME_MAX = 80;

export type WalkInKind = "customer" | "supplier";

export interface WalkInSuggestion {
  name: string;
  /** مفتاح المقارنة بعد التطبيع (همزة/ياء/تشكيل/مسافات). */
  key: string;
  uses: number;
  lastUsedAt: string;
}

export function normalizeWalkInName(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim().slice(0, WALK_IN_NAME_MAX);
}

export function walkInKey(name: string): string {
  return normalizeForSearch(name);
}

/** الاسم الظاهر للجهة على مستند: الاسم العابر أولاً ثم اسم الجهة المسجّلة. */
export function documentPartyName(
  walkInName: string | null | undefined,
  partyName: string | null | undefined,
  fallback = "",
): string {
  return normalizeWalkInName(walkInName) || partyName || fallback;
}

export function walkInNamesQueryKey(kind: WalkInKind) {
  return ["walk-in-names", kind] as const;
}

export function aggregateWalkInNames(
  rows: Array<{ walk_in_name: string | null; created_at: string | null }>,
): WalkInSuggestion[] {
  const map = new Map<string, WalkInSuggestion>();
  for (const row of rows) {
    const name = normalizeWalkInName(row.walk_in_name);
    if (!name) continue;
    const key = walkInKey(name);
    if (!key) continue;
    const at = row.created_at ?? "";
    const current = map.get(key);
    if (!current) {
      map.set(key, { name, key, uses: 1, lastUsedAt: at });
    } else {
      current.uses += 1;
      // الكتابة الأحدث هي المعتمدة (تصحيح إملائي لاحق يغلب القديم).
      if (at > current.lastUsedAt) {
        current.lastUsedAt = at;
        current.name = name;
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt) || b.uses - a.uses,
  );
}

/** أسماء عابرة سابقة للاقتراح — تُحمّل عند فتح القائمة فقط. */
export function useWalkInNameSuggestions(kind: WalkInKind, enabled: boolean) {
  return useQuery({
    queryKey: walkInNamesQueryKey(kind),
    enabled,
    staleTime: 30_000,
    queryFn: async (): Promise<WalkInSuggestion[]> => {
      const table = kind === "customer" ? "sales_invoices" : "purchase_invoices";
      const { data, error } = await (supabase as any)
        .from(table)
        .select("walk_in_name, created_at")
        .not("walk_in_name", "is", null)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) {
        // قاعدة لم يُطبَّق عليها الترحيل بعد: الميزة تعمل بلا اقتراحات.
        return [];
      }
      return aggregateWalkInNames(
        (data ?? []) as Array<{ walk_in_name: string | null; created_at: string | null }>,
      );
    },
  });
}

/** يطابق الاسم المكتوب مع جهة مسجّلة بنفس الاسم (لتنبيه المستخدم بدل التكرار). */
export function findRegisteredMatch<T extends { name: string; is_system?: boolean | null }>(
  name: string,
  options: T[],
): T | undefined {
  const key = walkInKey(name);
  if (!key) return undefined;
  return options.find((o) => !o.is_system && walkInKey(o.name) === key);
}
