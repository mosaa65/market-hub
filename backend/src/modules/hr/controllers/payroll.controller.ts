import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { PayrollService } from "../services/payroll.service";
import {
  UpsertPeriodDto,
  PeriodStatusDto,
  CreateRunDto,
  RunActionDto,
  PayrollRunListDto,
  UpsertAdjustmentDto,
} from "../dto/payroll.dto";

@ApiTags("HR — Payroll")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  /* ---------------------------- الفترات ---------------------------- */

  @Get("payroll/periods")
  @ApiOperation({ summary: "فترات الرواتب" })
  async listPeriods(@CurrentUser() session: ServerSession) {
    const result = await this.payrollService.listPeriods(session);
    return { ok: true, ...result };
  }

  @Post("payroll/periods")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل فترة رواتب" })
  async savePeriod(@CurrentUser() session: ServerSession, @Body() dto: UpsertPeriodDto) {
    return this.payrollService.savePeriod(session, dto);
  }

  @Post("payroll/periods/status")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "فتح أو إقفال فترة رواتب" })
  async setPeriodStatus(@CurrentUser() session: ServerSession, @Body() dto: PeriodStatusDto) {
    return this.payrollService.setPeriodStatus(session, dto);
  }

  /* ---------------------------- التشغيلات ---------------------------- */

  @Get("payroll/runs")
  @ApiOperation({ summary: "سجل تشغيلات الرواتب" })
  async listRuns(@CurrentUser() session: ServerSession, @Query() query: PayrollRunListDto) {
    const result = await this.payrollService.listRuns(session, query);
    return { ok: true, ...result };
  }

  @Post("payroll/runs")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء تشغيلة رواتب لفترة" })
  async createRun(@CurrentUser() session: ServerSession, @Body() dto: CreateRunDto) {
    return this.payrollService.createRun(session, dto);
  }

  @Get("payroll/runs/:id")
  @ApiOperation({ summary: "تفاصيل تشغيلة مع سطور الموظفين" })
  async getRun(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.payrollService.getRunDetail(session, id);
    return { ok: true, ...result };
  }

  @Get("payroll/lines/:lineId")
  @ApiOperation({ summary: "تفصيل مكوّنات سطر موظف" })
  async getLine(@CurrentUser() session: ServerSession, @Param("lineId") lineId: string) {
    const result = await this.payrollService.getLineDetail(session, lineId);
    return { ok: true, ...result };
  }

  @Get("payroll/runs/:id/payslips")
  @ApiOperation({ summary: "كشوف رواتب التشغيلة (بيانات الطباعة)" })
  async listPayslips(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.payrollService.listPayslips(session, id);
    return { ok: true, ...result };
  }

  @Post("payroll/runs/:id/calculate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حساب/إعادة حساب التشغيلة" })
  async calculate(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.payrollService.calculateRun(session, { id });
  }

  @Post("payroll/runs/:id/review")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "مراجعة التشغيلة" })
  async review(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.payrollService.reviewRun(session, { id });
  }

  @Post("payroll/runs/:id/approve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد التشغيلة (فصل مهام)" })
  async approve(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.payrollService.approveRun(session, { id });
  }

  @Post("payroll/runs/:id/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إلغاء تشغيلة" })
  async cancel(
    @CurrentUser() session: ServerSession,
    @Param("id") id: string,
    @Body() body: { reason?: string },
  ) {
    return this.payrollService.cancelRun(session, { id, reason: body?.reason ?? null });
  }

  /* ---------------------------- التعديلات ---------------------------- */

  @Get("payroll/adjustments")
  @ApiOperation({ summary: "قائمة تعديلات الرواتب" })
  async listAdjustments(@CurrentUser() session: ServerSession) {
    const result = await this.payrollService.listAdjustments(session);
    return { ok: true, ...result };
  }

  @Post("payroll/adjustments")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إضافة أو تعديل تعديل رواتب" })
  async saveAdjustment(@CurrentUser() session: ServerSession, @Body() dto: UpsertAdjustmentDto) {
    return this.payrollService.saveAdjustment(session, dto);
  }

  @Delete("payroll/adjustments/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف تعديل معلّق" })
  async deleteAdjustment(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.payrollService.deleteAdjustment(session, id);
  }
}
