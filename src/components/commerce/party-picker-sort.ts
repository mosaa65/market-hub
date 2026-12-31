import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * فرز قائمة العملاء/الموردين/الموظفين في PartyPicker.
 *
 * - الفرز المختار يُحفظ لكل شاشة على حدة (المسار + نوع الجهة) في localStorage،
 *   فسند القبض يبقى على «الأكثر ديناً» ونقطة البيع على «الأكثر استخداماً».
 * - «الأكثر استخداماً» و«آخر تعامل» يُحسبان من اختيارات المستخدم على هذا الجهاز
 *   (عدّاد + وقت آخر اختيار لكل جهة) ومشتركان بين كل الشاشات.
 * - «الأحدث إضافة» يقرأ created_at من جدول العملاء أو الموردين مرة واحدة (كاش).
 */
export type PartySortId = "usage" | "recent" | "debt" | "credit" | "newest" | "name";
export type PartyEntity = "customer" | "supplier" | "employee" | "personal";

export const PARTY_SORT_IDS: PartySortId[] = [
  "usage",
  "recent",
  "debt",
  "credit",
  "newest",
  "name",
];

export function partySortLabel(id: PartySortId, entity: PartyEntity, isArabic: boolean): string {
  const supplier = entity === "supplier";
  if (entity === "personal" && (id === "debt" || id === "credit")) {
    return id === "debt"
      ? isArabic
        ? "لك عنده أكثر"
        : "Owes you most"
      : isArabic
        ? "له عندك"
        : "You owe";
  }
  switch (id) {
    case "usage":
      return isArabic ? "الأكثر استخداماً" : "Most used";
    case "recent":
      return isArabic ? "آخر تعامل" : "Recent";
    case "debt":
      return supplier
        ? isArabic
          ? "الأكثر مستحقات"
          : "Most payable"
        : isArabic
          ? "الأكثر ديناً"
          : "Most owing";
    case "credit":
      return supplier ? (isArabic ? "دفعات مقدمة" : "Advances") : isArabic ? "دائنون" : "In credit";
    case "newest":
      return isArabic ? "الأحدث إضافة" : "Newest";
    case "name":
      return isArabic ? "أبجدي" : "A–Z";
  }
}

const safeStorage = () => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

type UsageMap = Record<string, { c: number; t: number }>;
const usageKey = (entity: PartyEntity) => `party-picker:usage:${entity}`;

function readUsage(entity: PartyEntity): UsageMap {
  const raw = safeStorage()?.getItem(usageKey(entity));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** عدّاد الاستخدام: يُقرأ عند فتح القائمة ويُحدَّث عند كل اختيار. */
export function usePartyUsage(entity: PartyEntity) {
  const [usage, setUsage] = useState<UsageMap>({});
  const refresh = useCallback(() => setUsage(readUsage(entity)), [entity]);
  useEffect(refresh, [refresh]);
  const record = useCallback(
    (id: string) => {
      if (!id) return;
      const map = readUsage(entity);
      const prev = map[id];
      map[id] = { c: (prev?.c ?? 0) + 1, t: Date.now() };
      // نحتفظ بأحدث 500 جهة فقط حتى لا يكبر التخزين.
      const entries = Object.entries(map)
        .sort((a, b) => b[1].t - a[1].t)
        .slice(0, 500);
      const next = Object.fromEntries(entries);
      safeStorage()?.setItem(usageKey(entity), JSON.stringify(next));
      setUsage(next);
    },
    [entity],
  );
  return { usage, record, refresh };
}

/** الفرز المحفوظ لهذه الشاشة. */
export function usePersistedPartySort(
  scope: string,
  fallback: PartySortId,
  allowed: PartySortId[],
) {
  const storageKey = `party-picker:sort:${scope}`;
  const [sort, setSortState] = useState<PartySortId>(fallback);
  useEffect(() => {
    const saved = safeStorage()?.getItem(storageKey) as PartySortId | null;
    setSortState(saved && allowed.includes(saved) ? saved : fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, fallback]);
  const setSort = useCallback(
    (next: PartySortId) => {
      setSortState(next);
      safeStorage()?.setItem(storageKey, next);
    },
    [storageKey],
  );
  return [sort, setSort] as const;
}

/** تاريخ إضافة الجهات — يُجلب فقط عند اختيار «الأحدث إضافة». */
export function usePartyCreatedAt(entity: PartyEntity, enabled: boolean) {
  return useQuery({
    queryKey: ["party-picker", "created-at", entity],
    enabled: enabled && (entity === "customer" || entity === "supplier"),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const table = entity === "supplier" ? "suppliers" : "customers";
      const { data, error } = await (supabase as any).from(table).select("id, created_at");
      if (error) throw error;
      const map = new Map<string, number>();
      for (const row of data ?? []) {
        map.set(row.id, row.created_at ? new Date(row.created_at).getTime() : 0);
      }
      return map;
    },
  });
}

export function sortParties<T extends { id: string; name: string; balance?: number | null }>(
  items: T[],
  sort: PartySortId,
  usage: UsageMap,
  createdAt?: Map<string, number>,
): T[] {
  const byName = (a: T, b: T) => (a.name || "").localeCompare(b.name || "", "ar");
  const bal = (item: T) => Number(item.balance ?? 0) || 0;
  const list = [...items];
  switch (sort) {
    case "usage":
      return list.sort(
        (a, b) =>
          (usage[b.id]?.c ?? 0) - (usage[a.id]?.c ?? 0) ||
          (usage[b.id]?.t ?? 0) - (usage[a.id]?.t ?? 0) ||
          byName(a, b),
      );
    case "recent":
      return list.sort((a, b) => (usage[b.id]?.t ?? 0) - (usage[a.id]?.t ?? 0) || byName(a, b));
    case "debt":
      return list.sort((a, b) => bal(b) - bal(a) || byName(a, b));
    case "credit":
      return list.sort((a, b) => bal(a) - bal(b) || byName(a, b));
    case "newest":
      if (!createdAt) return list;
      return list.sort(
        (a, b) => (createdAt.get(b.id) ?? 0) - (createdAt.get(a.id) ?? 0) || byName(a, b),
      );
    case "name":
      return list.sort(byName);
  }
}
