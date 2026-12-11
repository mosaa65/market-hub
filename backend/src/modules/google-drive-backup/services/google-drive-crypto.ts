import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  pbkdf2Sync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export interface BackupCategorySummary {
  core: number;
  productsAndStock: number;
  salesAndPurchases: number;
  financeAndLedgers: number;
  millingModule: number;
  expenseModule: number;
  systemAndAudit: number;
  totalRecords: number;
  totalTables: number;
}

export interface VortexBackupHeader {
  backup_id: string;
  tenant_id: string;
  schema_version: string;
  engine_version: string;
  key_version: string;
  created_at: string;
  created_by?: string;
  created_by_email?: string;
  backup_type: string;
  storage_type: string;
  file_size_bytes: number;
  auth_tag: string;
  checksum_sha256: string;
  status: string;
  tables_summary: Record<string, number>;
  server_dynamic?: boolean;
}

export interface VortexBackupPackage {
  header: VortexBackupHeader;
  payload_encrypted: string;
  iv: string;
}

export interface VortexBackupDecryptedPayload {
  metadata: VortexBackupHeader;
  tables: Record<string, unknown[]>;
}

export interface OAuthStatePayload {
  userId: string;
  origin: string;
  redirectUri?: string;
  nonce: string;
  exp: number;
}

export const BACKUP_SCHEMA_VERSION = "2026.12.11.1";
export const BACKUP_ENGINE_VERSION = "v3.0.0-gdrive";
export const SERVER_KEY_VERSION = "server-v2";

