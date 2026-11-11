/**
 * الاتصال بقاعدة PostgreSQL — المرحلة 0 (ADR-004).
 *
 * المصدر الوحيد لاتصال pg في الخادم. الواجهة لا تلمس هذه الطبقة أبدًا.
 * لا تطبع أبداً بيانات الاتصال في السجلات أو الأخطاء.
 *
 * SUPABASE_DB_URL هو مصدر الاتصال الموحّد. تبقى SERVER_DATABASE_URL
 * كبديل صريح للاختبارات والأدوات التي تحتاج قاعدة مختلفة.
 */
import { Pool, type PoolClient } from "pg";

export type DbExecutor = Pool | PoolClient;

let _pool: Pool | undefined;

function resolveConnectionString(): string {
  const supabase = process.env.SUPABASE_DB_URL?.trim();
  if (supabase) return supabase;
  const explicit = process.env.SERVER_DATABASE_URL?.trim();
  if (explicit) return explicit;
  const host = process.env.SUPABASE_DB_HOST?.trim();
  if (host) {
    const port = process.env.SUPABASE_DB_PORT?.trim() || "5432";
    const name = process.env.SUPABASE_DB_NAME?.trim() || "postgres";
    const user = process.env.SUPABASE_DB_USER?.trim() || "postgres";
    const pass = process.env.SUPABASE_DB_PASSWORD ?? "";
    return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}/${name}`;
  }
  const target = process.env.SUPABASE_TARGET?.trim().toLowerCase();
  const isVercel = process.env.VERCEL === "1";
  if (target === "cloud" || isVercel) {
    throw new Error(
      "Cloud database connection is not configured. Set SUPABASE_DB_URL in the deployment environment.",
    );
  }
  if (target !== "docker") {
    throw new Error(
      "Database target is not configured. Set SUPABASE_TARGET=cloud with SUPABASE_DB_URL, or SUPABASE_TARGET=docker for local development.",
    );
  }

  // لا نستخدم localhost إلا عندما يكون Docker محدداً صراحةً.
  return "postgresql://postgres:postgres@127.0.0.1:5432/postgres";
}

export function getPool(): Pool {
  if (!_pool) {
    const isCloudRuntime =
      process.env.SUPABASE_TARGET?.trim().toLowerCase() === "cloud" || process.env.VERCEL === "1";
    _pool = new Pool({
      connectionString: resolveConnectionString(),
      // Vercel functions may create multiple warm instances; keep each local
      // pool small to limit concurrent direct database connections.
      max: isCloudRuntime ? 1 : 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      /*
       * اتصال TLS مع التحقق من الشهادة افتراضياً. يمكن تعطيل التحقق
       * الصارم عبر SUPABASE_DB_SSL_REJECT_UNAUTHORIZED=false للبيئات
       * التي تتدخل فيها سلسلة شهادات الشبكة (بروكسي/جدار حماية مؤسسي)
       * أو حيث لا يرسل الـ pooler الشهادة الوسيطة. TLS يبقى مفروضاً.
       */
      ...(isCloudRuntime
        ? {
            ssl: {
              rejectUnauthorized:
                process.env.SUPABASE_DB_SSL_REJECT_UNAUTHORIZED?.trim() !== "false",
            },
          }
        : {}),
      // لا نطبع أخطاء الاتصال مع connection string
      log: undefined,
    });
    _pool.on("error", (err) => {
      console.error("[server/db] pool error:", err.message);
    });
  }
  return _pool;
}

/** فحص صحة الاتصال — يعيد زمن الاستجابة بالملي ثانية. */
export async function pingDb(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    const pool = getPool();
    await pool.query("SELECT 1");
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - start, error: (err as Error).message };
  }
}

/** للاختبارات فقط: إغلاق الـ Pool. */
export async function closePool(): Promise<void> {
  if (_pool) {
    await _pool.end();
    _pool = undefined;
  }
}
