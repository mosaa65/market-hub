/**
 * استيراد العملاء والموردين (الاسم + الهاتف فقط) بعد إعادة بناء قاعدة Docker المحلية.
 *
 * المصدر: ملفان JSON صادران مسبقاً بالمخطط:
 *   { "name": "...", "phone": "..." }[]
 * لا يُستورد أي حساب أو رصيد أو حركة قيد — فقط الاسم والهاتف، والرصيد يبقى صفراً.
 *
 * الاستخدام:
 *   node scripts/db/restore-partners.mjs --dir <backups/partners-export-...>
 *
 * الحماية: يعمل فقط على قاعدة Docker المحلية عبر حاوية supabase-db.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DB_CONTAINER = "supabase-db";
const dirArg = process.argv.indexOf("--dir");
if (dirArg === -1 || !process.argv[dirArg + 1]) {
  console.error("Usage: node scripts/db/restore-partners.mjs --dir <export-dir>");
  process.exit(1);
}
const dir = resolve(process.argv[dirArg + 1]);

function readRows(file) {
  const raw = readFileSync(join(dir, file), "utf8").trim();
  if (!raw) return [];
  return JSON.parse(raw);
}

function sqlLiteral(value) {
  if (value === null || value === undefined || value === "") return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function psql(sql) {
  const r = spawnSync(
    "docker",
    ["exec", "-e", "PGHOST=127.0.0.1", DB_CONTAINER, "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atqc", sql],
    { encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`psql failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout.trim();
}

const customers = readRows("customers.json");
const suppliers = readRows("suppliers.json");

function insertBatch(table, rows, systemName, systemKey) {
  const values = rows
    .filter((r) => r && typeof r.name === "string" && r.name.trim())
    .filter((r) => r.name.trim() !== systemName)
    .map((r) => `(${sqlLiteral(r.name.trim())}, ${sqlLiteral(r.phone ? String(r.phone).trim() : null)})`);
  if (values.length === 0) return 0;
  const sql = `
    INSERT INTO public.${table} (name, phone, balance, is_active, is_system, system_key)
    SELECT v.name, v.phone, 0, true, false, NULL
    FROM (VALUES ${values.join(",")}) AS v(name, phone)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.${table} t
      WHERE t.name = v.name AND t.system_key IS DISTINCT FROM '${systemKey}'
    );`;
  psql(sql);
  return values.length;
}

try {
  console.log(`Reading exports from ${dir}`);
  const c = insertBatch("customers", customers, "عميل نقدي", "CASH_CUSTOMER");
  console.log(`  customers processed: ${c}`);
  const s = insertBatch("suppliers", suppliers, "مورد نقدي", "CASH_SUPPLIER");
  console.log(`  suppliers processed: ${s}`);
  const counts = psql(
    "SELECT 'customers=' || count(*) FROM public.customers WHERE NOT is_system UNION ALL SELECT 'suppliers=' || count(*) FROM public.suppliers WHERE NOT is_system",
  );
  console.log(counts);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
