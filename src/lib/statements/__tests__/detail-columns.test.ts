/**
 * اختبارات الأعمدة التفصيلية للكشوفات (emad-fi-98)
 * تشغيل: npx tsx src/lib/statements/__tests__/detail-columns.test.ts
 */
import { detailCellText, cellValue } from "../format";
import { resolveStatementLayout } from "../templates";
import { DEFAULT_STATEMENT_SETTINGS } from "../settings";
import {
  defaultStatementColumnVisibility,
  hideEmptyStatementColumns,
  scopeStatementColumnVisibility,
  statementColumnDefinitions,
} from "../column-definitions";
import type { StatementResult, StatementTransaction } from "../types";

let failed = 0;
let passed = 0;
function check(label: string, condition: boolean, detail?: string) {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${label}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const row: StatementTransaction = {
  id: "e1",
  occurredAt: "2026-01-01T10:00:00Z",
  kind: "sale",
  debit: 1000,
  credit: 0,
  reference: "INV-1",
  description: "فاتورة",
  referenceId: "inv1",
  referenceType: "sales_invoice",
  sourceKind: "ledger",
  runningBalance: 1000,
  index: 1,
  documentTotal: 1000,
  paidAmount: 400,
  remainingAmount: 600,
  details: {
    documentTotal: 1000,
    subtotal: 1050,
    discount: 50,
    tax: 0,
    paidAmount: 400,
    remainingAmount: 600,
    settlementStatus: "partial",
    itemsCount: 2,
    itemsQuantity: 5,
    itemsSummary: "2 أصناف · كمية 5 — زيت، سكر",
    warehouse: "المخزن الرئيسي",
    treasury: "الصندوق الرئيسي",
    counterparty: null,
    paymentReference: "TRX-9",
    notes: "ملاحظة",
    createdBy: "عماد",
    dueDate: null,
    ageDays: 45,
    currency: "SAR @ 140",
  },
} as StatementTransaction;

console.log("\n▸ نص الأعمدة التفصيلية");
check(
  "المتبقي",
  detailCellText(row, "remainingAmount", "ar") === "600.00",
  detailCellText(row, "remainingAmount", "ar"),
);
check("حالة السداد", detailCellText(row, "settlementStatus", "ar") === "مسددة جزئياً");
check("الأصناف", detailCellText(row, "itemsSummary", "ar").includes("زيت"));
check("المخزن", detailCellText(row, "warehouse", "ar") === "المخزن الرئيسي");
check("عمر المستحق", detailCellText(row, "ageDays", "ar") === "45");
check("الضريبة الصفرية تظهر شرطة", detailCellText(row, "tax", "ar") === "—");
check(
  "احتياط من الحركة عند غياب التفاصيل",
  detailCellText({ ...row, details: undefined }, "paidAmount", "ar") === "400.00",
);
check(
  "cellValue يمرّر الأعمدة الجديدة للتصدير",
  cellValue(
    row,
    { key: "treasury", label: "", align: "start", format: "text" },
    "customer",
    "ar",
  ) === "الصندوق الرئيسي",
);

console.log("\n▸ نطاق الأعمدة حسب نوع الكشف");
const customerKeys = statementColumnDefinitions("customer").map((c) => c.key);
const cashKeys = statementColumnDefinitions("cash").map((c) => c.key);
check(
  "الطرف المقابل للصندوق فقط",
  !customerKeys.includes("counterparty") && cashKeys.includes("counterparty"),
);
check(
  "حالة السداد للعميل لا للصندوق",
  customerKeys.includes("settlementStatus") && !cashKeys.includes("settlementStatus"),
);
check("أكثر من 15 عموداً في كشف العميل", customerKeys.length >= 15, String(customerKeys.length));
const scoped = scopeStatementColumnVisibility("customer", { counterparty: true, balance: false });
check("خارج النطاق يُخفى", scoped.counterparty === false);
check("الأساسي لا يُخفى", scoped.balance === true);
const customerDefaults = defaultStatementColumnVisibility("customer");
check("افتراضي المتبقي مخفي للعميل", customerDefaults.remainingAmount === false);
check(
  "الافتراضي: المدين والدائن والرصيد ظاهرون، والمخزن والأصناف والعملة مخفية",
  customerDefaults.debit &&
    customerDefaults.credit &&
    customerDefaults.balance &&
    !customerDefaults.currency &&
    !customerDefaults.warehouse &&
    !customerDefaults.itemsSummary,
);
check(
  "الخزينة افتراضية للصندوق فقط",
  defaultStatementColumnVisibility("cash").treasury === true && customerDefaults.treasury === false,
);
const autoHidden = hideEmptyStatementColumns(
  scopeStatementColumnVisibility("customer", { warehouse: true }),
  { warehouse: true },
  new Set(["currency", "warehouse", "debit"] as const),
);
check("العمود الفارغ يُخفى تلقائياً", autoHidden.currency === false);
check("اختيار المستخدم الصريح يبقى ظاهراً", autoHidden.warehouse === true);
check("المدين لا يُخفى تلقائياً", autoHidden.debit === true);

console.log("\n▸ تطابق الطباعة والتصدير مع الشاشة");
const result = { entityType: "customer", transactions: [row] } as unknown as StatementResult;
const base = resolveStatementLayout({
  result,
  settings: DEFAULT_STATEMENT_SETTINGS,
  templateId: "customer",
  lang: "ar",
});
check("بدون اختيار: الأعمدة الجديدة مخفية", !base.columns.some((c) => c.key === "warehouse"));
const withPick = resolveStatementLayout({
  result,
  settings: DEFAULT_STATEMENT_SETTINGS,
  templateId: "customer",
  lang: "ar",
  columnVisibility: { warehouse: true, kind: false },
});
check(
  "العمود المختار يظهر في الطباعة",
  withPick.columns.some((c) => c.key === "warehouse"),
);
check("العمود المخفي على الشاشة يُخفى", !withPick.columns.some((c) => c.key === "kind"));
check(
  "«م» و«المرجع» يبقيان",
  withPick.columns.some((c) => c.key === "index") &&
    withPick.columns.some((c) => c.key === "reference"),
);
const label = withPick.columns.find((c) => c.key === "warehouse")?.label;
check("تسمية العمود بالعربية", label === "المخزن", label);

console.log(`\n${failed ? "✗" : "✓"} ${passed}/${passed + failed}`);
if (failed) process.exit(1);
