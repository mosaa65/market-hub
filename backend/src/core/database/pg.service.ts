import { Injectable, OnModuleDestroy, Logger } from "@nestjs/common";
import { Pool, type PoolClient } from "pg";

export type DbExecutor = Pool | PoolClient;

@Injectable()
export class PgService implements OnModuleDestroy {
  private readonly logger = new Logger(PgService.name);
  private pool: Pool;

  constructor() {
    this.pool = this.createPool();
    this.pool.on("error", (err) => {
      this.logger.error(`PostgreSQL pool error: ${err.message}`, err.stack);
    });
  }

  private resolveConnectionString(): string {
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
    if (target === "cloud") {
      throw new Error(
        "Cloud database connection is not configured. Set SUPABASE_DB_URL in the deployment environment.",
      );
    }
    // Default local production or development postgres
    return (
      process.env.DATABASE_URL ||
      "postgresql://postgres:bbb1750d085fc3323699002b7a61d4a3@127.0.0.1:5433/postgres"
    );
  }

  private createPool(): Pool {
    const isCloudRuntime = process.env.SUPABASE_TARGET?.trim().toLowerCase() === "cloud";
    return new Pool({
      connectionString: this.resolveConnectionString(),
      max: isCloudRuntime ? 10 : 25,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ...(isCloudRuntime
        ? {
            ssl: {
              rejectUnauthorized:
                process.env.SUPABASE_DB_SSL_REJECT_UNAUTHORIZED?.trim() !== "false",
            },
          }
        : {}),
    });
  }

  getPool(): Pool {
    return this.pool;
  }

  async connect(): Promise<PoolClient> {
    return this.pool.connect();
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const start = Date.now();
    try {
      await this.pool.query("SELECT 1");
      return { ok: true, latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - start, error: (err as Error).message };
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.logger.log("Closing PostgreSQL connection pool...");
    await this.pool.end();
  }
}
