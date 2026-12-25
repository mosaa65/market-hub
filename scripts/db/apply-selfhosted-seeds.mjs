import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.SUPABASE_DB_URL;

if (!connectionString || !process.env.PGPASSWORD) {
  throw new Error(
    "The guarded self-hosted migration command must set its private database connection first.",
  );
}

const databaseUrl = new URL(connectionString);
if (
  databaseUrl.hostname !== "127.0.0.1" ||
  databaseUrl.port !== "5433" ||
  databaseUrl.username !== "supabase_admin" ||
  databaseUrl.pathname !== "/postgres" ||
  databaseUrl.searchParams.get("sslmode") !== "disable"
) {
  throw new Error(
    "Refusing to seed: the database URL does not match the loopback-only self-hosted production endpoint.",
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
// لكل صنف. المطلوب أن يكون لكل صنف وحدة واحدة فقط.
const localProductionSeeds = [
  "05_local_production/01_milling_catalog.sql",
  "05_local_production/02_company_defaults.sql",
];
const seedMode = process.argv[2] ?? "all";
if (!["all", "system", "local-additions"].includes(seedMode)) {
  throw new Error("Unsupported seed mode. Use 'all', 'system', or 'local-additions'.");
}

const repoRoot = process.cwd();
const client = new Client({
  connectionString,
  connectionTimeoutMillis: 15000,
  ssl: false,
});

await client.connect();
try {
  const target = await client.query("SELECT current_database() AS database, current_user AS role");
  if (target.rows[0]?.database !== "postgres" || target.rows[0]?.role !== "supabase_admin") {
    throw new Error(
      "Refusing to seed: connected database identity did not match the expected production database.",
    );
  }

  const currencyCatalog = await client.query(
    "SELECT to_regclass('public.currencies') IS NOT NULL AS present",
  );
  const hasCurrencyCatalog = currencyCatalog.rows[0]?.present === true;
  if (!hasCurrencyCatalog && seedMode !== "all") {
    throw new Error(
      "Refusing to seed: apply the migration that creates public.currencies before applying this seed mode.",
    );
  }
  if (!hasCurrencyCatalog) {
    console.log("Skipping 14_currencies.sql: this legacy baseline has no public.currencies table.");
  }

  const autoConfirm = process.env.SELFHOSTED_SEEDS_AUTO_CONFIRM === "SEED LOCAL PRODUCTION ADDITIONS";
  if (!autoConfirm) {
    const readline = createInterface({ input: stdin, output: stdout });
    try {
      const confirmation = await readline.question(
        seedMode === "local-additions"
          ? "Type SEED LOCAL PRODUCTION ADDITIONS to apply essential currency references, platform admins, document numbering, milling catalog, and company defaults to local Docker: "
          : seedMode === "system"
            ? "Type APPLY ESSENTIAL SYSTEM SEEDS to apply only required shared system references to local Docker: "
            : "Type SEED SELF-HOSTED PRODUCTION to apply platform admins, system references, milling catalog, and company defaults to local Docker: ",
      );
      const expectedConfirmation =
        seedMode === "local-additions"
          ? "SEED LOCAL PRODUCTION ADDITIONS"
          : seedMode === "system"
            ? "APPLY ESSENTIAL SYSTEM SEEDS"
            : "SEED SELF-HOSTED PRODUCTION";
      if (confirmation !== expectedConfirmation) {
        throw new Error("Cancelled; no system seeds were applied.");
      }
    } finally {
      readline.close();
    }
  }

  for (const name of seedMode === "local-additions" ? [] : systemSeeds) {
    if (name === "14_currencies.sql" && !hasCurrencyCatalog) continue;
    const path = resolve(repoRoot, "supabase", "seeds", "01_system", name);
    const sql = await readFile(path, "utf8");
    await client.query(sql);
    console.log(`Applied production system seed: ${name}`);
  }

  for (const name of seedMode === "system" ? [] : platformAdminSeeds) {
    const path = resolve(repoRoot, "supabase", "seeds", "01_system", name);
    const sql = await readFile(path, "utf8");
    await client.query(sql);
    console.log(`Applied local platform administrator seed: ${name}`);
  }

  for (const name of seedMode === "system" ? [] : localProductionSeeds) {
    const path = resolve(repoRoot, "supabase", "seeds", name);
    const sql = await readFile(path, "utf8");
    await client.query(sql);
    console.log(`Applied local production seed: ${name}`);
  }

  if (seedMode === "local-additions") {
    const currencyPath = resolve(repoRoot, "supabase", "seeds", "01_system", "14_currencies.sql");
    const currencySql = await readFile(currencyPath, "utf8");
    await client.query(currencySql);
    console.log("Applied production system seed: 14_currencies.sql");

    const path = resolve(repoRoot, "supabase", "seeds", "01_system", "07_document_numbering.sql");
    const sql = await readFile(path, "utf8");
    await client.query(sql);
    console.log("Applied production system seed: 07_document_numbering.sql");
  }
} finally {
  await client.end();
}
