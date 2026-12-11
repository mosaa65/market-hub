export type DriveScheduleFrequency = "twice_daily" | "daily" | "weekly";

export interface DriveScheduleConfig {
  frequency: DriveScheduleFrequency;
  executionTime: string; // HH:mm
  timezone: string;
  weeklyDay: number; // 0 = Sunday .. 6 = Saturday
}

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sun .. 6 = Sat
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function validateTimeZone(timeZone: string): string {
  try {
    Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return "Asia/Aden";
  }
}

export function getLocalDateParts(date: Date, timeZone: string): LocalDateParts {
  const safeTz = validateTimeZone(timeZone);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const rawHour = Number.parseInt(map.hour || "0", 10);
  return {
    year: Number.parseInt(map.year || "1970", 10),
    month: Number.parseInt(map.month || "1", 10),
    day: Number.parseInt(map.day || "1", 10),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number.parseInt(map.minute || "0", 10),
    weekday: WEEKDAY_MAP[map.weekday || "Sun"] ?? 0,
  };
}

/**
 * Convert a wall-clock local date/time in `timeZone` into a UTC Date.
 * Uses iterative offset refinement (2 passes handle DST transitions cleanly).
 */
export function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const safeTz = validateTimeZone(timeZone);
  const targetAsUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = new Date(targetAsUtcMs);

  for (let i = 0; i < 2; i += 1) {
    const actual = getLocalDateParts(guess, safeTz);
    const actualAsUtcMs = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      0,
      0,
    );
    const diffMs = targetAsUtcMs - actualAsUtcMs;
    if (diffMs === 0) break;
    guess = new Date(guess.getTime() + diffMs);
  }
  return guess;
}

function parseExecutionTime(executionTime: string): { hour: number; minute: number } {
  const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(executionTime.trim());
  if (!match) return { hour: 0, minute: 0 };
  return {
    hour: Number.parseInt(match[1], 10),
    minute: Number.parseInt(match[2], 10),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatSlotId(parts: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}): string {
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/**
 * Generate candidate scheduled instants around `referenceDate` (+/- days)
 * and return both the most recent due slot (<= referenceDate) and the next future slot (> referenceDate).
 */
export function evaluateDriveSchedule(
  referenceDate: Date,
  config: DriveScheduleConfig,
): {
  mostRecentDueSlot: { slotId: string; scheduledAt: Date } | null;
  nextRunAt: Date;
} {
  const tz = validateTimeZone(config.timezone || "Asia/Aden");
  const { hour, minute } = parseExecutionTime(config.executionTime || "00:00");
  const localNow = getLocalDateParts(referenceDate, tz);

  // Build candidate slots from -8 days to +8 days around localNow
  const baseUtcMidday = Date.UTC(localNow.year, localNow.month - 1, localNow.day, 12, 0, 0);
  const candidates: Array<{ slotId: string; scheduledAt: Date }> = [];

  for (let offsetDays = -8; offsetDays <= 8; offsetDays += 1) {
    const probe = new Date(baseUtcMidday + offsetDays * 86_400_000);
    const y = probe.getUTCFullYear();
    const m = probe.getUTCMonth() + 1;
    const d = probe.getUTCDate();

    const addCandidate = (h: number, min: number) => {
      const utcDate = zonedWallClockToUtc(y, m, d, h, min, tz);
      const localCheck = getLocalDateParts(utcDate, tz);
      if (config.frequency === "weekly" && localCheck.weekday !== config.weeklyDay) {
        return;
      }
      candidates.push({
        slotId: formatSlotId({
          year: localCheck.year,
          month: localCheck.month,
          day: localCheck.day,
          hour: localCheck.hour,
          minute: localCheck.minute,
        }),
        scheduledAt: utcDate,
      });
    };

    if (config.frequency === "twice_daily") {
      const h1 = hour;
      const h2 = (hour + 12) % 24;
      addCandidate(h1, minute);
      addCandidate(h2, minute);
    } else {
      addCandidate(hour, minute);
    }
  }

  candidates.sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());

  const nowMs = referenceDate.getTime();
  let mostRecentDueSlot: { slotId: string; scheduledAt: Date } | null = null;
  let nextRunAt: Date | null = null;

  for (const c of candidates) {
    const ts = c.scheduledAt.getTime();
    if (ts <= nowMs) {
      mostRecentDueSlot = c;
    } else if (!nextRunAt) {
      nextRunAt = c.scheduledAt;
    }
  }

  return {
    mostRecentDueSlot,
    nextRunAt: nextRunAt || new Date(nowMs + 86_400_000),
  };
}
