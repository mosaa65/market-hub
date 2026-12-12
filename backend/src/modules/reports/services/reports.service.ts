import { Injectable } from "@nestjs/common";
import { ServerSession } from "../../../core/auth/session-context";
import { AuthorizationError } from "../../../core/errors/domain-error";
import { CacheService } from "../../../core/cache/cache.service";
import { ReportsRepository } from "../infrastructure/reports.repository";
import { SupplierStatementDto } from "../dto/reports.dto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

@Injectable()
export class ReportsService {
  constructor(
    private readonly reportsRepo: ReportsRepository,
    private readonly cacheService: CacheService,
  ) {}

  async getChartOfAccountsTree(session: ServerSession) {
    if (!session?.userId) throw new AuthorizationError("المصادقة مطلوبة لعرض شجرة الحسابات");
    return this.cacheService.getOrSet(
      "reports:coa_tree",
      async () => {
        return this.reportsRepo.getChartOfAccountsTree();
      },
      10 * 60 * 1000,
    );
  }

  async getSupplierStatement(session: ServerSession, dto: SupplierStatementDto) {
    if (!session?.userId) throw new AuthorizationError("المصادقة مطلوبة لعرض كشف حساب المورد");
    return this.reportsRepo.getSupplierStatement(dto.supplierId, dto.startDate, dto.endDate);
  }

  async getBackupStatus(session: ServerSession) {
    const appMetadata = session.claims?.app_metadata as Record<string, unknown> | undefined;
    const role = (appMetadata?.role as string | undefined) || session.role;
    if (!session.userId || !(await this.reportsRepo.canManageBackup(session.userId))) {
      throw new AuthorizationError("حقوق المالك أو المدير مطلوبة لعرض حالة النسخ الاحتياطي");
    }

    const logs = await this.reportsRepo.getBackupStatus();
    const workDir = process.env.BACKUP_WORK_DIR || "/var/lib/vortex-backups";
    let heartbeat: { checked_at?: string; running?: boolean } | null = null;
    let packageCount = 0;
    let totalSizeBytes = 0;

    try {
      heartbeat = JSON.parse(
        await readFile(path.join(workDir, ".backup-worker-health.json"), "utf8"),
      );
      const entries = await readdir(workDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".vortexbak")) continue;
        packageCount += 1;
        totalSizeBytes += (await stat(path.join(workDir, entry.name))).size;
      }
    } catch {
      heartbeat = null;
    }

    const heartbeatFresh = heartbeat?.checked_at
      ? Date.now() - Date.parse(heartbeat.checked_at) < 120_000
      : false;

    return {
      worker: {
        installed: heartbeat !== null,
        healthy: heartbeatFresh,
        running: Boolean(heartbeat?.running),
        checkedAt: heartbeat?.checked_at || null,
      },
      schedule: {
        destination: process.env.BACKUP_DESTINATION || "filesystem",
        frequency: process.env.BACKUP_FREQUENCY || "daily",
        executionTime: process.env.BACKUP_EXECUTION_TIME || "00:00",
        timezone: process.env.BACKUP_TIMEZONE || "Asia/Aden",
        retention: process.env.BACKUP_RETENTION_COUNT || "all",
      },
      packages: { count: packageCount, totalSizeBytes },
      logs,
    };
  }

  async getBackupPackage(session: ServerSession, fileName: string) {
    const appMetadata = session.claims?.app_metadata as Record<string, unknown> | undefined;
    const role = (appMetadata?.role as string | undefined) || session.role;
    if (!session.userId || !(await this.reportsRepo.canManageBackup(session.userId))) {
      throw new AuthorizationError("حقوق المالك أو المدير مطلوبة لتنزيل النسخ الاحتياطي");
    }
    if (
      !/^VortexERP - Backup - [0-9]{4}-[0-9]{2}-[0-9]{2} - [0-9]{2}-[0-9]{2}-[0-9]{2}-(AM|PM)-UTC - [0-9]{6}\.vortexbak$/.test(
        fileName,
      )
    ) {
      throw new AuthorizationError("اسم ملف النسخة غير صالح");
    }
    const workDir = process.env.BACKUP_WORK_DIR || "/var/lib/vortex-backups";
    const packagePath = path.join(workDir, fileName);
    if (path.dirname(packagePath) !== path.resolve(workDir)) {
      throw new AuthorizationError("مسار ملف النسخة غير مسموح");
    }
    try {
      return await readFile(packagePath);
    } catch {
      // Storage-only deployments keep no host copy: fall back to the backup bucket.
      return this.downloadBackupFromStorage(fileName);
    }
  }

  private async downloadBackupFromStorage(fileName: string): Promise<Buffer> {
    const supabaseUrl = process.env.SUPABASE_URL?.trim().replace(/\/$/, "");
    const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
    if (!supabaseUrl || !secretKey) {
      throw new AuthorizationError("ملف النسخة غير موجود على الخادم");
    }
    const bucket = process.env.BACKUP_STORAGE_BUCKET?.trim() || "tenant-backups";
    const prefix = (process.env.BACKUP_STORAGE_PREFIX || "system/").replace(/^\/+|\/+$/g, "") + "/";
    const objectKey = `${prefix}${fileName}`
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    const response = await fetch(
      `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${objectKey}`,
      { headers: { apikey: secretKey, authorization: `Bearer ${secretKey}` } },
    );
    if (!response.ok)
      throw new AuthorizationError("ملف النسخة غير موجود على الخادم ولا في التخزين");
    return Buffer.from(await response.arrayBuffer());
  }
}
