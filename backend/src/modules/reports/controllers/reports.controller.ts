import { Controller, Get, Post, Body, Param, Res, UseGuards } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { ReportsService } from "../services/reports.service";
import { SupplierStatementDto } from "../dto/reports.dto";

@ApiTags("Reports")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("reports")
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get("chart-of-accounts-tree")
  @ApiOperation({ summary: "شجرة الحسابات الهرمية كاملة (دليل الحسابات)" })
  @ApiResponse({ status: 200, description: "تم جلب شجرة الحسابات بنجاح" })
  async getChartOfAccountsTree(@CurrentUser() session: ServerSession) {
    const tree = await this.reportsService.getChartOfAccountsTree(session);
    return { ok: true, tree };
  }

  @Post("supplier-statement")
  @ApiOperation({ summary: "كشف حساب مورد تحليلي مع الرصيد التراكمي الجاري" })
  @ApiResponse({ status: 200, description: "تم جلب كشف الحساب بنجاح" })
  async getSupplierStatement(
    @CurrentUser() session: ServerSession,
    @Body() dto: SupplierStatementDto,
  ) {
    const statement = await this.reportsService.getSupplierStatement(session, dto);
    return { ok: true, statement };
  }

  @Get("backup-status")
  @ApiOperation({ summary: "حالة العامل والسجل الفعلي للنسخ الاحتياطي" })
  async getBackupStatus(@CurrentUser() session: ServerSession) {
    const status = await this.reportsService.getBackupStatus(session);
    return { ok: true, status };
  }

  @Get("backup-download/:fileName")
  @ApiOperation({ summary: "تنزيل حزمة نسخ محفوظة من حاوية العامل" })
  async downloadBackup(
    @CurrentUser() session: ServerSession,
    @Param("fileName") fileName: string,
    @Res() reply: FastifyReply,
  ) {
    const bytes = await this.reportsService.getBackupPackage(session, fileName);
    reply
      .header("Content-Type", "application/octet-stream")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`)
      .header("Content-Length", String(bytes.length))
      .send(bytes);
  }

  @Get("financial-reconciliation")
  @ApiOperation({
    summary:
      "تقرير المطابقة المالية الشامل (العملاء، الموردون، طبقات المخزون، الصناديق والبنوك مقابل الأستاذ)",
  })
  @ApiResponse({ status: 200, description: "تم جلب تقرير المطابقة المالية بنجاح" })
  async getFinancialReconciliation(@CurrentUser() session: ServerSession) {
    const reconciliation = await this.reportsService.getFinancialReconciliation(session);
    return { ok: true, reconciliation };
  }
}
