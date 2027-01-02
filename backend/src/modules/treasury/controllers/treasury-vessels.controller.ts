import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { TreasuryVesselsService } from "../services/treasury-vessels.service";
import {
  CreateBankAccountDto,
  CreateCashboxDto,
  ListVesselsDto,
  SetVesselActiveDto,
  UpdateBankAccountDto,
  UpdateCashboxDto,
  VesselBalancesDto,
  VesselRefDto,
} from "../dto/treasury-vessels.dto";

/**
 * Y10 + Y11 — إدارة الأوعية المالية وأرصدتها من الأستاذ (عقد E4 / E2-ب / E9 / M7).
 */
@ApiTags("Treasury")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("treasury/vessels")
export class TreasuryVesselsController {
  constructor(private readonly vessels: TreasuryVesselsService) {}

  @Post("cashboxes/list")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "قائمة الصناديق (مع المعطّلة اختيارياً)" })
  async listCashboxes(@CurrentUser() session: ServerSession, @Body() dto: ListVesselsDto) {
    return {
      ok: true,
      cashboxes: await this.vessels.listCashboxes(
        session,
        dto.includeInactive,
        dto.branchId ?? null,
      ),
    };
  }

  @Post("cashboxes")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء صندوق بحساب أستاذ مستقل" })
  async createCashbox(@CurrentUser() session: ServerSession, @Body() dto: CreateCashboxDto) {
    return { ok: true, ...(await this.vessels.createCashbox(session, dto)) };
  }

  @Post("cashboxes/update")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل صندوق (الحساب لا يتغير بعد وجود حركات)" })
  async updateCashbox(@CurrentUser() session: ServerSession, @Body() dto: UpdateCashboxDto) {
    return { ok: true, ...(await this.vessels.updateCashbox(session, dto)) };
  }

  @Post("bank-accounts/list")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "قائمة الحسابات البنكية والمحافظ" })
  async listBankAccounts(@CurrentUser() session: ServerSession, @Body() dto: ListVesselsDto) {
    return {
      ok: true,
      accounts: await this.vessels.listBankAccounts(
        session,
        dto.includeInactive,
        dto.branchId ?? null,
      ),
    };
  }

  @Post("bank-accounts")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء حساب بنكي/محفظة بعملة ثابتة وحساب أستاذ مستقل" })
  async createBankAccount(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreateBankAccountDto,
  ) {
    return { ok: true, ...(await this.vessels.createBankAccount(session, dto)) };
  }

  @Post("bank-accounts/update")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل حساب بنكي/محفظة (العملة والحساب لا يتغيران بعد وجود حركات)" })
  async updateBankAccount(
    @CurrentUser() session: ServerSession,
    @Body() dto: UpdateBankAccountDto,
  ) {
    return { ok: true, ...(await this.vessels.updateBankAccount(session, dto)) };
  }

  @Post("set-default")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعيين الوعاء الافتراضي ذرياً (لكل فرع ونوع)" })
  async setDefault(@CurrentUser() session: ServerSession, @Body() dto: VesselRefDto) {
    return { ok: true, ...(await this.vessels.setDefault(session, dto)) };
  }

  @Post("set-active")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعطيل/تفعيل وعاء (بدل الحذف)" })
  async setActive(@CurrentUser() session: ServerSession, @Body() dto: SetVesselActiveDto) {
    return { ok: true, ...(await this.vessels.setActive(session, dto)) };
  }

  @Post("balances")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Y11: رصيد كل (وعاء، عملة) من الأستاذ — أصلي، دفتري، وبسعر اليوم" })
  async balances(@CurrentUser() session: ServerSession, @Body() dto: VesselBalancesDto) {
    return { ok: true, ...(await this.vessels.getVesselBalances(session, dto)) };
  }
}
