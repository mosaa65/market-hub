import { Controller, Get, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { TreasuryService } from "../services/treasury.service";
import { VoucherEditingService } from "../services/voucher-editing.service";
import {
  VoucherEditContextDto,
  EditCustomerPaymentDto,
  EditSupplierPaymentDto,
  EditPostedTreasuryVoucherDto,
} from "../dto/voucher-editing.dto";
import {
  RecordCustomerPaymentDto,
  RecordSupplierPaymentDto,
  RecordTreasuryTransferDto,
  ClearChequeDto,
  BounceChequeDto,
  RecalcCustomerBalanceDto,
  RefundCustomerCreditDto,
  RefundSupplierAdvanceDto,
  RecordCustomerAdvancePaymentDto,
  RecordCustomerPaymentSplitsDto,
} from "../dto/treasury.dto";
import {
  SaveTreasuryVoucherDto,
  PostTreasuryVoucherDto,
  ReverseTreasuryVoucherDto,
} from "../dto/vouchers.dto";
import {
  CreatePaymentMethodDto,
  UpdatePaymentMethodIdentityDto,
  RemovePaymentMethodDto,
  SetPaymentMethodDefaultAccountDto,
} from "../dto/payment-methods.dto";

@ApiTags("Treasury")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("treasury")
export class TreasuryController {
  constructor(
    private readonly treasuryService: TreasuryService,
    private readonly voucherEditingService: VoucherEditingService,
  ) {}

  /* ───── تعديل السندات المعتمدة (عكس القيد وإعادة الترحيل) ───── */

  @Post("voucher-edits/context")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "سياق تعديل سند: رقم المراجعة والموانع واللقطة الحالية" })
  async getVoucherEditContext(
    @CurrentUser() session: ServerSession,
    @Body() dto: VoucherEditContextDto,
  ) {
    const context = await this.voucherEditingService.getEditContext(
      session,
      dto as Required<VoucherEditContextDto>,
    );
    return { ok: true, context };
  }

  @Post("voucher-edits/revisions")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "سجل مراجعات سند قبض/صرف" })
  async listVoucherRevisions(
    @CurrentUser() session: ServerSession,
    @Body() dto: VoucherEditContextDto,
  ) {
    const revisions = await this.voucherEditingService.listRevisions(
      session,
      dto as Required<VoucherEditContextDto>,
    );
    return { ok: true, revisions };
  }

  @Post("customer-payments/edit")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل سند قبض عميل معتمد (عكس القيد وإعادة الترحيل)" })
  async editCustomerPayment(
    @CurrentUser() session: ServerSession,
    @Body() dto: EditCustomerPaymentDto,
  ) {
    const result = await this.voucherEditingService.editCustomerPayment(session, dto);
    return { ok: true, ...result };
  }

  @Post("supplier-payments/edit")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل سند صرف مورد معتمد (عكس القيد وإعادة الترحيل)" })
  async editSupplierPayment(
    @CurrentUser() session: ServerSession,
    @Body() dto: EditSupplierPaymentDto,
  ) {
    const result = await this.voucherEditingService.editSupplierPayment(session, dto);
    return { ok: true, ...result };
  }

  @Post("vouchers/edit-posted")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل سند قبض/صرف عام مرحّل (عكس القيد وإعادة الترحيل)" })
  async editPostedTreasuryVoucher(
    @CurrentUser() session: ServerSession,
    @Body() dto: EditPostedTreasuryVoucherDto,
  ) {
    const result = await this.voucherEditingService.editPostedTreasuryVoucher(session, dto);
    return { ok: true, ...result };
  }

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

  @Post("customer-payment-splits")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تحصيل مجزأ من عميل بعدة طرق دفع مع توزيع تلقائي" })
  async recordCustomerPaymentSplits(
    @CurrentUser() session: ServerSession,
    @Body() dto: RecordCustomerPaymentSplitsDto,
  ) {
    const result = await this.treasuryService.recordCustomerPaymentSplits(session, dto);
    return { ok: true, ...result };
  }

  @Post("customer-refunds")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "سند صرف عميل من رصيده الدائن" })
  @ApiResponse({ status: 201, description: "تم تسجيل سند صرف العميل بنجاح" })
  async refundCustomerCredit(
    @CurrentUser() session: ServerSession,
    @Body() dto: RefundCustomerCreditDto,
  ) {
    const result = await this.treasuryService.refundCustomerCredit(session, dto);
    return { ok: true, ...result };
  }

  @Post("supplier-refunds")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "سند قبض من مورد لاسترداد رصيد مدفوع له مقدمًا" })
  @ApiResponse({ status: 201, description: "تم تسجيل سند استرداد المورد بنجاح" })
  async refundSupplierAdvance(
    @CurrentUser() session: ServerSession,
    @Body() dto: RefundSupplierAdvanceDto,
  ) {
    const result = await this.treasuryService.refundSupplierAdvance(session, dto);
    return { ok: true, ...result };
  }

  @Post("customer-advance-payments")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تسجيل دفعة مقدمة من عميل مع توزيعها على أقدم الفواتير المفتوحة" })
  @ApiResponse({ status: 201, description: "تم تسجيل الدفعة المقدمة بنجاح" })
  async recordCustomerAdvancePayment(
    @CurrentUser() session: ServerSession,
    @Body() dto: RecordCustomerAdvancePaymentDto,
  ) {
    const result = await this.treasuryService.recordCustomerAdvancePayment(session, dto);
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

  @Post("transfers")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تحويل مالي بين الصناديق والحسابات البنكية والمحافظ مع القيد" })
  @ApiResponse({ status: 201, description: "تم تسجيل التحويل المالي بنجاح" })
  async recordTreasuryTransfer(
    @CurrentUser() session: ServerSession,
    @Body() dto: RecordTreasuryTransferDto,
  ) {
    const result = await this.treasuryService.recordTreasuryTransfer(session, dto);
    return { ok: true, ...result };
  }

  @Post("cheques/clear")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تحصيل شيك بنكي وترحيل قيد التحصيل" })
  @ApiResponse({ status: 200, description: "تم تحصيل الشيك بنجاح" })
  async clearCheque(@CurrentUser() session: ServerSession, @Body() dto: ClearChequeDto) {
    return this.treasuryService.clearCheque(session, dto);
  }

  @Post("cheques/bounce")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسجيل ارتداد شيك وإلغاء أثر السداد" })
  @ApiResponse({ status: 200, description: "تم تسجيل ارتداد الشيك بنجاح" })
  async bounceCheque(@CurrentUser() session: ServerSession, @Body() dto: BounceChequeDto) {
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

  @Post("vouchers")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حفظ مسودة سند قبض أو صرف عام (إنشاء أو تحديث)" })
  async saveTreasuryVoucher(
    @CurrentUser() session: ServerSession,
    @Body() dto: SaveTreasuryVoucherDto,
  ) {
    const res = await this.treasuryService.saveTreasuryVoucherDraft(session, dto);
    return { ok: true, ...res };
  }

  @Post("vouchers/post")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد وترحيل سند قبض/صرف عام مع إنشاء القيد المحاسبي" })
  async postTreasuryVoucher(
    @CurrentUser() session: ServerSession,
    @Body() dto: PostTreasuryVoucherDto,
  ) {
    const res = await this.treasuryService.postTreasuryVoucher(session, dto);
    return { ok: true, ...res };
  }

  @Post("vouchers/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إلغاء وعكس سند قبض/صرف عام مرحّل مع عكس قيده" })
  async reverseTreasuryVoucher(
    @CurrentUser() session: ServerSession,
    @Body() dto: ReverseTreasuryVoucherDto,
  ) {
    const res = await this.treasuryService.reverseTreasuryVoucher(session, dto);
    return { ok: true, ...res };
  }

  /* ================= طرق الدفع (Payment Methods) ================= */

  @Get("payment-method-linkage")
  @ApiOperation({ summary: "جلب ربط طرق الدفع بحساب دفتر الأستاذ وصحتها المالية" })
  async paymentMethodLinkage() {
    const linkage = await this.treasuryService.getPaymentMethodAccountLinkage();
    return { ok: true, linkage };
  }

  @Post("payment-methods")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء طريقة دفع جديدة للمنشأة (owner/manager/superadmin)" })
  async createPaymentMethod(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreatePaymentMethodDto,
  ) {
    const res = await this.treasuryService.createPaymentMethod(session, dto);
    return { ok: true, ...res };
  }

  @Post("payment-methods/identity")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تحديث هوية طريقة الدفع (الاسم والأيقونة)" })
  async updatePaymentMethodIdentity(
    @CurrentUser() session: ServerSession,
    @Body() dto: UpdatePaymentMethodIdentityDto,
  ) {
    const res = await this.treasuryService.updatePaymentMethodIdentity(session, dto);
    return { ok: true, res };
  }

  @Post("payment-methods/remove")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف طريقة دفع غير نظامية غير مستخدمة" })
  async removePaymentMethod(
    @CurrentUser() session: ServerSession,
    @Body() dto: RemovePaymentMethodDto,
  ) {
    const res = await this.treasuryService.removePaymentMethod(session, dto.id);
    return { ok: true, ...res };
  }

  @Post("payment-methods/default-account")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعيين الحساب الافتراضي لطريقة الدفع" })
  async setPaymentMethodDefaultAccount(
    @CurrentUser() session: ServerSession,
    @Body() dto: SetPaymentMethodDefaultAccountDto,
  ) {
    const res = await this.treasuryService.setPaymentMethodDefaultAccount(
      session,
      dto.methodId,
      dto.accountId,
    );
    return { ok: true, res };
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
