/**
 * اختبارات فترة المقارنة في التقارير.
 * تشغيل: npx tsx src/lib/reports/__tests__/report-period.test.ts
 */
import assert from "node:assert/strict";
import { rangeLengthInDays, resolveComparePeriod } from "../report-period";

const prev = (from: string, to: string) => resolveComparePeriod({ from, to }, "previous");
const lastYear = (from: string, to: string) => resolveComparePeriod({ from, to }, "last_year");

// بلا مقارنة أو بلا فترة
assert.equal(resolveComparePeriod({ from: "2026-12-01", to: "2026-12-31" }, "none"), null);
assert.equal(prev("", "2026-12-31"), null);
assert.equal(prev("2026-12-10", "2026-12-01"), null);
assert.equal(prev("2026-13-01", "2026-12-01"), null);

// شهر كامل ← الشهر السابق كاملًا (بأطوال مختلفة)
assert.deepEqual(prev("2026-12-01", "2026-12-31"), { from: "2026-11-01", to: "2026-11-30" });
assert.deepEqual(prev("2026-03-01", "2026-03-31"), { from: "2026-02-01", to: "2026-02-28" });
assert.deepEqual(prev("2024-03-01", "2024-03-31"), { from: "2024-02-01", to: "2024-02-29" });
assert.deepEqual(prev("2026-01-01", "2026-01-31"), { from: "2025-12-01", to: "2025-12-31" });

// الشهر حتى تاريخه ← نفس الأيام من الشهر السابق، مع القصّ
assert.deepEqual(prev("2026-12-01", "2026-12-20"), { from: "2026-11-01", to: "2026-11-20" });
assert.deepEqual(prev("2026-03-01", "2026-03-30"), { from: "2026-02-01", to: "2026-02-28" });

// السنة حتى تاريخه ← نفس الأيام من السنة السابقة
assert.deepEqual(prev("2026-01-01", "2026-12-31"), { from: "2025-01-01", to: "2025-12-31" });
assert.deepEqual(prev("2026-01-01", "2026-06-15"), { from: "2025-01-01", to: "2025-06-15" });

// يوم واحد ← الأمس، وأسبوع ← الأسبوع السابق، ومدى حر ← نفس الطول
assert.deepEqual(prev("2026-12-25", "2026-12-25"), { from: "2026-12-24", to: "2026-12-24" });
assert.deepEqual(prev("2026-03-01", "2026-03-01"), { from: "2026-02-28", to: "2026-02-28" });
assert.deepEqual(prev("2026-01-01", "2026-01-01"), { from: "2025-12-31", to: "2025-12-31" });
assert.deepEqual(prev("2026-12-19", "2026-12-25"), { from: "2026-12-12", to: "2026-12-18" });
assert.deepEqual(prev("2026-11-15", "2026-12-14"), { from: "2026-10-16", to: "2026-11-14" });
assert.equal(rangeLengthInDays(prev("2026-11-15", "2026-12-14")!), 30);

// نفس الفترة من العام الماضي، و29 فبراير يُقصّ إلى 28
assert.deepEqual(lastYear("2026-12-01", "2026-12-25"), { from: "2025-12-01", to: "2025-12-25" });
assert.deepEqual(lastYear("2024-02-01", "2024-02-29"), { from: "2023-02-01", to: "2023-02-28" });

console.log("report-period: all checks passed");
