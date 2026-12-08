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
import { LeaveService } from "../services/leave.service";
import {
  UpsertLeaveTypeDto,
  UpsertLeaveBalanceDto,
  RunAccrualDto,
  BalanceListDto,
  UpsertLeaveRequestDto,
  DecideLeaveRequestDto,
  CancelLeaveRequestDto,
  LeaveRequestListDto,
} from "../dto/leave.dto";

@ApiTags("HR — Leave")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class LeaveController {
  constructor(private readonly leaveService: LeaveService) { }

  /* ---------------------------- الأنواع ---------------------------- */

  @Get("leave-types")
  @ApiOperation({ summary: "أنواع الإجازات" })
  async listTypes(@CurrentUser() session: ServerSession) {
    const result = await this.leaveService.listTypes(session);
    return { ok: true, ...result };
  }

  @Post("leave-types")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل نوع إجازة" })
  async saveType(@CurrentUser() session: ServerSession, @Body() dto: UpsertLeaveTypeDto) {
    return this.leaveService.saveType(session, dto);
  }

  @Delete("leave-types/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف نوع إجازة غير مستخدم" })
  async deleteType(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.leaveService.deleteType(session, id);
  }

  /* ---------------------------- الأرصدة ---------------------------- */

  @Get("leaves/balances")
  @ApiOperation({ summary: "أرصدة الإجازات (مشتقة من دفتر الحركات)" })
  async listBalances(@CurrentUser() session: ServerSession, @Query() query: BalanceListDto) {
    const result = await this.leaveService.listBalances(session, query);
    return { ok: true, ...result };
  }

  @Post("leaves/balances")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "ضبط استحقاق سنوي لموظف" })
  async saveBalance(@CurrentUser() session: ServerSession, @Body() dto: UpsertLeaveBalanceDto) {
    return this.leaveService.saveBalance(session, dto);
  }

  @Post("leaves/accrual")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تشغيل استحقاق شهر (idempotent)" })
  async runAccrual(@CurrentUser() session: ServerSession, @Body() dto: RunAccrualDto) {
    return this.leaveService.runAccrual(session, dto);
  }

  /* ---------------------------- الطلبات ---------------------------- */

  @Get("leaves")
  @ApiOperation({ summary: "سجل طلبات الإجازات" })
  async listRequests(@CurrentUser() session: ServerSession, @Query() query: LeaveRequestListDto) {
    const result = await this.leaveService.listRequests(session, query);
    return { ok: true, ...result };
  }

  @Post("leaves")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل طلب إجازة" })
  async saveRequest(@CurrentUser() session: ServerSession, @Body() dto: UpsertLeaveRequestDto) {
    return this.leaveService.saveRequest(session, dto);
  }

  @Post("leaves/decide")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد أو رفض طلب إجازة" })
  async decideRequest(@CurrentUser() session: ServerSession, @Body() dto: DecideLeaveRequestDto) {
    return this.leaveService.decideRequest(session, dto);
  }

  @Post("leaves/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إلغاء طلب إجازة (يعيد الرصيد إن كان معتمداً)" })
  async cancelRequest(@CurrentUser() session: ServerSession, @Body() dto: CancelLeaveRequestDto) {
    return this.leaveService.cancelRequest(session, dto);
  }

  @Delete("leaves/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف طلب مسودة أو مرفوض" })
  async deleteRequest(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.leaveService.deleteRequest(session, id);
  }
}
