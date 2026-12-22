/**
 * اختبارات المطابقة وعزل المعرّفات ومواءمة الفلترة مع التصدير.
 * سكربت مستقل صفري الاعتماديات يعمل عبر tsx دون الحاجة إلى Supabase أو node_modules المشروع.
 */

import { buildStatement, classifyIntegrityStatus, round2 } from "../engine";
import type { LedgerEntry, StatementEntity } from "../types";

let passed = 0;
const failures: string[] = [];
let currentSuite = "";

function suite(name: string) {
  currentSuite = name;
}

function check(label: string, ok: boolean, detail?: string) {
  if (ok) {
    passed += 1;
  } else {
    failures.push(`[${currentSuite}] ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function eq(label: string, actual: unknown, expected: unknown) {
  check(
    label,
    Object.is(actual, expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidTreasuryId(entityId: string): boolean {
  if (entityId === "treasury" || entityId === "treasury:unassigned") return true;
  if (
    entityId === "treasury:group:cash" ||
    entityId === "treasury:group:bank" ||
    entityId === "treasury:group:wallet"
  )
    return true;
  const match = /^treasury:(cashbox|account):([^:]+)$/.exec(entityId);
  return Boolean(match && UUID_PATTERN.test(match[2]));
}

function isPartyIdValidFor(type: "customer" | "supplier" | "cash", id: string): boolean {
  if (!id) return false;
  if (type === "cash") return isValidTreasuryId(id);
  return UUID_PATTERN.test(id);
}

const SAMPLE_UUID = "11111111-2222-4333-8444-555555555555";

// ---------------------------------------------------------------------------
// 1 · عزل معرّفات العملاء والموردين والخزينة
// ---------------------------------------------------------------------------
suite("1 · عزل المعرّفات");
{
  check("treasury مرفوض كعميل", !isPartyIdValidFor("customer", "treasury"));
  check("treasury:group:bank مرفوض كمورد", !isPartyIdValidFor("supplier", "treasury:group:bank"));
  check("UUID صالح للعميل", isPartyIdValidFor("customer", SAMPLE_UUID));
  check("UUID صالح للمورد", isPartyIdValidFor("supplier", SAMPLE_UUID));
  check("UUID خام مرفوض كخزينة", !isPartyIdValidFor("cash", SAMPLE_UUID));
  check(
    "treasury:cashbox:UUID صالح للخزينة",
    isPartyIdValidFor("cash", `treasury:cashbox:${SAMPLE_UUID}`),
  );
  check(
    "treasury:account:UUID صالح للخزينة",
    isPartyIdValidFor("cash", `treasury:account:${SAMPLE_UUID}`),
  );
  check("treasury:cashbox:none مرفوض", !isPartyIdValidFor("cash", "treasury:cashbox:none"));
  check("treasury:group:unknown مرفوض", !isPartyIdValidFor("cash", "treasury:group:unknown"));
  check("treasury:unassigned صالح", isPartyIdValidFor("cash", "treasury:unassigned"));
  check("treasury صالح ككل الأوعية", isPartyIdValidFor("cash", "treasury"));
}

// ---------------------------------------------------------------------------
// 2 · منع إعادة الاحتساب التلقائي عند اشتباه انعكاس الإشارة
// ---------------------------------------------------------------------------
suite("2 · اشتباه انعكاس الإشارة");
{
  const status = classifyIntegrityStatus({
    ledgerBalance: -22500,
    cachedBalance: 22500,
    entryCount: 3,
  });
  eq("التصنيف sign_inversion_suspected", status.status, "sign_inversion_suspected");
  eq("العلم مرفوع", status.signInversionSuspected, true);

  const entity: StatementEntity = {
    id: SAMPLE_UUID,
    type: "customer",
    name: "عميل اختباري",
    phone: null,
    email: null,
    address: null,
    creditLimit: null,
    cachedBalance: 22500,
  };
  const entries: LedgerEntry[] = [
    {
      id: "ledger:1",
      occurredAt: "2026-01-10T00:00:00Z",
      kind: "payment",
      debit: 0,
      credit: 22500,
      reference: "PAY-1",
      description: "سداد مقدم",
      sourceKind: "ledger",
    },
  ];
  const res = buildStatement({
    request: { entityType: "customer", entityId: SAMPLE_UUID },
    entity,
    entries,
    cachedBalance: 22500,
    generatedAt: "2026-04-01T00:00:00Z",
  });
  eq("الحالة داخل buildStatement", res.integrity.status, "sign_inversion_suspected");
  eq("الفرق الموقّع", res.integrity.difference, -45000);
}

// ---------------------------------------------------------------------------
// 3 · مواءمة المجاميع عند تصفية الحركات أو فصل المعلوماتية
// ---------------------------------------------------------------------------
suite("3 · مواءمة الفلترة والمعلوماتية");
{
  const entity: StatementEntity = {
    id: SAMPLE_UUID,
    type: "cash",
    name: "كل الأوعية (تقرير مجمّع)",
    phone: null,
    email: null,
    address: null,
    creditLimit: null,
    cachedBalance: null,
  };
  const entries: LedgerEntry[] = [
    {
      id: "cp:1",
      occurredAt: "2026-01-01T10:00:00Z",
      kind: "payment",
      debit: 1500,
      credit: 0,
      reference: "RCP-1",
      description: "تحصيل عميل",
      sourceKind: "derived",
    },
    {
      id: "trf:1:out",
      occurredAt: "2026-01-02T10:00:00Z",
      kind: "transfer",
      debit: 0,
      credit: 500,
      reference: "TRF-1",
      description: "تحويل داخلي صادر",
      sourceKind: "informational",
    },
    {
      id: "trf:1:in",
      occurredAt: "2026-01-02T10:00:00Z",
      kind: "transfer",
      debit: 500,
      credit: 0,
      reference: "TRF-1",
      description: "تحويل داخلي وارد",
      sourceKind: "informational",
    },
    {
      id: "exp:1",
      occurredAt: "2026-01-03T10:00:00Z",
      kind: "expense",
      debit: 0,
      credit: 300,
      reference: "EXP-1",
      description: "مصروف كهرباء",
      sourceKind: "derived",
    },
  ];
  const res = buildStatement({
    request: { entityType: "cash", entityId: "treasury" },
    entity,
    entries,
    cachedBalance: null,
    generatedAt: "2026-04-01T00:00:00Z",
  });
  eq("التحويل الداخلي لا يضخم إجمالي الوارد", res.totalDebit, 1500);
  eq("التحويل الداخلي لا يضخم إجمالي الصادر", res.totalCredit, 300);
  eq("الرصيد الختامي الصحيح", res.closingBalance, 1200);
  eq("عدد الصفوف المعلوماتية", res.informationalCount, 2);
  eq("كل السجلات في جدول الحركات", res.transactions.length, 4);

  const debitOnly = res.transactions.filter((r) => r.debit > 0 && r.sourceKind !== "informational");
  const filteredDebit = round2(debitOnly.reduce((s, r) => s + r.debit, 0));
  const filteredCredit = round2(debitOnly.reduce((s, r) => s + r.credit, 0));
  eq("تصفية المدين فقط — مدين دفتري", filteredDebit, 1500);
  eq("تصفية المدين فقط — دائن دفتري", filteredCredit, 0);
}

const total = passed + failures.length;
console.log("");
console.log("════════════════════════════════════════════════════");
console.log("  Reconciliation & Isolation — اختبارات المطابقة والعزل");
console.log("════════════════════════════");
if (failures.length > 0) {
  for (const f of failures) console.log(`  ✗ ${f}`);
  console.log(`  النتيجة: ${passed}/${total} نجحت — ${failures.length} فشلت`);
  process.exit(1);
} else {
  console.log(`  ✓ كل الاختبارات نجحت: ${passed}/${total}`);
}
