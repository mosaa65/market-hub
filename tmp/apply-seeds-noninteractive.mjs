// Non-interactive variant of apply-selfhosted-seeds: skips the readline prompt
// and applies the same seed set (01_system + platform admins + local production).
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.SUPABASE_DB_URL;
const databaseUrl = new URL(connectionString);
if (
  databaseUrl.hostname !== "127.0.0.1" ||
  databaseUrl.port !== "5433" ||
  databaseUrl.username !== "supabase_admin" ||
  databaseUrl.pathname !== "/postgres"
) {
  throw new Error("Refusing to seed: database URL does not match the local self-hosted endpoint.");
}

const systemSeeds = [
  "01_modules.sql",
  "02_plans.sql",
  "03_chart_of_accounts.sql",
  "04_units.sql",
  "05_expense_categories.sql",
  "07_document_numbering.sql",
  "08_payment_methods.sql",
  "09_essential_partners.sql",
  "10_production_expense_defaults.sql",
  "11_accounting_periods.sql",
  "12_milling_reference.sql",
  "13_storage_buckets.sql",
];
const platformAdminSeeds = ["06_platform_admins.sql"];
const localProductionSeeds = [
  "05_local_production/01_milling_catalog.sql",
  "05_local_production/02_company_defaults.sql",
];

const repoRoot = process.cwd();
const client = new Client({ connectionString, connectionTimeoutMillis: 15000, ssl: false });
await client.connect();
try {
  const target = await client.query("SELECT current_database() AS database, current_user AS role");
  if (target.rows[0]?.database !== "postgres" || target.rows[0]?.role !== "supabase_admin") {
    throw new Error("Refusing to seed: connected identity mismatch.");
  }

  for (const name of systemSeeds) {
    const sql = await readFile(resolve(repoRoot, "supabase", "seeds", "01_system", name), "utf8");
    await client.query(sql);
    console.log(`Applied system seed: ${name}`);
  }
  for (const name of platformAdminSeeds) {
    const sql = await readFile(resolve(repoRoot, "supabase", "seeds", "01_system", name), "utf8");
    await client.query(sql);
    console.log(`Applied platform admin seed: ${name}`);
  }
  for (const name of localProductionSeeds) {
    const sql = await readFile(resolve(repoRoot, "supabase", "seeds", name), "utf8");
    await client.query(sql);
    console.log(`Applied local production seed: ${name}`);
  }
} finally {
  await client.end();
}
console.log("SEEDS COMPLETE.");
