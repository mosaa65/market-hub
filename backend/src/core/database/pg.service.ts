import { Injectable, OnModuleDestroy, Logger } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";

export type DbExecutor = Pool | PoolClient;

@Injectable()
export class PgService implements OnModuleDestroy {
  private readonly logger = new Logger(PgService.name);
  private pool: Pool | null = null;
  private configError: string | null = null;

  constructor() {
    this.pool = this.createPool();
    this.pool?.on("error", (err) => {
      this.logger.error(`PostgreSQL pool error: ${err.message}`, err.stack);
    });
  }

  private resolveConnectionString(): string {
    const candidates = [
      process.env.SUPABASE_DB_URL?.trim(),
      process.env.SERVER_DATABASE_URL?.trim(),
      process.env.POSTGRES_URL?.trim(),
      process.env.DATABASE_URL?.trim(),
    ];
    for (const candidate of candidates) {
      if (candidate) return candidate;
    }

    const host = process.env.SUPABASE_DB_HOST?.trim();
    if (host) {
      const port = process.env.SUPABASE_DB_PORT?.trim() || "5432";
      const name = process.env.SUPABASE_DB_NAME?.trim() || "postgres";
      const user = process.env.SUPABASE_DB_USER?.trim() || "postgres";
      const pass = process.env.SUPABASE_DB_PASSWORD ?? "";
      return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}/${name}`;
    }

    const target = process.env.SUPABASE_TARGET?.trim().toLowerCase();
    if (target === "cloud" || process.env.VERCEL) {
      throw new Error(
        "Cloud database connection is not configured. Set SUPABASE_DB_URL (or DATABASE_URL) in the Vercel project environment variables.",
      );
    }

    // Default local production or development postgres
    return "postgresql://postgres:bbb1750d085fc3323699002b7a61d4a3@127.0.0.1:5433/postgres";
  }

  private createPool(): Pool | null {
    let connectionString: string;
    try {
      connectionString = this.resolveConnectionString();
    } catch (err) {
      this.configError = (err as Error).message;
      this.logger.error(this.configError);
      return null;
    }

    const isServerless = Boolean(process.env.VERCEL);
    const isCloudRuntime = process.env.SUPABASE_TARGET?.trim().toLowerCase() === "cloud";
    const isLocalHost = /@(127\.0\.0\.1|localhost)(:|\/|$)/i.test(connectionString);
    const useSsl =
      process.env.SUPABASE_DB_SSL?.trim().toLowerCase() !== "false" &&
      !isLocalHost &&
      (isCloudRuntime ||
        isServerless ||
        /supabase\.(co|com)|sslmode=require/i.test(connectionString));

    return new Pool({
      connectionString,
      max: isServerless ? 3 : isCloudRuntime ? 10 : 25,
      idleTimeoutMillis: isServerless ? 10_000 : 30_000,
      connectionTimeoutMillis: 10_000,
      ...(useSsl
        ? {
            ssl: {
              rejectUnauthorized:
                process.env.SUPABASE_DB_SSL_REJECT_UNAUTHORIZED?.trim() === "true",
            },
          }
        : {}),
    });
  }

  getPool(): Pool {
    if (!this.pool) {
      throw new Error(this.configError || "Database pool is not initialized.");
    }
    return this.pool;
  }

  async connect(): Promise<PoolClient> {
    return this.getPool().connect();
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const start = Date.now();
    if (!this.pool) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: this.configError || "Database pool is not initialized.",
      };
    }
    try {
      await this.pool.query("SELECT 1");
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - start, error: (err as Error).message };
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.pool) return;
    this.logger.log("Closing PostgreSQL connection pool...");
    await this.pool.end();
  }
}