function resolveMasterSecret(): string {
  const candidates = [
    process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY,
    process.env.BACKUP_ENCRYPTION_KEY_BASE64,
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SERVER_DATABASE_URL,
    process.env.SUPABASE_DB_PASSWORD,
  ];
  for (const candidate of candidates) {
    if (candidate && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  throw new Error(
    "Missing server encryption secret. Set GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY or SUPABASE_SECRET_KEY.",
  );
}

function deriveAesKey(purpose: string): Buffer {
  return createHash("sha256").update(`vortex:${purpose}:${resolveMasterSecret()}`).digest();
}

export function encryptSecretText(plaintext: string): string {
  const key = deriveAesKey("oauth-token");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecretText(encoded: string): string {
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted token format");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = deriveAesKey("oauth-token");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function signOAuthState(payload: OAuthStatePayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const hmacKey = deriveAesKey("oauth-state");
  const sig = createHmac("sha256", hmacKey).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyOAuthState(token: string): OAuthStatePayload {
  const dot = token.indexOf(".");
  if (dot <= 0) {
    throw new Error("رمز حالة الربط (OAuth state) غير صالح.");
  }
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const hmacKey = deriveAesKey("oauth-state");
  const expectedSig = createHmac("sha256", hmacKey).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new Error("تعذر التحقق من توقيع جلسة الربط (CSRF check failed).");
  }
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as OAuthStatePayload;
  if (!payload.userId || !payload.exp || Date.now() > payload.exp) {
    throw new Error("انتهت صلاحية جلسة الربط مع Google Drive، يرجى المحاولة مرة أخرى.");
  }
  return payload;
}

export function computeSha256Base64(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("base64");
}

export function encryptBackupPackage(
  payload: VortexBackupDecryptedPayload,
  passphraseOverride?: string,
): { fileContent: string; fileName: string; sizeBytes: number; checksumSha256: string } {
  const jsonString = JSON.stringify(payload);
  const checksum = computeSha256Base64(jsonString);

  const secret = passphraseOverride || resolveMasterSecret();
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(secret, salt, 100_000, 32, "sha256");

  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(jsonString, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const combined = Buffer.concat([salt, ciphertext, authTag]);
  const ciphertextBase64 = combined.toString("base64");

  const pkg: VortexBackupPackage = {
    header: {
      ...payload.metadata,
      auth_tag: checksum.substring(0, 32),
      checksum_sha256: checksum,
      file_size_bytes: ciphertextBase64.length,
    },
    payload_encrypted: ciphertextBase64,
    iv: iv.toString("base64"),
  };

  const fileContent = JSON.stringify(pkg);
  const now = new Date();
  const datePart = now.toISOString().slice(0, 10).replace(/-/g, "");
  const timePart = now.toISOString().slice(11, 19).replace(/:/g, "");
  const fileName = `vortex_gdrive_backup_${datePart}_${timePart}.vortexbak`;

  return {
    fileContent,
    fileName,
    sizeBytes: Buffer.byteLength(fileContent, "utf8"),
    checksumSha256: checksum,
  };
}

export function decryptBackupPackage(
  fileContent: string,
  passphraseOverride?: string,
): {
  header: VortexBackupHeader;
  payload: VortexBackupDecryptedPayload;
  categoryStats: BackupCategorySummary;
  warnings: string[];
} {
  let parsed: VortexBackupPackage;
  try {
    parsed = JSON.parse(fileContent) as VortexBackupPackage;
  } catch {
    throw new Error("ملف النسخة الاحتياطية غير صالح (ليس بصيغة JSON مطابقة).");
  }

  if (!parsed?.header || !parsed?.payload_encrypted || !parsed?.iv) {
    throw new Error("هيكل ملف النسخة الاحتياطية ناقص (الترويسة أو المحتوى المشفّر مفقود).");
  }

  const combined = Buffer.from(parsed.payload_encrypted, "base64");
  const iv = Buffer.from(parsed.iv, "base64");
  if (combined.length < 32 || iv.length !== 12) {
    throw new Error("بيانات التشفير داخل الملف تالفة أو غير مكتملة.");
  }

  const salt = combined.subarray(0, 16);
  const authTag = combined.subarray(combined.length - 16);
  const ciphertext = combined.subarray(16, combined.length - 16);

  const secretsToTry: string[] = [];
  if (passphraseOverride && passphraseOverride.trim()) {
    secretsToTry.push(passphraseOverride.trim());
  }
  try {
    secretsToTry.push(resolveMasterSecret());
  } catch {
    // ignore if no server secret when passphrase provided
  }

  let decryptedText: string | null = null;
  for (const candidate of secretsToTry) {
    try {
      const key = pbkdf2Sync(candidate, salt, 100_000, 32, "sha256");
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(authTag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      decryptedText = plain.toString("utf8");
      break;
    } catch {
      // try next secret
    }
  }

  if (decryptedText === null) {
    throw new Error(
      "تعذر فك تشفير ملف النسخة الاحتياطية (مفتاح التشفير أو كلمة المرور غير مطابقة).",
    );
  }

  const warnings: string[] = [];
  if (parsed.header.checksum_sha256) {
    const actualChecksum = computeSha256Base64(decryptedText);
    if (actualChecksum !== parsed.header.checksum_sha256) {
      throw new Error("فشل التحقق من سلامة البيانات (SHA-256 checksum mismatch).");
    }
  }

  let payload: VortexBackupDecryptedPayload;
  try {
    payload = JSON.parse(decryptedText) as VortexBackupDecryptedPayload;
  } catch {
    throw new Error("البيانات المفكوكة لا تحتوي على بنية جداول صالحة.");
  }

  if (!payload?.tables || typeof payload.tables !== "object") {
    throw new Error("النسخة الاحتياطية لا تحتوي على كائن الجداول (tables).");
  }

  if (parsed.header.schema_version && parsed.header.schema_version !== BACKUP_SCHEMA_VERSION) {
    warnings.push(
      `إصدار مخطط النسخة (${parsed.header.schema_version}) يختلف عن الإصدار الحالي (${BACKUP_SCHEMA_VERSION}) — سيتم استعادة الأعمدة المتوافقة فقط.`,
    );
  }

  const categoryStats = calculateCategoryStats(payload.tables);
  return {
    header: parsed.header,
    payload,
    categoryStats,
    warnings,
  };
}

export function calculateCategoryStats(tables: Record<string, unknown[]>): BackupCategorySummary {
  const count = (name: string) => (Array.isArray(tables[name]) ? tables[name].length : 0);

  const core =
    count("company_settings") +
    count("warehouses") +
    count("categories") +
    count("brands") +
    count("units") +
    count("profiles") +
    count("user_roles");

  const productsAndStock =
    count("products") +
    count("product_batches") +
    count("inventory") +
    count("product_shelves") +
    count("pos_services");

  const salesAndPurchases =
    count("sales_invoices") +
    count("sales_invoice_items") +
    count("sales_returns") +
    count("sales_return_items") +
    count("purchase_invoices") +
    count("purchase_invoice_items") +
    count("purchase_returns") +
    count("purchase_return_items") +
    count("stock_movements") +
    count("stock_transfers") +
    count("stock_transfer_items");

  const financeAndLedgers =
    count("customers") +
    count("suppliers") +
    count("customer_payments") +
    count("customer_payment_splits") +
    count("customer_ledger") +
    count("supplier_payments") +
    count("treasury_vouchers") +
    count("journal_entries") +
    count("journal_lines") +
    count("loyalty_transactions");

  const millingModule = count("custody_ledger") + count("milling_jobs");

  const expenseModule =
    count("expenses") +
    count("expense_categories") +
    count("expense_approvals") +
    count("expense_attachments");

  const totalTables = Object.keys(tables).filter((k) => Array.isArray(tables[k])).length;
  const totalRecords = Object.values(tables).reduce(
    (sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0),
    0,
  );
  const categorized =
    core + productsAndStock + salesAndPurchases + financeAndLedgers + millingModule + expenseModule;
  const systemAndAudit = Math.max(0, totalRecords - categorized);

  return {
    core,
    productsAndStock,
    salesAndPurchases,
    financeAndLedgers,
    millingModule,
    expenseModule,
    systemAndAudit,
    totalRecords,
    totalTables,
  };
}
