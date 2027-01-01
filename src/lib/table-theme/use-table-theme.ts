import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  TABLE_THEME_CHANGE_EVENT,
  TABLE_THEME_STORAGE_KEY,
  applyTableThemeToElement,
  defaultTableTheme,
  parseTableTheme,
  readStoredTableTheme,
  writeStoredTableTheme,
  type TableThemeOptions,
  type TableThemePreferences,
} from "./table-theme";

/*
 * مخزن خارجي صغير: قيمة واحدة مشتركة لكل المستهلكين، تُطبّق على `<html>` فوراً
 * وتتزامن بين التبويبات (حدث storage) وبين الأجهزة (بيانات المستخدم السحابية).
 */

let current: TableThemePreferences | null = null;
const listeners = new Set<() => void>();

function snapshot(): TableThemePreferences {
  if (!current) current = readStoredTableTheme();
  return current;
}

const SERVER_SNAPSHOT = defaultTableTheme();

function emit() {
  for (const l of listeners) l();
}

function commit(next: TableThemePreferences, { persist = true } = {}) {
  current = next;
  if (typeof document !== "undefined") applyTableThemeToElement(document.documentElement, next);
  if (persist) writeStoredTableTheme(next);
  emit();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TABLE_THEME_CHANGE_EVENT, { detail: next }));
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

function onStorage(event: StorageEvent) {
  if (event.key !== TABLE_THEME_STORAGE_KEY) return;
  const next = parseTableTheme(event.newValue) ?? defaultTableTheme();
  commit(next, { persist: false });
}

/* ---- المزامنة السحابية (مؤجلة ومجمعة) ---- */

let cloudTimer: ReturnType<typeof setTimeout> | null = null;
let cloudUserId: string | null = null;

function scheduleCloudSave(prefs: TableThemePreferences) {
  if (!cloudUserId) return;
  if (cloudTimer) clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => {
    cloudTimer = null;
    void supabase.auth.updateUser({ data: { table_theme: prefs } }).catch(() => {
      /* يبقى المظهر محلياً عند تعذر المزامنة */
    });
  }, 700);
}

export function useTableTheme() {
  const prefs = useSyncExternalStore(subscribe, snapshot, () => SERVER_SNAPSHOT);

  const update = useCallback((change: Partial<TableThemeOptions>) => {
    const next: TableThemePreferences = { ...snapshot(), ...change, updatedAt: Date.now() };
    commit(next);
    scheduleCloudSave(next);
  }, []);

  const replace = useCallback((options: TableThemeOptions) => {
    const next: TableThemePreferences = { version: 1, ...options, updatedAt: Date.now() };
    commit(next);
    scheduleCloudSave(next);
  }, []);

  return { prefs, update, replace };
}

/**
 * يُستدعى مرة واحدة في غلاف التطبيق: يطبّق المظهر المحفوظ، ويأخذ نسخة السحابة
 * إن كانت أحدث من نسخة الجهاز، ويفعّل الحفظ السحابي للمستخدم الحالي.
 */
export function useTableThemeSync(
  user: { id: string; user_metadata?: Record<string, unknown> | null } | null | undefined,
) {
  const appliedFor = useRef<string | null>(null);

  useEffect(() => {
    if (typeof document !== "undefined") {
      applyTableThemeToElement(document.documentElement, snapshot());
    }
  }, []);

  useEffect(() => {
    cloudUserId = user?.id ?? null;
    if (!user?.id || appliedFor.current === user.id) return;
    appliedFor.current = user.id;
    const cloud = parseTableTheme(user.user_metadata?.table_theme);
    const local = snapshot();
    if (cloud && cloud.updatedAt > local.updatedAt) {
      commit(cloud);
    } else if (local.updatedAt > 0 && (!cloud || local.updatedAt > cloud.updatedAt)) {
      scheduleCloudSave(local);
    }
  }, [user?.id, user?.user_metadata]);
}
