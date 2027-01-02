import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { PersonalLedgerService } from "../services/personal-ledger.service";
import {
  CreatePersonalPartyDto,
  CreatePersonalVoucherDto,
  ListPersonalVouchersDto,
  ReversePersonalVoucherDto,
  UpdatePersonalPartyDto,
} from "../dto/personal-ledger.dto";

@ApiTags("Personal Ledger")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("personal-ledger")
export class PersonalLedgerController {
  constructor(private readonly personalLedger: PersonalLedgerService) {}

  @Post("parties/list")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "قائمة أطراف الدفتر الشخصي وأرصدتهم حسب العملة" })
  async listParties(@CurrentUser() session: ServerSession) {
    return { ok: true, parties: await this.personalLedger.listParties(session) };
  }

  @Post("parties/create")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إضافة طرف شخصي ورصيد افتتاحي اختياري" })
  async createParty(@CurrentUser() session: ServerSession, @Body() dto: CreatePersonalPartyDto) {
    return { ok: true, ...(await this.personalLedger.createParty(session, dto as any)) };
  }

  @Post("parties/update")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل بيانات طرف شخصي أو إيقافه" })
  async updateParty(@CurrentUser() session: ServerSession, @Body() dto: UpdatePersonalPartyDto) {
    return { ok: true, ...(await this.personalLedger.updateParty(session, dto as any)) };
  }

  @Post("vouchers/list")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "قائمة سندات دفتر المالك الشخصي" })
  async listVouchers(@CurrentUser() session: ServerSession, @Body() dto: ListPersonalVouchersDto) {
    return { ok: true, vouchers: await this.personalLedger.listVouchers(session, dto as any) };
  }

  @Post("vouchers/create")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تسجيل سند قبض أو صرف شخصي دون ترحيل محاسبي للمنشأة" })
  async createVoucher(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreatePersonalVoucherDto,
  ) {
    return { ok: true, ...(await this.personalLedger.createVoucher(session, dto as any)) };
  }

  @Post("vouchers/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "عكس سند شخصي بسبب موثق" })
  async reverseVoucher(
    @CurrentUser() session: ServerSession,
    @Body() dto: ReversePersonalVoucherDto,
  ) {
    return { ok: true, ...(await this.personalLedger.reverseVoucher(session, dto as any)) };
  }
}
