import { Injectable, Logger } from "@nestjs/common";
import type { PoolClient } from "pg";
import { PgService } from "./pg.service";

export interface TxOptions {
  /** معرّف المستخدم (auth.uid()) لتفعيل RLS داخل المعاملة. إن غاب: service_role. */
  userId?: string;
  /** مهلة بيان بالملي ثانية (افتراضي 15s). */
  statementTimeoutMs?: number;
  /** إعادة تلقائية واحدة عند تعارض التزامن (deadlock/serialization). */
  retryOnDeadlock?: boolean;
  /** للاختبارات: ROLLBACK بدل COMMIT حتى عند النجاح (لا أثر على القاعدة). */
  rollback?: boolean;
}

const DEADLOCK_CODES = new Set(["40P01", "40001"]);

@Injectable()
export class TransactionRunner {
  private readonly logger = new Logger(TransactionRunner.name);

  constructor(private readonly pgService: PgService) { }

  /**
   * تنفيذ fn داخل معاملة جديدة ذرية واحدة: BEGIN ... COMMIT أو ROLLBACK عند الخطأ.
   */
  async withTransaction<T>(
    optsOrFn: TxOptions | ((tx: PoolClient) => Promise<T>),
    maybeFn?: (tx: PoolClient) => Promise<T>,
  ): Promise<T> {
    const opts: TxOptions = typeof optsOrFn === "function" ? {} : optsOrFn;
    const fn = typeof optsOrFn === "function" ? optsOrFn : maybeFn!;
    if (!fn) throw new Error("TransactionRunner.withTransaction: fn مطلوب");

    const client = await this.pgService.connect();
    try {
      const attempt = async (): Promise<T> => {
        await client.query("BEGIN");
        try {
          await this.applySessionContext(client, opts);
          const result = await fn(client);
          await client.query(opts.rollback ? "ROLLBACK" : "COMMIT");
          return result;
        } catch (err) {
          try {
            await client.query("ROLLBACK");
          } catch (rollbackErr) {
            this.logger.error(`Rollback failed: ${(rollbackErr as Error).message}`);
          }
          throw err;
        }
      };

      return await (opts.retryOnDeadlock === false
        ? attempt()
        : this.withDeadlockRetry(attempt));
    } finally {
      client.release();
    }
  }

  /**
   * تنفيذ fn داخل المعاملة الجارية تحت SAVEPOINT.
   * فشل fn يعود لحد هذه النقطة فقط ويُعاد رمي الخطأ — المعاملة الخارجية تبقى سليمة.
   */
  async withSavepoint<T>(
    tx: PoolClient,
    fn: (tx: PoolClient) => Promise<T>,
  ): Promise<T> {
    const sp = `nest_sp_${Math.random().toString(36).slice(2, 10)}`;
    await tx.query(`SAVEPOINT ${sp}`);
    try {
      const result = await fn(tx);
      await tx.query(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      try {
        await tx.query(`ROLLBACK TO SAVEPOINT ${sp}`);
      } catch (rollbackErr) {
        this.logger.error(`Savepoint rollback failed: ${(rollbackErr as Error).message}`);
      }
      throw err;
    }
  }

  private async withDeadlockRetry<T>(attempt: () => Promise<T>): Promise<T> {
    try {
      return await attempt();
    } catch (err) {
      if (DEADLOCK_CODES.has((err as { code?: string }).code ?? "")) {
        this.logger.warn("Deadlock detected, retrying transaction once...");
        return attempt();
      }
      throw err;
    }
  }

  private async applySessionContext(client: PoolClient, opts: TxOptions): Promise<void> {
    const timeout = Math.max(0, Math.min(Math.trunc(opts.statementTimeoutMs ?? 15_000), 300_000));
    await client.query(`SET LOCAL statement_timeout = ${timeout}`);
    if (opts.userId) {
      await client.query("SET LOCAL ROLE authenticated");
      await client.query(
        `SET LOCAL request.jwt.claims = '${JSON.stringify({
          sub: opts.userId,
          role: "authenticated",
        }).replace(/'/g, "''")}'`,
      );
    } else {
      await client.query("SET LOCAL ROLE service_role");
    }
  }
}
