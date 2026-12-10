import { describe, expect, it } from "vitest";
import {
  addDaysKey,
  computeReminderProgress,
  daysUntil,
  describeDueDistance,
  draftReminderAmount,
  resolveDueBucket,
  validateDueReminderDraft,
} from "../schedule";

describe("payment reminder schedule", () => {
  it("adds days across month and year boundaries", () => {
    expect(addDaysKey("2026-12-25", 10)).toBe("2027-01-04");
    expect(addDaysKey("2026-02-20", 10)).toBe("2026-03-02");
  });

  it("counts days until due, negative when overdue", () => {
    expect(daysUntil("2026-12-30", "2026-12-10")).toBe(20);
    expect(daysUntil("2026-12-10", "2026-12-10")).toBe(0);
    expect(daysUntil("2026-12-07", "2026-12-10")).toBe(-3);
  });

  it("derives progress from payments recorded after the promise", () => {
    const base = { amount: 300, baselinePaid: 200, invoiceTotal: 1000, status: "pending" as const };
    expect(computeReminderProgress({ ...base, invoicePaidNow: 200 })).toMatchObject({
      collectedSince: 0,
      outstanding: 300,
      fulfilled: false,
    });
    expect(computeReminderProgress({ ...base, invoicePaidNow: 350 })).toMatchObject({
      collectedSince: 150,
      outstanding: 150,
      ratio: 0.5,
    });
    expect(computeReminderProgress({ ...base, invoicePaidNow: 520 }).fulfilled).toBe(true);
  });

  it("never asks for more than what the invoice still owes", () => {
    // returns or credit notes can shrink the invoice remaining below the promise
    const p = computeReminderProgress({
      amount: 500,
      baselinePaid: 0,
      invoiceTotal: 300,
      invoicePaidNow: 100,
      status: "pending",
    });
    expect(p.outstanding).toBe(200);
  });

  it("buckets reminders", () => {
    expect(resolveDueBucket("pending", "2026-12-09", false, "2026-12-10")).toBe("overdue");
    expect(resolveDueBucket("pending", "2026-12-10", false, "2026-12-10")).toBe("today");
    expect(resolveDueBucket("pending", "2026-12-12", false, "2026-12-10")).toBe("soon");
    expect(resolveDueBucket("pending", "2026-12-20", false, "2026-12-10")).toBe("upcoming");
    expect(resolveDueBucket("pending", "2026-12-01", true, "2026-12-10")).toBe("settled");
    expect(resolveDueBucket("completed", "2026-12-01", false, "2026-12-10")).toBe("closed");
  });

  it("describes distance in Arabic with correct number words", () => {
    expect(describeDueDistance(0, true)).toBe("يستحق اليوم");
    expect(describeDueDistance(2, true)).toBe("بعد يومين");
    expect(describeDueDistance(5, true)).toBe("بعد 5 أيام");
    expect(describeDueDistance(20, true)).toBe("بعد 20 يوماً");
    expect(describeDueDistance(-3, true)).toBe("متأخر 3 أيام");
  });

  it("validates drafts", () => {
    const today = "2026-12-10";
    expect(
      validateDueReminderDraft(
        { dueDate: "2026-12-09", mode: "full", amount: null, note: "" },
        100,
        true,
        today,
      ).ok,
    ).toBe(false);
    expect(
      validateDueReminderDraft(
        { dueDate: "2026-12-20", mode: "partial", amount: 150, note: "" },
        100,
        true,
        today,
      ).ok,
    ).toBe(false);
    expect(
      validateDueReminderDraft(
        { dueDate: "2026-12-20", mode: "partial", amount: 60, note: "" },
        100,
        true,
        today,
      ).ok,
    ).toBe(true);
    expect(
      draftReminderAmount({ dueDate: "2026-12-20", mode: "full", amount: 5, note: "" }, 100),
    ).toBe(100);
  });
});
