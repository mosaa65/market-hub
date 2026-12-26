/**
 * تخزين مؤقت قصير في الخادم لنتيجة التجميع الكاملة قبل الترقيم (PF7).
 *
 * المفتاح = (المستخدم، التقرير، الفلاتر، الترتيب)، فتغيير الصفحة أو التصدير
 * يقرأ من نفس النتيجة دون إعادة الجلب. يُفصل بالمستخدم لأن الصلاحيات (التكلفة)
 * تختلف. الطلبات المتزامنة بنفس المفتاح تنتظر نفس الحساب.
 */

export const REPORT_CACHE_TTL_MS = 45_000;
const MAX_ENTRIES = 200;

interface Entry {
  expiresAt: number;
  value: Promise<unknown>;
}

const store = new Map<string, Entry>();

/** تسلسل ثابت للمفتاح: ترتيب الحقول لا يغيّر المفتاح. */
export function stableKey(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableKey).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableKey(v)}`).join(",")}}`;
}

export function reportCacheKey(parts: {
  userId: string | undefined;
  reportId: string;
  kind: string;
  filters: unknown;
  sort?: unknown;
  extra?: unknown;
}): string {
  return stableKey({ ...parts, userId: parts.userId ?? "anonymous" });
}

function prune(now: number) {
  for (const [key, entry] of store) if (entry.expiresAt <= now) store.delete(key);
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export async function cachedReport<T>(
  key: string,
  compute: () => Promise<T>,
  ttlMs: number = REPORT_CACHE_TTL_MS,
): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expiresAt > now) return hit.value as Promise<T>;
  const value = compute();
  store.set(key, { expiresAt: now + ttlMs, value });
  // الفشل لا يُخزّن: الطلب التالي يعيد المحاولة.
  value.catch(() => {
    if (store.get(key)?.value === value) store.delete(key);
  });
  prune(now);
  return value;
}

/** للاختبارات فقط. */
export function clearReportCache() {
  store.clear();
}
