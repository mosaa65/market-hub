import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const essentialSeeds = [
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

async function source(path) {
  return readFile(resolve(repoRoot, path), "utf8");
}

function declaredArray(text, declaration) {
  const escapedDeclaration = declaration.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = text.match(
    new RegExp(`${escapedDeclaration}\\s*=\\s*(?:@\\(|\\[)([\\s\\S]*?)(?:\\)|\\])`),
  );
  assert.ok(match, `Could not find seed list declaration: ${declaration}`);
  return [...match[1].matchAll(/"([^"]+)"|'([^']+)'/g)].map((item) => item[1] ?? item[2]);
}

function assertIncludesRequiredSeeds(label, configuredSeeds) {
  const missing = essentialSeeds.filter((name) => !configuredSeeds.includes(name));
  assert.deepEqual(missing, [], `${label} is missing essential system seeds`);
}

const systemSeedPaths = await source("supabase/config.toml");
for (const name of essentialSeeds) {
  assert.ok(
    systemSeedPaths.includes(`./seeds/01_system/${name}`),
    `Supabase automatic seeds are missing ${name}`,
  );
}

const seedRunners = [
  ["self-hosted reset and push", "scripts/db/apply-selfhosted-seeds.mjs", "const systemSeeds"],
  ["local clean rebuild", "scripts/db/db-rebuild-seeds.mjs", "const systemSeeds"],
  ["cloud seed runner", "scripts/db/apply-cloud-seeds.mjs", "const systemSeeds"],
  ["migration push runner", "scripts/db/push-local-admin-migrations.ps1", "$EssentialSystemSeeds"],
  ["customer installation", "scripts/db/apply-customer-system-seeds.ps1", "$SystemSeeds"],
  ["customer release payload", "scripts/release/export-customer-release.ps1", "$customerSeedNames"],
];

for (const [label, path, declaration] of seedRunners) {
  assertIncludesRequiredSeeds(label, declaredArray(await source(path), declaration));
}

const selfHostedRunner = await source("scripts/db/apply-selfhosted-seeds.mjs");
assert.ok(
  selfHostedRunner.includes('"14_currencies.sql"'),
  "The existing-database additions mode must reapply the essential currency catalog",
);
assert.ok(selfHostedRunner.includes('["all", "system", "local-additions"]'));
assert.ok(selfHostedRunner.includes('seedMode === "local-additions" ? [] : systemSeeds'));
assert.ok(selfHostedRunner.includes('seedMode === "system" ? [] : platformAdminSeeds'));
assert.ok(selfHostedRunner.includes('seedMode === "system" ? [] : localProductionSeeds'));

const migrationRunnerSeeds = declaredArray(
  await source("scripts/db/push-local-admin-migrations.ps1"),
  "$EssentialSystemSeeds",
);
assert.ok(migrationRunnerSeeds.includes("06_platform_admins.sql"));
assert.ok(
  !(await source("scripts/db/push-local-admin-migrations.ps1").then((text) =>
    text.includes("const platformAdminSeeds"),
  )),
);

const localPush = await source("scripts/db/push-local-production-migrations.ps1");
assert.ok(localPush.includes("-InitializeSystemSeedsOnFreshDatabase"));
assert.ok(localPush.includes("-ApplyLocalProductionSeedsOnFreshDatabase"));
assert.ok(!localPush.includes("-ApplySystemSeeds"));

const migrationRunner = await source("scripts/db/push-local-admin-migrations.ps1");
assert.match(migrationRunner, /\$isFreshDatabase -and \$InitializeSystemSeedsOnFreshDatabase/);
assert.match(migrationRunner, /system_seed_bootstrap/);
assert.ok(!migrationRunner.includes("ApplySystemSeeds"));

const cloudPush = await source("scripts/db/push-cloud.ps1");
assert.match(cloudPush, /\$isInitialSeedBootstrap -and \$seedBootstrapStatus -eq "none"/);
assert.match(cloudPush, /Invoke-CloudSeedRunner \$linkedRef "initial"/);
assert.match(cloudPush, /db push --db-url \$migrationDbUrl --yes/);
assert.match(cloudPush, /Use the arrow keys to choose Yes or No, then press Enter/);
assert.ok(!cloudPush.includes('"scripts/db/apply-cloud-seeds.mjs", $linkedRef)'));
const cloudSeedRunner = await source("scripts/db/apply-cloud-seeds.mjs");
assert.ok(cloudSeedRunner.includes('"status", "begin", "initial", "bucket-bootstrap"'));
assert.match(cloudSeedRunner, /status = 'complete'/);

const devUpdater = await source("scripts/release/update-development-customer.ps1");
assert.ok(!devUpdater.includes('"-ApplySystemSeeds"'));
assert.match(devUpdater, /No migrations are pending\./);
assert.match(devUpdater, /Use the arrow keys to choose Yes or No, then press Enter/);
const customerUpdater = await source("deploy/update-customer-images.ps1");
assert.ok(!customerUpdater.includes('"-ApplySystemSeeds"'));
assert.ok(!customerUpdater.includes("Refreshing essential customer system seeds"));
assert.match(customerUpdater, /No database migrations are pending\./);

console.log(`System seed coverage verified (${essentialSeeds.length} essential files).`);
