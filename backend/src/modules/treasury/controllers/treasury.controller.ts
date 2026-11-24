import { Controller, Get, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "@/core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "@/core/auth/decorators/current-user.decorator";
import { ServerSession } from "@/core/auth/session-context";
import { TreasuryService } from "../services/treasury.service";
import {
  RecordCustomerPaymentDto,
  RecordSupplierPaymentDto,
  ClearChequeDto,
  BounceChequeDto,
  RecalcCustomerBalanceDto,
} from "../dto/treasury.dto";

@ApiTags("Treasury")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("treasury")
export class TreasuryController {
  constructor(private readonly treasuryService: TreasuryService) { }

  @Post("customer-payments")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تسجيل سند قبض من عميل مع قيد اليومية وتحديث الرصيد" })
  @ApiResponse({ status: 201, description: "تم تسجيل سند القبض بنجاح" })
  async recordCustomerPayment(
    @CurrentUser() session: ServerSession,
    @Body() dto: RecordCustomerPaymentDto,
  ) {
    const result = await this.treasuryService.recordCustomerPayment(session, dto);
    return { ok: true, ...result };
  }

  @Post("supplier-payments")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تسجيل سند صرف لمورد مع قيد اليومية وتحديث الرصيد" })
  @ApiResponse({ status: 201, description: "تم تسجيل سند الصرف بنجاح" })
  async recordSupplierPayment(
    @CurrentUser() session: ServerSession,
    @Body() dto: RecordSupplierPaymentDto,
  ) {
    const result = await this.treasuryService.recordSupplierPayment(session, dto);
    return { ok: true, ...result };
  }

  @Post("cheques/clear")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تحصيل شيك بنكي وترحيل قيد التحصيل" })
  @ApiResponse({ status: 200, description: "تم تحصيل الشيك بنجاح" })
  async clearCheque(
    @CurrentUser() session: ServerSession,
    @Body() dto: ClearChequeDto,
  ) {
    return this.treasuryService.clearCheque(session, dto);
  }

  @Post("cheques/bounce")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسجيل ارتداد شيك وإلغاء أثر السداد" })
  @ApiResponse({ status: 200, description: "تم تسجيل ارتداد الشيك بنجاح" })
  async bounceCheque(
    @CurrentUser() session: ServerSession,
    @Body() dto: BounceChequeDto,
  ) {
    return this.treasuryService.bounceCheque(session, dto);
  }

  @Post("recalculate-customer-balance")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إعادة احتساب وتدقيق رصيد العميل من دفتر الأستاذ" })
  @ApiResponse({ status: 200, description: "تمت إعادة احتساب الرصيد بنجاح" })
  async recalculateCustomerBalance(
    @CurrentUser() session: ServerSession,
    @Body() dto: RecalcCustomerBalanceDto,
  ) {
    const result = await this.treasuryService.recalculateCustomerBalance(session, dto);
    return { ok: true, ...result };
  }

  @Get("cashboxes")
  @ApiOperation({ summary: "جلب قائمة الصناديق النشطة المرتبطة بالحسابات المالية" })
  @ApiResponse({ status: 200, description: "تم جلب الصناديق بنجاح" })
  async getCashboxes() {
    const cashboxes = await this.treasuryService.getCashboxes();
    return { ok: true, cashboxes };
  }

  @Get("bank-accounts")
  @ApiOperation({ summary: "جلب قائمة الحسابات البنكية والمحافظ الإلكترونية النشطة" })
  @ApiResponse({ status: 200, description: "تم جلب الحسابات بنجاح" })
  async getCompanyBankAccounts() {
    const accounts = await this.treasuryService.getCompanyBankAccounts();
    return { ok: true, accounts };
  }

  @Get("postable-asset-accounts")
  @ApiOperation({ summary: "جلب الحسابات المالية القابلة للترحيل (أصول ونقدية)" })
  @ApiResponse({ status: 200, description: "تم جلب الحسابات بنجاح" })
  async getPostableAssetAccounts() {
    const accounts = await this.treasuryService.getPostableAssetAccounts();
    return { ok: true, accounts };
  }
}
