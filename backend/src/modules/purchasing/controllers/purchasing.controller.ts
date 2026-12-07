import {
  Controller,
  Get,
  Post,
  Put,
  Param,
  ParseUUIDPipe,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { PurchasingService } from "../services/purchasing.service";
import {
  CreatePurchaseDto,
  CreatePurchaseReturnDto,
  UpdatePurchaseDto,
} from "../dto/purchasing.dto";

@ApiTags("Purchasing")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("purchasing")
export class PurchasingController {
  constructor(private readonly purchasingService: PurchasingService) {}

  @Post("invoices")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء فاتورة مشتريات ذرية مع توريد المخزون وحساب التكلفة" })
  @ApiResponse({ status: 201, description: "تم إنشاء فاتورة المشتريات بنجاح" })
  async createPurchase(@CurrentUser() session: ServerSession, @Body() dto: CreatePurchaseDto) {
    const result = await this.purchasingService.createPurchase(session, dto);
    return { ok: true, ...result };
  }

  @Get("invoices/:id/edit-context")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "جلب بيانات فاتورة المشتريات للتعديل مع فحص الأهلية وسجل المراجعات" })
  async getPurchaseEditContext(
    @CurrentUser() session: ServerSession,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    return this.purchasingService.getPurchaseEditContext(session, id);
  }

  @Get("invoices/:id/revisions")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "جلب سجل تعديلات فاتورة المشتريات" })
  async getPurchaseRevisions(
    @CurrentUser() session: ServerSession,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    return this.purchasingService.getPurchaseRevisions(session, id);
  }

  @Put("invoices/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "تعديل فاتورة مشتريات معتمدة ذرياً مع عكس وإعادة ترحيل القيود والمخزون",
  })
  @ApiResponse({ status: 200, description: "تم تعديل فاتورة المشتريات بنجاح" })
  async updatePurchase(
    @CurrentUser() session: ServerSession,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePurchaseDto,
  ) {
    const result = await this.purchasingService.updatePurchase(session, id, dto);
    return { ok: true, ...result };
  }

  @Post("returns")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء مرتجع مشتريات ذري وخصم المخزون" })
  @ApiResponse({ status: 201, description: "تم إنشاء مرتجع المشتريات بنجاح" })
  async createPurchaseReturn(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreatePurchaseReturnDto,
  ) {
    const result = await this.purchasingService.createPurchaseReturn(session, dto);
    return { ok: true, ...result };
  }

  @Post("landed-costs/candidates")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "جلب فواتير وأنواع تكاليف المشتريات المؤهلة" })
  async getLandedCostCandidates(
    @CurrentUser() session: ServerSession,
    @Body()
    body: {
      warehouseId?: string | null;
      supplierId?: string | null;
      includeInvoiceId?: string | null;
    },
  ) {
    return this.purchasingService.getLandedCostCandidates(
      session,
      body.warehouseId,
      body.supplierId,
      body.includeInvoiceId,
    );
  }

  @Post("landed-costs/preview")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "معاينة توزيع تكاليف المشتريات الإضافية" })
  async previewLandedCostAllocation(@CurrentUser() session: ServerSession, @Body() body: any) {
    const result = await this.purchasingService.previewLandedCostAllocation(session, body);
    return { ok: true, result };
  }

  @Post("landed-costs/vouchers")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء مستند تكاليف مشتريات إضافية" })
  async createLandedCostVoucher(@CurrentUser() session: ServerSession, @Body() body: any) {
    const result = await this.purchasingService.createLandedCostVoucher(session, body);
    return { ok: true, ...result };
  }

  @Post("landed-costs/vouchers/post")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "ترحيل مستند تكاليف مشتريات إضافية" })
  async postLandedCostVoucher(
    @CurrentUser() session: ServerSession,
    @Body() body: { voucherId: string },
  ) {
    const result = await this.purchasingService.postLandedCostVoucher(session, body.voucherId);
    return { ok: true, ...result };
  }
}
