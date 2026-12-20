import { randomBytes, randomUUID, createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const stackDirectory = process.env.VORTEX_STACK_DIRECTORY || "/stack";
const deployDirectory = process.env.VORTEX_DEPLOY_DIRECTORY || "/deploy";
const dataDirectory = process.env.VORTEX_DATA_DIR;
const releaseTag = process.env.VORTEX_RELEASE;
const stackEnvPath = join(stackDirectory, ".env");
const appEnvPath = join(deployDirectory, ".env.local-production");

if (!dataDirectory || !releaseTag) {
  throw new Error("The release tag and persistent data directory are required.");
}
for (const path of [stackEnvPath, appEnvPath]) {
  try {
    await readFile(path);
    throw new Error("Refusing to overwrite an existing customer environment file.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function setEnvValue(lines, key, value) {
  const prefix = `${key}=`;
  const matches = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].startsWith(prefix)) matches.push(index);
  }
  if (matches.length > 1) throw new Error(`Duplicate ${key} setting in the Supabase template.`);
  if (matches.length === 1) lines[matches[0]] = `${prefix}${value}`;
  else lines.push(`${prefix}${value}`);
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

const jwtSecret = randomBytes(30).toString("base64");
const nowSeconds = Math.floor(Date.now() / 1000);
const expiresAt = nowSeconds + 5 * 365 * 24 * 60 * 60;
const jwtHeader = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
function signLegacyJwt(role) {
  const payload = base64url(JSON.stringify({ role, iss: "supabase", iat: nowSeconds, exp: expiresAt }));
  const content = `${jwtHeader}.${payload}`;
  const signature = createHmac("sha256", jwtSecret).update(content).digest("base64url");
  return `${content}.${signature}`;
}

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const privateJwk = privateKey.export({ format: "jwk" });
const keyId = randomUUID();
const symmetricJwk = { kty: "oct", k: Buffer.from(jwtSecret).toString("base64url"), alg: "HS256" };
const privateJwks = [
  {
    kty: "EC", kid: keyId, use: "sig", key_ops: ["sign", "verify"], alg: "ES256", ext: true,
    crv: privateJwk.crv, x: privateJwk.x, y: privateJwk.y, d: privateJwk.d,
  },
  symmetricJwk,
];
const publicJwks = [
  {
    kty: "EC", kid: keyId, use: "sig", key_ops: ["verify"], alg: "ES256", ext: true,
    crv: privateJwk.crv, x: privateJwk.x, y: privateJwk.y,
  },
  symmetricJwk,
];
function signAsymmetricJwt(role) {
  const header = base64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid: keyId }));
  const payload = base64url(JSON.stringify({ role, iss: "supabase", iat: nowSeconds, exp: expiresAt }));
  const content = `${header}.${payload}`;
  const signature = sign("SHA256", Buffer.from(content), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `${content}.${signature}`;
}

function opaqueKey(prefix) {
  const random = randomBytes(17).toString("base64url").slice(0, 22);
  const intermediate = `${prefix}${random}`;
  const checksum = createHash("sha256")
    .update(`supabase-self-hosted|${intermediate}`)
    .digest("base64url")
    .slice(0, 8);
  return `${intermediate}_${checksum}`;
}

