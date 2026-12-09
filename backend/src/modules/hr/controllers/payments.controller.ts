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
import { PaymentsService } from "../services/payments.service";
import { PayRunDto } from "../dto/payments.dto";

@ApiTags("HR — Payroll Payments")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get("payroll/runs/:id/payments")
  @ApiOperation({ summary: "ملخص المدفوع والمتبقي ودفعات التشغيلة" })
  async summary(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.payments.summary(session, id);
    return { ok: true, ...result };
  }

  @Post("payroll/pay")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "دفع رواتب تشغيلة (P-02) — يدعم الدفع الجزئي" })
  async pay(@CurrentUser() session: ServerSession, @Body() dto: PayRunDto) {
    return this.payments.pay(session, dto);
  }
}
