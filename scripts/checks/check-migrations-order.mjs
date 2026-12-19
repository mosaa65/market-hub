/**
 * فحص اعتماديات الترحيلات (static dry-run):
 * يستخرج كائنات public.* المنشأة (بما فيها sequences) والمشار إليها،
 * ويتحقق أن كل إشارة تسبقها إنشاء أو تكون موجودة في الترحيلات الأساسية.
 *
 * التشغيل: node scripts/checks/check-migrations-order.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const dir = "supabase/migrations";
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort((a, b) => a.localeCompare(b));

const migrationVersions = new Map();
const fileValidationErrors = [];
const legacyTransactionException = {
  version: "20261129000001",
  name: "20261129000001_restore_expense_read_and_management_rpc.sql",
  sha256: "3B712B344B76BBBDDA90657DE736020BB055491713FF17BDC64798F0AC774158",
};
const migrationWarnings = [];
for (const file of files) {
  const versionMatch = file.match(/^(\d+)_([a-z0-9][a-z0-9_]*)\.sql$/i);
  if (!versionMatch) {
    fileValidationErrors.push(`${file}: اسم الترحيل لا يطابق version_name.sql`);
  } else {
    const version = versionMatch[1];
    const previous = migrationVersions.get(version);
    if (previous) fileValidationErrors.push(`${file}: إصدار مكرر ${version} (موجود أيضًا في ${previous})`);
    else migrationVersions.set(version, file);
  }
}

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
  const version = file.match(/^(\d+)_/)?.[1];

  if (
    /^\s*--\s*pg-delta:\s*transaction\s*=\s*false\s*$/im.test(sql) ||
    /\b(?:CREATE|DROP|REINDEX)\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i.test(sql)
  ) {
    fileValidationErrors.push(`${file}: ترحيل غير قابل للتطبيق داخل معاملة`);
  }

  const beginMatch = /^(?<prefix>(?:\s+|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/\s*|SET\s+(?:(?:LOCAL|SESSION)\s+)?search_path\s+(?:TO|=)\s*[^;]+;\s*)*)BEGIN\s*;/i.exec(sql);
  const commitMatch = /\bCOMMIT\s*;\s*(?:(?:--[^\r\n]*(?:\r?\n|$))|(?:\/\*[\s\S]*?\*\/\s*)|(?:NOTIFY\b[^;]*;\s*))*\s*$/i.exec(sql);
  if (Boolean(beginMatch) !== Boolean(commitMatch)) {
    const hash = createHash("sha256")
      .update(sql.replace(/\r\n?/g, "\n"), "utf8")
      .digest("hex")
      .toUpperCase();
    const isKnownLegacyOpenBegin =
      version === legacyTransactionException.version &&
      file === legacyTransactionException.name &&
      hash === legacyTransactionException.sha256 &&
      Boolean(beginMatch) &&
      !commitMatch;
    if (isKnownLegacyOpenBegin) {
      migrationWarnings.push(`${file}: غلاف BEGIN قديم معروف؛ المشغّل يزيله داخل معاملته دون تعديل ملف مطبق`);
    } else {
      fileValidationErrors.push(`${file}: BEGIN/COMMIT الخارجي غير متوازن`);
    }
  } else if (beginMatch && commitMatch && commitMatch.index < beginMatch[0].length) {
    fileValidationErrors.push(`${file}: COMMIT الخارجي يسبق BEGIN`);
  }

  // أنشئ الكائنات الجديدة
  const createRe = /CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|MATERIALIZED\s+VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi;
const createFnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-zA-Z0-9_]+)/gi;
const typeRe = /CREATE\s+TYPE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi;
const sequenceRe = /CREATE\s+(?:TEMP(?:ORARY)?\s+)?SEQUENCE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi;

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
        `CREATE\\s+(?:(?:OR\\s+REPLACE)\\s+)?(?:TABLE|VIEW|FUNCTION|TYPE|(?:TEMP(?:ORARY)?\\s+)?SEQUENCE)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?public\\.${name}\\b`,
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
  for (const m of sql.matchAll(sequenceRe)) created.add(m[1]);
}

if (fileValidationErrors.length > 0) {
  console.error(`✗ ${fileValidationErrors.length} خطأ في أسماء/معاملات الترحيلات:\n - ${fileValidationErrors.join("\n - ")}`);
  process.exit(1);
}

for (const warning of migrationWarnings) console.warn(`⚠ ${warning}`);

if (failures > 0) {
  console.error(`✗ ${failures} اعتمادية غير مُرتّبة:\n - ${report.join("\n - ")}`);
  process.exit(1);
}
console.log(`✓ أسماء الإصدارات والمعاملات والاعتماديات سليمة (${files.length} ملف)`);
