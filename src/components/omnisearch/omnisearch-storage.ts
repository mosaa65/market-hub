/** تخزين محلي خفيف للبحث الشامل: الحجم، آخر عمليات البحث، وما اعتاد المستخدم فتحه. */
import { EMPTY_FRECENCY, type FrecencyStore } from "@/lib/search/omnisearch-intent";

export type OmniSize = "compact" | "standard" | "expanded";
export const OMNI_SIZES: OmniSize[] = ["compact", "standard", "expanded"];

const key = (name: string, userId?: string | null) =>
  `vx-omnisearch:${name}:v1:${userId ?? "anon"}`;

function read<T>(name: string, userId: string | null | undefined, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key(name, userId));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(name: string, userId: string | null | undefined, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key(name, userId), JSON.stringify(value));
  } catch {
    /* التخزين ممتلئ أو معطّل — البحث يعمل بدونه */
  }
}

export const omniStorage = {
  readSize(userId?: string | null): OmniSize {
    const v = read<string>("size", userId, "standard");
    return (OMNI_SIZES as string[]).includes(v) ? (v as OmniSize) : "standard";
  },
  writeSize(userId: string | null | undefined, size: OmniSize) {
    write("size", userId, size);
  },
  readRecent(userId?: string | null): string[] {
    const v = read<unknown>("recent", userId, []);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 8) : [];
  },
  pushRecent(userId: string | null | undefined, query: string): string[] {
    const q = query.trim();
    const list = omniStorage.readRecent(userId);
    if (q.length < 2) return list;
    const next = [q, ...list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
    write("recent", userId, next);
    return next;
  },
  removeRecent(userId: string | null | undefined, query: string): string[] {
    const next = omniStorage.readRecent(userId).filter((x) => x !== query);
    write("recent", userId, next);
    return next;
  },
  readFrecency(userId?: string | null): FrecencyStore {
    const v = read<FrecencyStore | null>("frecency", userId, null);
    return v && typeof v === "object" && v.items && v.categories ? v : EMPTY_FRECENCY;
  },
  writeFrecency(userId: string | null | undefined, store: FrecencyStore) {
    write("frecency", userId, store);
  },
};