const publishableKey = opaqueKey("sb_publishable_");
const secretKey = opaqueKey("sb_secret_");
const postgresPassword = randomBytes(16).toString("hex");
const dashboardPassword = randomBytes(24).toString("hex");
const normalizedDataDirectory = dataDirectory.replaceAll("\\", "/").replace(/\/$/, "");
const supabaseValues = {
  JWT_SECRET: jwtSecret,
  ANON_KEY: signLegacyJwt("anon"),
  SERVICE_ROLE_KEY: signLegacyJwt("service_role"),
  SECRET_KEY_BASE: randomBytes(48).toString("base64"),
  REALTIME_DB_ENC_KEY: randomBytes(8).toString("hex"),
  VAULT_ENC_KEY: randomBytes(16).toString("hex"),
  PG_META_CRYPTO_KEY: randomBytes(24).toString("base64"),
  LOGFLARE_PUBLIC_ACCESS_TOKEN: randomBytes(24).toString("base64"),
  LOGFLARE_PRIVATE_ACCESS_TOKEN: randomBytes(24).toString("base64"),
  S3_PROTOCOL_ACCESS_KEY_ID: randomBytes(16).toString("hex"),
  S3_PROTOCOL_ACCESS_KEY_SECRET: randomBytes(32).toString("hex"),
  MINIO_ROOT_PASSWORD: randomBytes(16).toString("hex"),
  POSTGRES_PASSWORD: postgresPassword,
  DASHBOARD_PASSWORD: dashboardPassword,
  SUPABASE_PUBLISHABLE_KEY: publishableKey,
  SUPABASE_SECRET_KEY: secretKey,
  ANON_KEY_ASYMMETRIC: signAsymmetricJwt("anon"),
  SERVICE_ROLE_KEY_ASYMMETRIC: signAsymmetricJwt("service_role"),
  JWT_KEYS: JSON.stringify(privateJwks),
  JWT_JWKS: JSON.stringify({ keys: publicJwks }),
  SUPABASE_PUBLIC_URL: "http://localhost:8000",
  API_EXTERNAL_URL: "http://localhost:8000/auth/v1",
  SITE_URL: "http://localhost:3000",
  ADDITIONAL_REDIRECT_URLS: "http://localhost:3000/**",
  DISABLE_SIGNUP: "true",
  ENABLE_EMAIL_SIGNUP: "true",
  SMTP_ADMIN_EMAIL: "",
  SMTP_HOST: "",
  SMTP_PORT: "1025",
  SMTP_USER: "",
  SMTP_PASS: "",
  SMTP_SENDER_NAME: "Vortex ERP",
  ENABLE_PHONE_SIGNUP: "true",
  ENABLE_EMAIL_AUTOCONFIRM: "false",
  ENABLE_PHONE_AUTOCONFIRM: "false",
  ENABLE_ANONYMOUS_USERS: "false",
  OPENAI_API_KEY: "",
  GOOGLE_PROJECT_ID: "",
  GOOGLE_PROJECT_NUMBER: "",
  CERTBOT_EMAIL: "",
  VORTEX_DATA_DIR: normalizedDataDirectory,
};

const template = await readFile(join(stackDirectory, ".env.example"), "utf8");
const stackLines = template.replace(/^\uFEFF/, "").split(/\r?\n/);
for (const [key, value] of Object.entries(supabaseValues)) setEnvValue(stackLines, key, value);
const sectionHeadings = new Map([
  ["COMPOSE_FILE", "إعدادات Compose"],
  ["POSTGRES_PASSWORD", "كلمات المرور والمفاتيح"],
  ["SUPABASE_PUBLIC_URL", "عناوين Supabase"],
  ["POSTGRES_HOST", "قاعدة البيانات"],
  ["POOLER_PROXY_PORT_TRANSACTION", "مجمع اتصالات قاعدة البيانات"],
  ["STUDIO_DEFAULT_ORGANIZATION", "لوحة Supabase"],
  ["SITE_URL", "تسجيل الدخول والبريد"],
  ["SMTP_ADMIN_EMAIL", "إعداد البريد؛ أضف مزود SMTP حقيقيًا قبل إرسال رسائل العملاء"],
  ["ENABLE_PHONE_SIGNUP", "إعدادات الهاتف"],
  ["GLOBAL_S3_BUCKET", "التخزين المحلي"],
  ["FUNCTIONS_VERIFY_JWT", "الوظائف الطرفية"],
  ["PGRST_DB_SCHEMAS", "واجهة REST"],
  ["GOOGLE_PROJECT_ID", "تحليلات اختيارية"],
  ["API_GW_HTTP_PORT", "بوابة API"],
  ["IMGPROXY_AUTO_WEBP", "معالجة الصور"],
  ["PROXY_DOMAIN", "إعداد HTTPS اختياري"],
]);
const localizedStackLines = [
  "# إعداد Supabase الخاص بتثبيت Vortex على هذا الجهاز.",
  "# لا ترفع هذا الملف أو مفاتيحه إلى Git. التسجيل العام مغلق افتراضيًا.",
  "",
];
let previousWasBlank = false;
for (const line of stackLines) {
  if (!line.trim() || line.trimStart().startsWith("#")) {
    if (!previousWasBlank && localizedStackLines.at(-1) !== "") localizedStackLines.push("");
    previousWasBlank = true;
    continue;
  }
  const key = line.slice(0, line.indexOf("="));
  const heading = sectionHeadings.get(key);
  if (heading) {
    if (localizedStackLines.at(-1) !== "") localizedStackLines.push("");
    localizedStackLines.push(`# ${heading}`);
  }
  localizedStackLines.push(line);
  previousWasBlank = false;
}
const stackContent = `${localizedStackLines.join("\n").replace(/\n+$/, "")}\n`;

