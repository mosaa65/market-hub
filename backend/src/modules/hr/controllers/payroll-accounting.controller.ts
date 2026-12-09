import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { PayrollPostingService } from "../services/payroll-posting.service";
import {
  EosProvisionDto,
  EosSettlementDto,
  LoanDisbursementDto,
  PostPayrollRunDto,
  RemittanceDto,
  ReversePayrollRunDto,
  SaveLedgerMappingDto,
} from "../dto/payroll-accounting.dto";

/**
 * محاسبة الرواتب — المرحلة 6.
 *
 * كل نقطة هنا تُنشئ قيداً عبر AccountingService داخل معاملة واحدة؛
 * ولا يُسمح بأي كتابة مباشرة في journal_entries/journal_lines.
 */
@ApiTags("HR — Payroll Accounting")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class PayrollAccountingController {
  constructor(private readonly posting: PayrollPostingService) {}

  /* ------------------------- ربط الحسابات ------------------------- */

  @Get("ledger-mappings")
  @ApiOperation({ summary: "أدوار ربط حسابات الرواتب + الحسابات القابلة للترحيل" })
  async listMappings(@CurrentUser() session: ServerSession) {
    const result = await this.posting.listMappings(session);
    return { ok: true, ...result };
  }

  @Post("ledger-mappings")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حفظ ربط دور بحساب" })
  async saveMapping(@CurrentUser() session: ServerSession, @Body() dto: SaveLedgerMappingDto) {
    return this.posting.saveMapping(session, dto);
  }

  /* ------------------------- P-01 / P-07 ------------------------- */

  @Post("payroll/runs/:id/post")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "ترحيل استحقاق الرواتب (P-01)" })
  async post(
    @CurrentUser() session: ServerSession,
    @Param("id") id: string,
    @Body() body?: PostPayrollRunDto,
  ) {
    return this.posting.postRun(session, { ...(body ?? {}), id } as PostPayrollRunDto);
  }

  @Post("payroll/runs/:id/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "عكس قيد الرواتب (P-07)" })
  async reverse(
    @CurrentUser() session: ServerSession,
    @Param("id") id: string,
    @Body() body: ReversePayrollRunDto,
  ) {
    return this.posting.reverseRun(session, { ...body, id });
  }

  @Get("payroll/runs/:id/journal")
  @ApiOperation({ summary: "قيد استحقاق الرواتب وسطوره وقيد العكس" })
  async journal(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.posting.getRunJournal(session, id);
    return { ok: true, ...result };
  }

  /* ------------------------- P-03 / P-04 ------------------------- */

  @Post("statutory/remit")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسوية التأمينات والضريبة (P-03/P-04)" })
  async remit(@CurrentUser() session: ServerSession, @Body() dto: RemittanceDto) {
    return this.posting.remitStatutory(session, dto);
  }

  /* ------------------------- P-05 ------------------------- */

  @Post("loans/disburse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "صرف قرض/سلفة موظف (P-05)" })
  async disburse(@CurrentUser() session: ServerSession, @Body() dto: LoanDisbursementDto) {
    return this.posting.disburseLoan(session, dto);
  }

  /* ------------------------- P-06 ------------------------- */

  @Post("eos/provision")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "مخصص مكافأة نهاية الخدمة (P-06)" })
  async eosProvision(@CurrentUser() session: ServerSession, @Body() dto: EosProvisionDto) {
    return this.posting.postEosProvision(session, dto);
  }

  @Post("eos/settlement")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسوية مكافأة نهاية الخدمة (P-06)" })
  async eosSettlement(@CurrentUser() session: ServerSession, @Body() dto: EosSettlementDto) {
    return this.posting.postEosSettlement(session, dto);
  }
}
