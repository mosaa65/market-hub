import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { CashierService } from "../services/cashier.service";
import { ApproveSessionBodyDto, CloseSessionBodyDto, OpenSessionBodyDto } from "../dto/cashier.dto";

/**
 * E8 — نقاط جلسات الكاشير فوق خدمة M7 (فتح بعهدة لكل عملة، إغلاق بعدّ لكل عملة،
 * اعتماد المدير). كل القواعد والصلاحيات داخل CashierService؛ هذا الـ controller
 * يمرّر الطلب فقط.
 */
@ApiTags("Cashier")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("cashier/sessions")
export class CashierController {
  constructor(private readonly cashier: CashierService) {}

  @Post("open")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "فتح جلسة كاشير على صندوق بعهدة افتتاحية لكل عملة" })
  async open(@CurrentUser() session: ServerSession, @Body() dto: OpenSessionBodyDto) {
    const result = await this.cashier.openSession(session, dto as any);
    return { ok: true, ...result };
  }

  @Post("close")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إغلاق الجلسة بعدّ فعلي لكل عملة وحساب المتوقع/الفعلي/الفرق" })
  async close(@CurrentUser() session: ServerSession, @Body() dto: CloseSessionBodyDto) {
    const result = await this.cashier.closeSession(session, dto as any);
    return { ok: true, ...result };
  }

  @Post("approve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد إغلاق الجلسة (مدير/مالك) وترحيل قيد العجز/الزيادة" })
  async approve(@CurrentUser() session: ServerSession, @Body() dto: ApproveSessionBodyDto) {
    const result = await this.cashier.approveSession(session, dto as any);
    return { ok: true, ...result };
  }

  @Get(":sessionId")
  @ApiOperation({ summary: "تفاصيل جلسة الكاشير مع العهدة والعدّ لكل عملة" })
  async get(
    @CurrentUser() session: ServerSession,
    @Param("sessionId", new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.cashier.getSession(session, sessionId);
  }
}
