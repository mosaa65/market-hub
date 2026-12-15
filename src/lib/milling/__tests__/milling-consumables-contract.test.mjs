import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8").replace(/\r\n/g, "\n");

const millingCounter = read("src/routes/_app.milling.milling.tsx");
const millingModeSettings = read("src/components/settings/sections/milling-mode-section.tsx");
const millingPerformance = read("src/routes/_app.milling.performance.tsx");
const millingRecords = read("src/routes/_app.milling.records.tsx");
const millingDetailsSheet = read("src/components/milling/milling-record-details-sheet.tsx");
const dailyJournal = read("src/routes/_app.daily-journal.tsx");
const inventoryRoute = read("src/routes/_app.inventory.tsx");
const custodyLib = read("src/lib/milling/custody.ts");
const migration = read(
  "supabase/migrations/20261217000001_milling_operational_materials_and_costs.sql",
);

test("الميزة مخفية افتراضياً ومشروطة بتفعيلها في الإعدادات دون تغيير allow_negative_sales من شاشة الطحن", () => {
  assert.match(migration, /milling_track_consumables boolean NOT NULL DEFAULT false/);
  assert.match(millingModeSettings, /milling_track_consumables/);
  assert.match(millingCounter, /trackConsumables &&/);
  assert.doesNotMatch(
    millingCounter,
    /allow_negative_sales\s*:/,
    "شاشة الطحن لا تعدّل إعداد البيع بالسالب",
  );
});

test("فصل الإيراد عن التكلفة: لا يُضاف الديزل أو أجر العامل إلى فاتورة العميل أو سند الطباعة", () => {
  assert.match(millingCounter, /التكاليف التشغيلية الداخلية \(لا تُحمَّل على العميل\)/);
  assert.match(millingDetailsSheet, /لا تظهر في فاتورة العميل/);
  const fallbackStart = millingRecords.indexOf("const fallbackDoc: UnifiedDocumentData = {");
  assert.ok(fallbackStart > 0, "fallbackDoc exists in _app.milling.records.tsx");
  const fallbackBlock = millingRecords.slice(fallbackStart, fallbackStart + 1800);
  assert.doesNotMatch(
    fallbackBlock,
    /consumables_total_cost|direct_costs_total/,
    "الطباعة المخصصة للعميل لا تتضمن تكاليف الوقود أو العمالة الداخلية",
  );
  assert.doesNotMatch(custodyLib, /createServiceDocument[\s\S]{0,600}consumables/);
});

test("تقرير أداء الطحن يحافظ على عقد costing_scope !== MILLING_SERVICE ويجمع المواد المصروفة دون ازدواجية", () => {
  assert.match(millingPerformance, /costing_scope !== "MILLING_SERVICE"/);
  assert.match(millingPerformance, /from\("milling_operation_consumables"\)/);
  assert.match(millingPerformance, /\.eq\("status",\s*"POSTED"\)/);
  assert.match(millingPerformance, /consumablesExpenses/);
});

test("سجل الحركات المخزنية واليومية العامة يعرضان مسميات صرف وعكس مواد الطحن بوضوح", () => {
  assert.match(inventoryRoute, /milling_consumption/);
  assert.match(inventoryRoute, /صرف مواد طحن/);
  assert.match(inventoryRoute, /عكس صرف مواد طحن/);
  assert.match(dailyJournal, /milling_operation:\s*\["مواد تشغيلية للطحن"/);
  assert.match(dailyJournal, /milling_direct_cost:\s*\["تكلفة طحن مباشرة"/);
});
