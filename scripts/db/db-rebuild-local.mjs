/**
 * Full clean rebuild of the LOCAL DOCKER PRODUCTION database.
 *
 * يدمج كل خطوات إعادة بناء قاعدة Docker المحلية في سكربت واحد مُصحّح:
 *   1. نسخة احتياطية (اختياري: --no-backup لتخطيها)
 *   2. إعادة إنشاء مجلد بيانات PostgreSQL من الصفر (قاعدة فارغة تمامًا)
 *   3. تهيئة مخططات Supabase الأساسية (auth, storage, extensions, ...) وترحيلات GoTrue/Storage المدمجة في صورة قاعدة البيانات
 *   4. استكمال الأعمدة/الجداول التي لا توفرها صورة db (auth.users الممتدة + auth.identities + storage)
 *   5. تطبيق ترحيلات التطبيق supabase/migrations (0..N) وتسجيلها في supabase_migrations
 *   6. تطبيق بذور النظام: 01_system + 06_platform_admins + 05_local_production
 *
 * الاستخدام (PowerShell):
 *   $env:CONFIRM_REBUILD = "REBUILD DATABASE"; npm run db:rebuild
 *   أو بدون نسخة احتياطية:
 *   $env:CONFIRM_REBUILD = "REBUILD DATABASE"; $env:SKIP_BACKUP="1"; npm run db:rebuild
 *
 * الحماية: الأمر لن يعمل أبدا بدون CONFIRM_REBUILD=REBUILD DATABASE.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, rmSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(process.cwd());
const STACK = join(REPO, "deploy/supabase-stack");
const MIGRATIONS = join(REPO, "supabase/migrations");
const DB_VOLUME = join(STACK, "volumes/db/data");
const DB_CONTAINER = "supabase-db";
const COMPOSE_ARGS = [
  "--project-name",
  "supabase",
  "--env-file",
  join(STACK, ".env"),
  "-f",
  join(STACK, "docker-compose.yml"),
  "-f",
  join(STACK, "docker-compose.local-production.override.yaml"),
];

function envValue(file, name) {
  const line = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(name + "="));
  if (!line) throw new Error(`Missing ${name} in ${file}`);
  return line.slice(name.length + 1).trim();
}

function docker(...args) {
  const r = spawnSync("docker", args, { encoding: "utf8", shell: false });
  if (r.status !== 0) throw new Error(`docker ${args[0]} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

// ملاحظة حرجة: صورة supabase/postgres تشغّل خادمًا مؤقتًا أثناء التهيئة (initdb + migrate.sh)
// ثم توقفه وتشغّل الخادم النهائي. أي اتصال يقع داخل تلك النافذة يُطبّق SQL على القاعدة أثناء
// تهيئتها فيُفشل migrate.sh ويترك قاعدة نصف مهيأة. لذلك نتحقق من انتهاء التهيئة أولًا.
function containerLogs() {
  const r = spawnSync("docker", ["logs", DB_CONTAINER], { encoding: "utf8" });
  return (r.stdout || "") + (r.stderr || "");
}

function waitForInitComplete() {
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    const logs = containerLogs();
    if (/\berror\b/i.test(logs) && /migrate\.sh|initdb|init-scripts/i.test(logs)) {
      const detail = logs
        .split(/\r?\n/)
        .filter((l) => /error|FATAL/i.test(l))
        .slice(-8)
        .join("\n");
      throw new Error(
        "PostgreSQL image bootstrap failed; the data volume is half-initialized.\n" +
          "Delete deploy/supabase-stack/volumes/db/data and re-run.\n" +
          detail,
      );
    }
    if (/init process complete; ready for start up/i.test(logs)) return;
    // حاوية أُعيد تشغيلها على مجلد بيانات مهيأ مسبقًا (لا تهيئة هذه المرة)
    if (/Skipping initialization/i.test(logs)) return;
    spawnSync("powershell", ["-NoProfile", "-Command", "Start-Sleep -Seconds 2"], {
      encoding: "utf8",
    });
  }
  throw new Error("PostgreSQL image bootstrap did not finish within 10 minutes.");
}

function psql(sql, user = "supabase_admin") {
  return docker(
    "exec",
    "-e",
    "PGHOST=127.0.0.1",
    DB_CONTAINER,
    "psql",
    "-U",
    user,
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-Atqc",
    sql,
  );
}

// أوامر psql لأي ملف: نثبّت PGhost على TCP حتى لا يعتمد الاتصال على مقبس
// /var/run/postgresql الذي يستخدمه الخادم المؤقت أثناء تهيئة الصورة.
function psqlArgs(user = "supabase_admin") {
  return [
    "exec",
    "-e",
    "PGHOST=127.0.0.1",
    DB_CONTAINER,
    "psql",
    "-U",
    user,
    "-d",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
  ];
}

function psqlFile(localPath) {
  const remote = "/tmp/rebuild-" + Math.random().toString(36).slice(2) + ".sql";
  docker("cp", localPath, `${DB_CONTAINER}:${remote}`);
  const r = spawnSync("docker", [...psqlArgs(), "--quiet", "-f", remote], { encoding: "utf8" });
  docker("exec", DB_CONTAINER, "rm", "-f", remote);
  const output = (r.stdout || "") + (r.stderr || "");
  const errors = output
    .split("\n")
    .filter((l) => /\berror\b|\bFATAL\b/i.test(l) && !/NOTICE/i.test(l));
  if (r.status !== 0 || errors.length) {
    throw new Error(`psql ${localPath} failed:\n${errors.join("\n") || output.slice(-1500)}`);
  }
  return r.stdout;
}

// ─── الحماية ──────────────────────────────────────────────────────────────────
if (process.env.CONFIRM_REBUILD !== "REBUILD DATABASE") {
  console.error("\n✋ هذا الأمر يعيد بناء قاعدة Docker المحلية بالكامل ويحذف كل بياناتها.");
  console.error("للتأكيد:  $env:CONFIRM_REBUILD = 'REBUILD DATABASE'; npm run db:rebuild\n");
  process.exit(1);
}
const appEnv = join(REPO, "deploy/.env.local-production");
if (!existsSync(appEnv) || !existsSync(join(STACK, ".env"))) {
  throw new Error("Local production env files missing; refusing to run.");
}
if (envValue(appEnv, "SUPABASE_TARGET") !== "docker") {
  throw new Error(
    "Refusing rebuild: deploy/.env.local-production is not the isolated docker target.",
  );
}

// ─── 1) نسخة احتياطية ─────────────────────────────────────────────────────────
if (process.env.SKIP_BACKUP !== "1") {
  console.log("[1/6] Backup before rebuild...");
  const r = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(REPO, "scripts/backup/backup-local-production.ps1"),
    ],
    { stdio: "inherit", shell: false },
  );
  if (r.status !== 0) throw new Error("Backup failed; rebuild aborted.");
} else {
  console.log("[1/6] Backup skipped (SKIP_BACKUP=1).");
}

// ─── 2) إعادة إنشاء قاعدة فارغة ───────────────────────────────────────────────
console.log("[2/6] Stopping stack and recreating an empty database volume...");
docker("compose", ...COMPOSE_ARGS, "stop");
docker("compose", ...COMPOSE_ARGS, "rm", "-f", "db");
rmSync(DB_VOLUME, { recursive: true, force: true });
mkdirSync(DB_VOLUME, { recursive: true });
docker("compose", ...COMPOSE_ARGS, "up", "-d", "db");

// 1) انتظر انتهاء تهيئة الصورة نفسها (initdb + migrate.sh). لا تتصل قبل ذلك أبدًا.
console.log("      waiting for the PostgreSQL image bootstrap to finish...");
waitForInitComplete();

// 2) ثم انتظر جاهزية PostgreSQL الفعلي عبر TCP (يتجاوز الخادم المؤقت ويتحقق من المصادقة)
let ready = false;
for (let i = 0; i < 60; i++) {
  try {
    psql("SELECT 1");
    ready = true;
    break;
  } catch {
    spawnSync("powershell", ["-NoProfile", "-Command", "Start-Sleep -Seconds 2"], {
      encoding: "utf8",
    });
  }
}
if (!ready) throw new Error("PostgreSQL did not become ready after volume recreation.");

// 3) تأكد أن الأدوار النظامية تستطيع الاتصال بكلمات المرور الخاصة بها
const socketUserCheck = docker(
  "exec",
  DB_CONTAINER,
  "psql",
  "-U",
  "supabase_admin",
  "-d",
  "postgres",
  "-Atqc",
  "SELECT count(*) FROM pg_authid WHERE rolname IN ('authenticator','supabase_auth_admin','supabase_storage_admin') AND rolpassword IS NOT NULL",
).trim();
if (socketUserCheck !== "3") {
  throw new Error(
    "PostgreSQL bootstrap did not set service role passwords; the volume is half-initialized. Delete deploy/supabase-stack/volumes/db/data and re-run.",
  );
}

// ─── 3) مخططات Supabase الأساسية + ترقيع ما لا توفره الصورة ────────────────
console.log("[3/5] Completing extended auth/storage objects the image does not provide...");
psqlFile(join(REPO, "scripts/db/db-rebuild-patches.sql"));

// ─── 4) ترحيلات التطبيق ───────────────────────────────────────────────────────
console.log("[4/5] Applying application migrations...");
// سجل الترحيلات قد لا توفره صورة db — ننشئه قبل تطبيق أي ترحيل
psql(
  "CREATE SCHEMA IF NOT EXISTS supabase_migrations; CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text NOT NULL PRIMARY KEY, statements text[], name text NOT NULL); ALTER TABLE supabase_migrations.schema_migrations OWNER TO supabase_admin",
);
// مسح شامل لمخطط public قبل الترحيلات — يضمن أن كل جولة تبدأ من صفحة بيضاء
// (مخلفات جولة فاشلة لا تفسد الترحيلات غير الـ idempotent مثل 001 و 002)
psqlFile(join(REPO, "scripts/db/db-rebuild-clean-public.sql"));
// بدء الدلاء المطلوبة مبكراً: ترحيل 20261216000001 يتحقق من وجود دلو
// tenant-backups قبل أن يحين موعد بذور النظام (13_storage_buckets).
// البذرة idempotent ولا تلمس مخطط public؛ تتطلب فقط storage.buckets المتوفر في صورة db.
psqlFile(join(REPO, "supabase/seeds/01_system/13_storage_buckets.sql"));
const migFiles = readdirSync(MIGRATIONS)
  .filter((f) => /^\d+_/.test(f))
  .sort();
for (const f of migFiles) {
  const ver = f.match(/^(\d+)_/)[1];
  const remote = "/tmp/mig-" + f;
  docker("cp", join(MIGRATIONS, f), `${DB_CONTAINER}:${remote}`);
  const r = spawnSync("docker", [...psqlArgs(), "--quiet", "-f", remote], { encoding: "utf8" });
  docker("exec", DB_CONTAINER, "rm", "-f", remote);
  if (r.status !== 0) {
    const output = (r.stdout || "") + (r.stderr || "");
    const errors = output
      .split("\n")
      .filter((l) => /\berror\b|\bFATAL\b/i.test(l))
      .join("\n");
    throw new Error(`Migration ${f} failed:\n${errors || output.slice(-2000)}`);
  }
  psql(
    `INSERT INTO supabase_migrations.schema_migrations(version, statements, name) VALUES ('${ver}', '{}', '${f.replace(/'/g, "''")}') ON CONFLICT DO NOTHING`,
  );
  console.log(`   applied ${f}`);
}

// ─── 5) بذور النظام ───────────────────────────────────────────────────────────
console.log("[5/5] Applying system seeds...");
const seedScript = join(REPO, "scripts/db/db-rebuild-seeds.mjs");
const r = spawnSync(process.execPath, [seedScript], {
  stdio: "inherit",
  env: {
    ...process.env,
    SUPABASE_DB_URL: "postgresql://supabase_admin@127.0.0.1:5433/postgres?sslmode=disable",
    PGPASSWORD: envValue(join(STACK, ".env"), "POSTGRES_PASSWORD"),
  },
});
if (r.status !== 0) throw new Error("Seeds failed.");

// ─── تحقق نهائي ───────────────────────────────────────────────────────────────
const checks = [
  ["migrations", "SELECT count(*) FROM supabase_migrations.schema_migrations"],
  ["auth users", "SELECT count(*) FROM auth.users"],
  ["platform admins", "SELECT count(*) FROM public.platform_admins"],
  ["store roles", "SELECT count(*) FROM public.user_roles"],
  ["products", "SELECT count(*) FROM public.products"],
  ["demo sales invoices", "SELECT count(*) FROM public.sales_invoices"],
];
console.log("\n─── Verification ───");
for (const [label, sql] of checks) {
  let out;
  try {
    out = psql(sql);
  } catch (e) {
    out = "(table missing: " + e.message.split("\n")[0] + ")";
  }
  console.log(`  ${label}: ${out}`);
}
console.log(
  "\n✅ Database rebuilt clean from scratch. Create the first owner with: npm run db:selfhosted:owner:local",
);
