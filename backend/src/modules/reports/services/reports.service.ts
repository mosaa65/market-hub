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

  async getBackupManifest(session: ServerSession, fileName: string) {
    if (!session.userId || !(await this.reportsRepo.canManageBackup(session.userId))) {
      throw new AuthorizationError("حقوق المالك أو المدير مطلوبة لتنزيل بيانات النسخة");
    }
    if (
      !/^VortexERP - Backup - [0-9]{4}-[0-9]{2}-[0-9]{2} - [0-9]{2}-[0-9]{2}-[0-9]{2}-(AM|PM)-UTC - [0-9]{6}\.vortexbak$/.test(
        fileName,
      )
    ) {
      throw new AuthorizationError("اسم ملف النسخة غير صالح");
    }
    const workDir = process.env.BACKUP_WORK_DIR || "/var/lib/vortex-backups";
    const manifestName = fileName + ".manifest.json";
    const manifestPath = path.join(workDir, manifestName);
    let manifestText: string;
    try {
      manifestText = await readFile(manifestPath, "utf8");
    } catch {
      manifestText = (await this.downloadBackupFromStorage(manifestName)).toString("utf8");
    }
    const manifest = JSON.parse(manifestText) as Record<string, unknown>;
    if (manifest.file_name !== fileName || typeof manifest.package_sha256 !== "string") {
      throw new AuthorizationError("بيانات النسخة غير مكتملة أو لا تطابق الملف");
    }
    return manifest;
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

  async getFinancialReconciliation(session: ServerSession) {
    if (
      !session?.userId ||
      !(await this.reportsRepo.canViewFinancialReconciliation(session.userId))
    ) {
      throw new AuthorizationError(
        "صلاحية المالك أو المدير أو المحاسب مطلوبة لتقرير المطابقة المالية",
      );
    }

    const round2 = (value: number) =>
      Math.sign(value) * (Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100) || 0;
    const isMatched = (delta: number) => Math.abs(delta) < 0.01;

    const raw = await this.reportsRepo.getFinancialReconciliationRaw();

    const recDeltaSubVsGl = round2(raw.customersBalance - raw.receivablesGlBalance);
    const recDeltaLedgerVsGl = round2(raw.customerLedgerBalance - raw.receivablesGlBalance);
    const recDeltaSubVsLedger = round2(raw.customersBalance - raw.customerLedgerBalance);
    const receivablesMatched =
      isMatched(recDeltaSubVsGl) && isMatched(recDeltaLedgerVsGl) && isMatched(recDeltaSubVsLedger);

    const payDeltaSubVsGl = round2(raw.suppliersBalance - raw.payablesGlBalance);
    const payDeltaLedgerVsGl = round2(raw.supplierLedgerBalance - raw.payablesGlBalance);
    const payDeltaSubVsLedger = round2(raw.suppliersBalance - raw.supplierLedgerBalance);
    const payablesMatched =
      isMatched(payDeltaSubVsGl) && isMatched(payDeltaLedgerVsGl) && isMatched(payDeltaSubVsLedger);

    const inventoryAccounts = raw.inventoryAccounts.map((row) => {
      const layersValue = round2(row.layersValue);
      const glBalance = round2(row.glBalance);
      const delta = round2(layersValue - glBalance);
      return {
        accountCode: row.accountCode,
        accountNameAr: row.accountNameAr ?? `مخزون ${row.accountCode}`,
        layersValue,
        glBalance,
        delta,
        status: isMatched(delta) ? ("matched" as const) : ("mismatch" as const),
      };
    });

    const totalLayersValue = round2(inventoryAccounts.reduce((acc, r) => acc + r.layersValue, 0));
    const totalGlInventory = round2(inventoryAccounts.reduce((acc, r) => acc + r.glBalance, 0));
    const totalInventoryDelta = round2(totalLayersValue - totalGlInventory);
    const inventoryMatched =
      isMatched(totalInventoryDelta) && inventoryAccounts.every((row) => row.status === "matched");

    const activeAccountCounts = new Map<string, number>();
    for (const vessel of raw.treasuryVessels) {
      if (vessel.isActive && vessel.accountId) {
        activeAccountCounts.set(
          vessel.accountId,
          (activeAccountCounts.get(vessel.accountId) ?? 0) + 1,
        );
      }
    }

    const treasuryVessels = raw.treasuryVessels.map((vessel) => {
      const sharedByCount = vessel.accountId ? (activeAccountCounts.get(vessel.accountId) ?? 0) : 0;
      const issueFlags: string[] = [];
      if (!vessel.accountId || !vessel.accountCode) {
        issueFlags.push("MISSING_ACCOUNT");
      } else {
        if (!vessel.accountActive) issueFlags.push("INACTIVE_ACCOUNT");
        if (!vessel.accountPostable) issueFlags.push("NON_POSTABLE_ACCOUNT");
        if (vessel.isActive && sharedByCount > 1) issueFlags.push("SHARED_GL_ACCOUNT");
      }

      return {
        kind: vessel.kind,
        id: vessel.id,
        code: vessel.code,
        nameAr: vessel.nameAr,
        isActive: vessel.isActive,
        isDefault: vessel.isDefault,
        accountId: vessel.accountId,
        accountCode: vessel.accountCode,
        accountNameAr: vessel.accountNameAr,
        accountActive: vessel.accountActive,
        accountPostable: vessel.accountPostable,
        sharedByCount,
        glBalance: round2(vessel.glBalance),
        issueFlags,
        status: issueFlags.length === 0 ? ("healthy" as const) : ("warning" as const),
      };
    });

    const treasuryHealthy = treasuryVessels
      .filter((v) => v.isActive)
      .every((v) => v.status === "healthy");

    const mismatchCount =
      (receivablesMatched ? 0 : 1) +
      (payablesMatched ? 0 : 1) +
      inventoryAccounts.filter((r) => r.status === "mismatch").length +
      treasuryVessels.filter((v) => v.isActive && v.status === "warning").length;

    return {
      generatedAt: new Date().toISOString(),
      overallStatus: mismatchCount === 0 ? ("matched" as const) : ("attention_required" as const),
      mismatchCount,
      parties: {
        receivables: {
          accountCode: "1211",
          subledgerTableBalance: round2(raw.customersBalance),
          ledgerEntriesBalance: round2(raw.customerLedgerBalance),
          glBalance: round2(raw.receivablesGlBalance),
          deltaSubledgerVsGl: recDeltaSubVsGl,
          deltaLedgerVsGl: recDeltaLedgerVsGl,
          deltaSubledgerVsLedger: recDeltaSubVsLedger,
          status: receivablesMatched ? ("matched" as const) : ("mismatch" as const),
        },
        payables: {
          accountCode: "2111",
          subledgerTableBalance: round2(raw.suppliersBalance),
          ledgerEntriesBalance: round2(raw.supplierLedgerBalance),
          glBalance: round2(raw.payablesGlBalance),
          deltaSubledgerVsGl: payDeltaSubVsGl,
          deltaLedgerVsGl: payDeltaLedgerVsGl,
          deltaSubledgerVsLedger: payDeltaSubVsLedger,
          status: payablesMatched ? ("matched" as const) : ("mismatch" as const),
        },
      },
      inventory: {
        totalLayersValue,
        totalGlValue: totalGlInventory,
        totalDelta: totalInventoryDelta,
        status: inventoryMatched ? ("matched" as const) : ("mismatch" as const),
        accounts: inventoryAccounts,
      },
      treasury: {
        status: treasuryHealthy ? ("healthy" as const) : ("warning" as const),
        vessels: treasuryVessels,
      },
    };
  }

  /**
   * تقرير فروقات العملة: سطور قيود 4913/5711 ضمن فترة اختيارية + الإجماليات.
   * متاح للمالك/المدير/المحاسب.
   */
  async getFxGainLoss(session: ServerSession, query: { from?: string | null; to?: string | null }) {
    if (!session?.userId) throw new AuthorizationError("المصادقة مطلوبة لعرض تقرير فروقات العملة");
    const allowed = await this.reportsRepo.canViewFinancialReconciliation(session.userId);
    if (!allowed) {
      throw new AuthorizationError("تقرير فروقات العملة متاح للمالك أو المدير أو المحاسب فقط");
    }
    return this.reportsRepo.getFxGainLoss(query.from ?? null, query.to ?? null);
  }
}
