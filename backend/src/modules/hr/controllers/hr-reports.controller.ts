import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { HrReportsService } from "../services/hr-reports.service";
import { ReportsQueryDto } from "../dto/reports.dto";

@ApiTags("HR — Reports")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class HrReportsController {
  constructor(private readonly reports: HrReportsService) { }

  @Get("dashboard")
  @ApiOperation({ summary: "لوحة الموارد البشرية" })
  async dashboard(@CurrentUser() session: ServerSession) {
    const result = await this.reports.dashboard(session);
    return { ok: true, ...result };
  }

  @Get("reports/payroll-register")
  @ApiOperation({ summary: "R-01 سجل الرواتب" })
  async payrollRegister(@CurrentUser() session: ServerSession, @Query() q: ReportsQueryDto) {
    const result = await this.reports.payrollRegister(session, q);
    return { ok: true, ...result };
  }

  @Get("reports/payroll-summary")
  @ApiOperation({ summary: "R-04 ملخص الرواتب حسب الإدارة/مركز التكلفة" })
  async payrollSummary(@CurrentUser() session: ServerSession, @Query() q: ReportsQueryDto) {
    const result = await this.reports.payrollSummary(session, q);
    return { ok: true, ...result };
  }

  @Get("reports/bank-transfer")
  @ApiOperation({ summary: "R-03 ملف التحويل البنكي" })
  async bankTransfer(@CurrentUser() session: ServerSession, @Query() q: ReportsQueryDto) {
    const result = await this.reports.bankTransfer(session, q);
    return { ok: true, ...result };
  }

  @Get("reports/attendance")
  @ApiOperation({ summary: "R-09/R-10 ملخص الحضور والتأخير" })
  async attendance(@CurrentUser() session: ServerSession, @Query() q: ReportsQueryDto) {
    const result = await this.reports.attendance(session, q);
    return { ok: true, ...result };
  }

  @Get("reports/leave")
  @ApiOperation({ summary: "R-12/R-13 أرصدة الإجازات واستخدامها" })
  async leave(@CurrentUser() session: ServerSession, @Query() q: ReportsQueryDto) {
    const result = await this.reports.leave(session, q);
    return { ok: true, ...result };
  }

  @Get("reports/loans")
  @ApiOperation({ summary: "R-14/R-15 أعمار القروض والمستحق" })
  async loans(@CurrentUser() session: ServerSession, @Query() q: ReportsQueryDto) {
    const result = await this.reports.loans(session, q);
    return { ok: true, ...result };
  }

  @Get("reports/headcount")
  @ApiOperation({ summary: "R-16/R-17 عدد الموظفين والدوران" })
  async headcount(@CurrentUser() session: ServerSession) {
    const result = await this.reports.headcount(session);
    return { ok: true, ...result };
  }

  @Get("reports/statutory")
  @ApiOperation({ summary: "R-06/R-07 الالتزامات القانونية" })
  async statutory(@CurrentUser() session: ServerSession, @Query() q: ReportsQueryDto) {
    const result = await this.reports.statutory(session, q);
    return { ok: true, ...result };
  }

  @Get("reports/eos")
  @ApiOperation({ summary: "R-18 التزام مكافأة نهاية الخدمة" })
  async eos(@CurrentUser() session: ServerSession) {
    const result = await this.reports.eos(session);
    return { ok: true, ...result };
  }

  @Get("reports/reconciliation")
  @ApiOperation({ summary: "R-08/R-23 مطابقة الرواتب مع دفتر الأستاذ" })
  async reconciliation(@CurrentUser() session: ServerSession, @Query() q: ReportsQueryDto) {
    const result = await this.reports.reconciliation(session, q);
    return { ok: true, ...result };
  }
}
