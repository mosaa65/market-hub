import { describe, expect, it } from "vitest";
import {
  channelFromTab,
  computeChannelCounts,
  computeHealthScore,
  healthLevel,
  isNotificationChannel,
  matchesChannel,
  timelineBucket,
} from "../notification-model";

describe("notification channels", () => {
  it("accepts legacy tabs and new channels in the URL", () => {
    expect(isNotificationChannel("due")).toBe(true);
    expect(isNotificationChannel("finance")).toBe(true);
    expect(isNotificationChannel("receivables")).toBe(true);
    expect(isNotificationChannel("nope")).toBe(false);
    expect(channelFromTab("stock")).toBe("stock");
  });

  it("routes each kind to its channel", () => {
    expect(matchesChannel({ kind: "low", severity: "warn" }, "stock")).toBe(true);
    expect(matchesChannel({ kind: "stagnant", severity: "info" }, "stock")).toBe(false);
    expect(matchesChannel({ kind: "debt_c", severity: "info" }, "receivables")).toBe(true);
    expect(matchesChannel({ kind: "debt_c", severity: "info" }, "finance")).toBe(true);
    expect(matchesChannel({ kind: "cash_low", severity: "warn" }, "cash")).toBe(true);
    expect(matchesChannel({ kind: "out", severity: "danger" }, "danger")).toBe(true);
    expect(matchesChannel({ kind: "out", severity: "danger" }, "due")).toBe(false);
  });

  it("counts every channel in one pass", () => {
    const counts = computeChannelCounts(
      [
        { id: "a", kind: "negative", severity: "danger" },
        { id: "b", kind: "low", severity: "warn" },
        { id: "c", kind: "debt_s", severity: "warn" },
      ],
      (id) => id === "b",
    );
    expect(counts.all.total).toBe(3);
    expect(counts.stock).toEqual({ total: 2, danger: 1, warn: 1, unread: 1 });
    expect(counts.payables.total).toBe(1);
    expect(counts.danger.total).toBe(1);
    expect(counts.due.total).toBe(0);
  });
});

describe("health score", () => {
  it("is 100 with no alerts and decreases with severity", () => {
    expect(computeHealthScore({ danger: 0, warn: 0, info: 0 })).toBe(100);
    const warnOnly = computeHealthScore({ danger: 0, warn: 5, info: 0 });
    const dangerOnly = computeHealthScore({ danger: 5, warn: 0, info: 0 });
    expect(dangerOnly).toBeLessThan(warnOnly);
  });

  it("does not collapse with hundreds of shortages and stays in range", () => {
    const s = computeHealthScore({ danger: 800, warn: 2000, info: 900, dueUrgent: 40 });
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThanOrEqual(100);
    expect(healthLevel(s)).toBe("critical");
    expect(healthLevel(95)).toBe("excellent");
  });
});

describe("timeline buckets", () => {
  it("groups dates relative to today", () => {
    expect(timelineBucket("2027-01-10", "2027-01-10")).toBe("today");
    expect(timelineBucket("2027-01-09", "2027-01-10")).toBe("yesterday");
    expect(timelineBucket("2027-01-05", "2027-01-10")).toBe("week");
    expect(timelineBucket("2026-12-20", "2027-01-10")).toBe("month");
    expect(timelineBucket("2026-06-01", "2027-01-10")).toBe("older");
    expect(timelineBucket(undefined, "2027-01-10")).toBe("undated");
  });
});