const appContent = [
  "# ملف Docker خاص بتثبيت Vortex. يحتوي مفاتيح سرية ولا يُحفظ في Git.",
  "# تُترك BACKUP_DATABASE_URL فارغة لاستخدام SERVER_DATABASE_URL للنسخ.",
  "",
  "# إصدار الصور وعنوان واجهة Supabase العام.",
  `VORTEX_RELEASE=${releaseTag}`,
  "VITE_SUPABASE_TARGET=docker",
  "VITE_SUPABASE_URL=http://localhost:8000",
  `VITE_SUPABASE_PUBLISHABLE_KEY=${publishableKey}`,
  "",
  "# إعدادات الخادم؛ SUPABASE_SECRET_KEY لا يصل إلى الواجهة أو معاملات بناء الصورة.",
  "SUPABASE_TARGET=docker",
  "SUPABASE_URL=http://api-gw:8000",
  `SUPABASE_PUBLISHABLE_KEY=${publishableKey}`,
  `SUPABASE_SECRET_KEY=${secretKey}`,
  `SERVER_DATABASE_URL=postgresql://postgres:${postgresPassword}@supabase-db:5432/postgres?sslmode=disable`,
  `RESTORE_ADMIN_DATABASE_URL=postgresql://postgres:${postgresPassword}@supabase-db:5432/postgres?sslmode=disable`,
  "",
  "# النسخ والاستعادة؛ يمكن إضافة مزود Google Drive لاحقًا.",
  "BACKUP_DATABASE_URL=",
  `BACKUP_ENCRYPTION_KEY_BASE64=${randomBytes(32).toString("base64")}`,
  `BACKUP_HOST_PATH=${normalizedDataDirectory}/backups`,
  "BACKUP_DESTINATION=filesystem",
  "BACKUP_FREQUENCY=daily",
  "BACKUP_EXECUTION_TIME=00:00",
  "BACKUP_TIMEZONE=Asia/Aden",
  "BACKUP_RETENTION_COUNT=all",
  "BACKUP_STORAGE_BUCKET=tenant-backups",
  "BACKUP_STORAGE_PREFIX=system/",
  "RESTORE_STAGING_DB_NAME=vortex_restore_staging",
  "RESTORE_STAGING_STORAGE_BUCKET=vortex-restore-staging",
  "RESTORE_ALLOW_PRODUCTION=false",
  "",
  "# عناوين محلية؛ غيّرها إذا كان التطبيق سيُفتح عبر اسم مضيف أو نطاق.",
  "APP_DOMAIN=app.localhost",
  "SUPABASE_DOMAIN=api.localhost",
  "",
  "# تكامل Google Drive اختياري، ويُترك معطّلًا حاليًا.",
  "GOOGLE_DRIVE_CLIENT_ID=",
  "GOOGLE_DRIVE_CLIENT_SECRET=",
  "GOOGLE_DRIVE_REDIRECT_URI=",
  "GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY=",
  "",
].join("\n");

await writeFile(stackEnvPath, stackContent, { encoding: "utf8", mode: 0o600, flag: "wx" });
try {
  await writeFile(appEnvPath, appContent, { encoding: "utf8", mode: 0o600, flag: "wx" });
} catch (error) {
  if (error.code !== "EEXIST") await rm(appEnvPath, { force: true });
  await rm(stackEnvPath, { force: true });
  throw new Error("Supabase keys were generated, but the application environment was not written.", { cause: error });
}

console.log("Generated unique Supabase and application environment files. Secret values were not printed.");
