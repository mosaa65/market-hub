/**
 * Non-interactive system seeds used by scripts/db/db-rebuild-local.mjs.
 * تطبق نفس مجموعة البذور المحروس تفاعليًا في apply-selfhosted-seeds.mjs:
 *   - 01_system (كل الملفات عدا 06_platform_admins في قائمة منفصلة)
 *   - 06_platform_admins (مسؤولو المنصة بحسابات مصادقة حقيقية)
 *   - 05_local_production (كتالوج المطحنة + هوية إنما سوفت)
 * كل ملف idempotent؛ التشغيل المتكرر آمن.
 */
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const connectionString = process.env.SUPABASE_DB_URL;
if (!connectionString || !process.env.PGPASSWORD) {
  throw new Error(
    "db-rebuild-seeds must run through scripts/db/db-rebuild-local.mjs (which sets the private connection).",
  );
}
const databaseUrl = new URL(connectionString);
if (
  databaseUrl.hostname !== "127.0.0.1" ||
  databaseUrl.port !== "5433" ||
  databaseUrl.username !== "supabase_admin" ||
  databaseUrl.pathname !== "/postgres"
) {
  throw new Error(
    "Refusing to seed: database URL does not match the loopback-only self-hosted endpoint.",
  );
}

const systemSeeds = [
  "01_modules.sql",
  "02_plans.sql",
  "03_chart_of_accounts.sql",
  "04_units.sql",
  "05_expense_categories.sql",
  "06_platform_admins.sql",
  "07_document_numbering.sql",
  "08_payment_methods.sql",
  "09_essential_partners.sql",
  "10_production_expense_defaults.sql",
  "11_accounting_periods.sql",
  "12_milling_reference.sql",
  "13_storage_buckets.sql",
  "14_currencies.sql",
];
const platformAdminSeeds = [];
// ملاحظة: 03_milling_product_uoms.sql محذوف عن قصد — يضيف وحدة ثانية (كيس ↔ قطمة)
// لكل صنف. المطلوب أن يكون لكل صنف وحدة واحدة فقط؛ الموجودة أصلاً من دفتر الوحدات
// الأساسي في products.base_uom_id (ويُنشئها المشغّل sync_product_base_uom تلقائياً).
const localProductionSeeds = [
  "05_local_production/01_milling_catalog.sql",
  "05_local_production/02_company_defaults.sql",
];

const client = new pg.Client({ connectionString, connectionTimeoutMillis: 15000, ssl: false });
await client.connect();
try {
  const target = await client.query("SELECT current_database() AS database, current_user AS role");
  if (target.rows[0]?.database !== "postgres" || target.rows[0]?.role !== "supabase_admin") {
    throw new Error("Refusing to seed: connected identity mismatch.");
  }

  for (const name of systemSeeds) {
    const sql = await readFile(resolve(repoRoot, "supabase", "seeds", "01_system", name), "utf8");
    await client.query(sql);
    console.log(`   seed ${name}`);
  }
  for (const name of platformAdminSeeds) {
    const sql = await readFile(resolve(repoRoot, "supabase", "seeds", "01_system", name), "utf8");
    await client.query(sql);
    console.log(`   seed ${name}`);
  }
  for (const name of localProductionSeeds) {
    const sql = await readFile(resolve(repoRoot, "supabase", "seeds", name), "utf8");
    await client.query(sql);
    console.log(`   seed ${name}`);
  }
} finally {
  await client.end();
}
console.log("   all seeds applied.");
