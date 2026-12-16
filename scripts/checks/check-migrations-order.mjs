/**
 * فحص اعتماديات الترحيلات (static dry-run):
 * يستخرج كل كائن public.* يُنشأ/يُشار إليه بالترتيب الأبجدي للأسماء،
 * ويتحقق أن كل إشارة تسبقها إنشاء أو تكون موجودة في الترحيلات الأساسية.
 *
 * التشغيل: node scripts/checks/check-migrations-order.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = "supabase/migrations";
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort((a, b) => a.localeCompare(b));

const created = new Set();
const baseObjects = new Set([
  // كائنات أساسية منشأة في الترحيلات المبكرة (002/009/010/011)
  "accounts", "journal_entries", "journal_lines", "fiscal_periods",
  "expense_cost_centers", "expense_projects", "company_settings", "audit_logs",
  "invoice_revisions", "warehouses", "milling_service_documents", "custody_ledger",
  "fixed_assets", "sales_invoices",
]);
const funcs = new Set([
  "is_staff", "has_role", "can_read_finance", "can_view_milling",
  "next_journal_number", "recalculate_customer_balance",
]);

let failures = 0;
const report = [];

for (const file of files) {
  const sql = readFileSync(join(dir, file), "utf8");

  // أنشئ الكائنات الجديدة
  const createRe = /CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|MATERIALIZED\s+VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi;
  const createFnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-zA-Z0-9_]+)/gi;
  const typeRe = /CREATE\s+TYPE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi;

  const refs = sql.match(new RegExp("public\\.[a-zA-Z0-9_]+", "g")) ?? [];
  for (const ref of new Set(refs)) {
    const name = ref.slice("public.".length);
    if (name.includes(".")) continue;
    if (
      created.has(name) ||
      baseObjects.has(name) ||
      funcs.has(name) ||
      name.startsWith("hr_") === false && name.startsWith("tg_") === false
    ) {
      continue; // نفحص فقط كائنات HR/المشغلات الجديدة
    }
    if (name.startsWith("hr_") || name.startsWith("tg_")) {
      // يُمكِن أن يكون استعلامًا داخل نفس الملف بعد الإنشاء (CREATE … IF NOT EXISTS)
      const createdHere = new RegExp(
        `CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:TABLE|VIEW|FUNCTION|TYPE)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?public\\.${name}\\b`,
        "i",
      ).test(sql);
      if (!createdHere) {
        report.push(`${file}: يشير إلى ${ref} قبل إنشائه`);
        failures += 1;
      }
    }
  }

  for (const m of sql.matchAll(createRe)) created.add(m[1]);
  for (const m of sql.matchAll(createFnRe)) created.add(m[1]);
  for (const m of sql.matchAll(typeRe)) created.add(m[1]);
}

if (failures > 0) {
  console.error(`✗ ${failures} اعتمادية غير مُرتّبة:\n - ${report.join("\n - ")}`);
  process.exit(1);
}
console.log(`✓ ترتيب الترحيلات سليم (${files.length} ملف)`);
