import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";

const { Client } = pg;
const projectRef = process.argv[2];
const seedMode = process.argv[3];
const connectionString = process.env.SUPABASE_MIGRATION_DB_URL || process.env.SUPABASE_DB_URL;

if (!projectRef || !["status", "begin", "initial", "bucket-bootstrap"].includes(seedMode)) {
  throw new Error(
    "Usage: node scripts/db/apply-cloud-seeds.mjs <project-ref> <status|begin|initial|bucket-bootstrap>",
  );
}

if (!connectionString) {
  throw new Error(
    "SUPABASE_MIGRATION_DB_URL is required for SQL seed files. Set it to this project's direct database URL; the value is never printed.",
  );
}

const databaseUrl = new URL(connectionString);
const databaseUser = decodeURIComponent(databaseUrl.username);
const directConnection =
  databaseUrl.hostname === `db.${projectRef}.supabase.co` && databaseUser === "postgres";
if (!directConnection) {
  throw new Error(
    `Database URL host/user does not identify linked project ${projectRef}. Use its direct database host.`,
  );
}

const repoRoot = process.cwd();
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
const markerTable = "supabase_migrations.system_seed_bootstrap";

const client = new Client({
  connectionString,
  ssl: {
    // بعض الشبكات المحلية (حماية/VPN) تستبدل شهادة الخادم بشهادة وسيطة
    // مُوقَّعة ذاتياً فيتوقف الاتصال بـ SELF_SIGNED_CERT_IN_CHAIN. نسمح
    // بتجاوز التحقق التفصيلي فقط عند تمرير متغير البيانات الكلوي
    // CLOUD_SEEDS_INSECURE_TLS=1 — والاتصال يبقى مشفراً.
    rejectUnauthorized: process.env.CLOUD_SEEDS_INSECURE_TLS !== "1",
  },
  connectionTimeoutMillis: 15000,
});

await client.connect();
try {
  const result = await client.query("SELECT current_database() AS database, current_user AS role");
  if (result.rows[0]?.database !== "postgres" || result.rows[0]?.role !== "postgres") {
    throw new Error(
      "Refusing to seed: the connected cloud database identity did not match the expected target.",
    );
  }

  if (seedMode === "status") {
    const marker = await client.query(
      `SELECT to_regclass('${markerTable}') IS NOT NULL AS present`,
    );
    if (!marker.rows[0]?.present) {
      console.log("SEED_BOOTSTRAP|none");
    } else {
      const status = await client.query(
        `SELECT status FROM ${markerTable} WHERE seed_key = 'system'`,
      );
      console.log(`SEED_BOOTSTRAP|${status.rows[0]?.status ?? "none"}`);
    }
  } else if (seedMode === "begin") {
    await client.query("CREATE SCHEMA IF NOT EXISTS supabase_migrations");
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${markerTable} (
        seed_key text PRIMARY KEY,
        status text NOT NULL CHECK (status IN ('in_progress', 'complete')),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await client.query(`
      INSERT INTO ${markerTable} (seed_key, status)
      VALUES ('system', 'in_progress')
      ON CONFLICT (seed_key) DO NOTHING
    `);
    console.log("Prepared the first-install system seed marker.");
  } else {
    const selectedSeeds =
      seedMode === "bucket-bootstrap"
        ? ["13_storage_buckets.sql"]
        : systemSeeds.filter((name) => name !== "13_storage_buckets.sql");
    const seeds = selectedSeeds.map((name) => ({
      name,
      path: resolve(repoRoot, "supabase", "seeds", "01_system", name),
    }));

    if (seedMode === "initial") {
      const marker = await client.query(
        `SELECT status FROM ${markerTable} WHERE seed_key = 'system'`,
      );
      if (marker.rows[0]?.status !== "in_progress") {
        throw new Error(
          "Refusing to apply initial system seeds without an in-progress first-install marker.",
        );
      }
    }

    for (const seed of seeds) {
      const sql = await readFile(seed.path, "utf8");
      await client.query(sql);
    }
    if (seedMode === "initial") {
      await client.query(
        `UPDATE ${markerTable} SET status = 'complete', updated_at = now() WHERE seed_key = 'system'`,
      );
    }
    console.log(
      seedMode === "bucket-bootstrap"
        ? "Prepared the required private storage bucket for the first migration."
        : `Installed ${seeds.length} initial system seed files for the new cloud database.`,
    );
  }
} finally {
  await client.end();
}
