/**
 * إدارة حالة قراءة وتأجيل (Snooze) التنبيهات لكل مستخدم.
 * دوال نقية قابلة للاختبار بدون اعتماد على React أو المتصفح.
 */

export type SnoozePreset = "24h" | "3d" | "7d";
export type AlertVisibilityView = "active" | "unread" | "snoozed" | "all";

export interface AlertReadSnoozeState {
  /** معرّف التنبيه -> وقت التحديد كمقروء بصيغة ISO */
  readAt: Record<string, string>;
  /** معرّف التنبيه -> وقت انتهاء التأجيل بصيغة ISO */
  snoozedUntil: Record<string, string>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const SNOOZE_DURATION_MS: Record<SnoozePreset, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "3d": 3 * 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

export function emptyAlertState(): AlertReadSnoozeState {
  return { readAt: {}, snoozedUntil: {} };
}

export function alertStateStorageKey(userId?: string | null): string {
  const safeId = userId && userId.trim() ? userId.trim() : "anon";
  return `vortex.notifications.state.v1:${safeId}`;
}

export function pruneExpiredSnoozes(
  state: AlertReadSnoozeState,
  nowMs: number = Date.now(),
): AlertReadSnoozeState {
  const nextSnoozed: Record<string, string> = {};
  let changed = false;
  for (const [id, iso] of Object.entries(state.snoozedUntil)) {
    const until = Date.parse(iso);
    if (Number.isFinite(until) && until > nowMs) {
      nextSnoozed[id] = iso;
    } else {
      changed = true;
    }
  }
  return changed ? { readAt: state.readAt, snoozedUntil: nextSnoozed } : state;
}

export function loadAlertState(
  storage: StorageLike | null | undefined,
  userId?: string | null,
  nowMs: number = Date.now(),
): AlertReadSnoozeState {
  if (!storage) return emptyAlertState();
  try {
    const raw = storage.getItem(alertStateStorageKey(userId));
    if (!raw) return emptyAlertState();
    const parsed = JSON.parse(raw) as Partial<AlertReadSnoozeState> | null;
    if (!parsed || typeof parsed !== "object") return emptyAlertState();
    const readAt: Record<string, string> = {};
    if (parsed.readAt && typeof parsed.readAt === "object") {
      for (const [k, v] of Object.entries(parsed.readAt)) {
        if (typeof v === "string") readAt[k] = v;
      }
    }
    const snoozedUntil: Record<string, string> = {};
    if (parsed.snoozedUntil && typeof parsed.snoozedUntil === "object") {
      for (const [k, v] of Object.entries(parsed.snoozedUntil)) {
        if (typeof v === "string") snoozedUntil[k] = v;
      }
    }
    return pruneExpiredSnoozes({ readAt, snoozedUntil }, nowMs);
  } catch {
    return emptyAlertState();
  }
}

export function saveAlertState(
  storage: StorageLike | null | undefined,
  userId: string | null | undefined,
  state: AlertReadSnoozeState,
): void {
  if (!storage) return;
  try {
    storage.setItem(alertStateStorageKey(userId), JSON.stringify(state));
  } catch {
    // تجاهل أخطاء امتلاء التخزين أو التصفح الخاص.
  }
}

export function isAlertRead(state: AlertReadSnoozeState, id: string): boolean {
  return Boolean(state.readAt[id]);
}

export function getAlertSnoozeUntil(
  state: AlertReadSnoozeState,
  id: string,
  nowMs: number = Date.now(),
): string | null {
  const iso = state.snoozedUntil[id];
  if (!iso) return null;
  const until = Date.parse(iso);
  if (!Number.isFinite(until) || until <= nowMs) return null;
  return iso;
}

export function isAlertSnoozed(
  state: AlertReadSnoozeState,
  id: string,
  nowMs: number = Date.now(),
): boolean {
  return getAlertSnoozeUntil(state, id, nowMs) !== null;
}

export function markAlertRead(
  state: AlertReadSnoozeState,
  id: string,
  nowMs: number = Date.now(),
): AlertReadSnoozeState {
  return {
    readAt: { ...state.readAt, [id]: new Date(nowMs).toISOString() },
    snoozedUntil: state.snoozedUntil,
  };
}

export function markAlertUnread(
  state: AlertReadSnoozeState,
  id: string,
): AlertReadSnoozeState {
  if (!state.readAt[id]) return state;
  const nextRead = { ...state.readAt };
  delete nextRead[id];
  return { readAt: nextRead, snoozedUntil: state.snoozedUntil };
}

export function markAllAlertsRead(
  state: AlertReadSnoozeState,
  ids: readonly string[],
  nowMs: number = Date.now(),
): AlertReadSnoozeState {
  if (ids.length === 0) return state;
  const iso = new Date(nowMs).toISOString();
  const nextRead = { ...state.readAt };
  for (const id of ids) {
    if (!nextRead[id]) nextRead[id] = iso;
  }
  return { readAt: nextRead, snoozedUntil: state.snoozedUntil };
}

export function snoozeAlert(
  state: AlertReadSnoozeState,
  id: string,
  preset: SnoozePreset,
  nowMs: number = Date.now(),
): AlertReadSnoozeState {
  const untilIso = new Date(nowMs + SNOOZE_DURATION_MS[preset]).toISOString();
  return {
    readAt: state.readAt,
    snoozedUntil: { ...state.snoozedUntil, [id]: untilIso },
  };
}

export function unsnoozeAlert(
  state: AlertReadSnoozeState,
  id: string,
): AlertReadSnoozeState {
  if (!state.snoozedUntil[id]) return state;
  const nextSnoozed = { ...state.snoozedUntil };
  delete nextSnoozed[id];
  return { readAt: state.readAt, snoozedUntil: nextSnoozed };
}

export function matchesAlertVisibilityView(
  id: string,
  state: AlertReadSnoozeState,
  view: AlertVisibilityView,
  nowMs: number = Date.now(),
): boolean {
  const snoozed = isAlertSnoozed(state, id, nowMs);
  const read = isAlertRead(state, id);
  switch (view) {
    case "active":
      return !snoozed;
    case "unread":
      return !snoozed && !read;
    case "snoozed":
      return snoozed;
    case "all":
      return true;
  }
}

export function computeAlertStateCounts(
  ids: readonly string[],
  state: AlertReadSnoozeState,
  nowMs: number = Date.now(),
): { active: number; unread: number; snoozed: number; read: number } {
  let active = 0;
  let unread = 0;
  let snoozed = 0;
  let read = 0;
  for (const id of ids) {
    if (isAlertSnoozed(state, id, nowMs)) {
      snoozed += 1;
    } else {
      active += 1;
      if (isAlertRead(state, id)) {
        read += 1;
      } else {
        unread += 1;
      }
    }
  }
  return { active, unread, snoozed, read };
}
