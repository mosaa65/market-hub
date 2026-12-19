import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { MillingService } from "../services/milling.service";
import {
  CustodyIntakeDto,
  CustodyMillingDto,
  CustodyDeliveryDto,
  CustodyDeliveryBatchDto,
  CustodyIntakeMultiDto,
  CustodyMillingMultiDto,
  CustodyDeliveryMultiDto,
  CustodyAdjustmentDto,
  CustodyLinkInvoiceDto,
  MillingDocumentProcessDto,
  MillingServiceDocumentDto,
  UpdateMillingIntakeDto,
  UpdateMillingDeliveryDto,
  ReverseMillingOperationDto,
  UpdateMillingOperationDto,
} from "../dto/milling.dto";

@ApiTags("Milling")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("milling")
export class MillingController {
  constructor(private readonly millingService: MillingService) {}

  @Post("operations/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "عكس عملية طحن كاملة: إعادة الحبوب وسحب النواتج من الأمانة + إعادة الوقود وعكس القيود",
  })
  async reverseOperation(
    @CurrentUser() session: ServerSession,
    @Body() dto: ReverseMillingOperationDto,
  ) {
    return this.millingService.reverseMillingOperation(session, dto);
  }

  @Get("operations/:operationNumber/edit-context")
  @ApiOperation({ summary: "سياق تعديل عملية طحن: الحبوب والنواتج والتكاليف والنسخة" })
  async getOperationEditContext(
    @CurrentUser() session: ServerSession,
    @Param("operationNumber") operationNumber: string,
  ) {
    return this.millingService.getOperationEditContext(session, operationNumber);
  }

  @Get("operations/:operationNumber/revisions")
  @ApiOperation({ summary: "سجل تعديلات عملية الطحن" })
  async getOperationRevisions(
    @CurrentUser() session: ServerSession,
    @Param("operationNumber") operationNumber: string,
  ) {
    return this.millingService.getOperationRevisions(session, operationNumber);
  }

  @Patch("operations/:operationNumber")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل عملية طحن معتمدة بنسخة جديدة وسبب إلزامي" })
  async updateOperation(
    @CurrentUser() session: ServerSession,
    @Param("operationNumber") operationNumber: string,
    @Body() dto: UpdateMillingOperationDto,
  ) {
    return this.millingService.updateMillingOperation(session, operationNumber, dto);
  }

  @Post("custody/intake")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "استلام حبوب أمانات من عميل وتوثيق الوزن والأكياس" })
  @ApiResponse({ status: 201, description: "تم تسجيل استلام أمانات الحبوب بنجاح" })
  async custodyIntake(@CurrentUser() session: ServerSession, @Body() dto: CustodyIntakeDto) {
    const result = await this.millingService.custodyIntake(session, dto);
    return { ok: true, ...result };
  }

  @Post("custody/process")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "طحن حبوب الأمانات وتحويلها إلى نواتج (دقيق/ردة) في رصيد العميل" })
  @ApiResponse({ status: 200, description: "تمت معالجة الطحن بنجاح" })
  async custodyMilling(@CurrentUser() session: ServerSession, @Body() dto: CustodyMillingDto) {
    return this.millingService.custodyMilling(session, dto);
  }

  @Post("custody/delivery")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تسليم نواتج الطحن أو الأمانات للعميل وخصمها من الرصيد" })
  @ApiResponse({ status: 201, description: "تم توثيق تسليم الأمانات بنجاح" })
  async custodyDelivery(@CurrentUser() session: ServerSession, @Body() dto: CustodyDeliveryDto) {
    const result = await this.millingService.custodyDelivery(session, dto);
    return { ok: true, ...result };
  }

  @Post("custody/delivery-multi")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تسليم أمانات متعدد الأصناف بسند واحد وبمعاملة واحدة" })
  async custodyDeliveryBatch(
    @CurrentUser() session: ServerSession,
    @Body() dto: CustodyDeliveryBatchDto,
  ) {
    const result = await this.millingService.custodyDeliveryBatch(session, dto);
    return { ok: true, ...result };
  }

  /* ── B1: العمليات متعددة الأصناف والتعديل والربط والمستندات ── */

  @Post("custody/intake-multi")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "استلام أمانة متعدد الأصناف بسند واحد (B1)" })
  async custodyIntakeMulti(
    @CurrentUser() session: ServerSession,
    @Body() dto: CustodyIntakeMultiDto,
  ) {
    return this.millingService.custodyIntakeMulti(session, dto);
  }

  @Post("custody/milling-multi")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "طحن متعدد الأصناف: عدة حبوب صرفاً وعدة نواتج دخولاً (B1)" })
  async custodyMillingMulti(
    @CurrentUser() session: ServerSession,
    @Body() dto: CustodyMillingMultiDto,
  ) {
    return this.millingService.custodyMillingMulti(session, dto);
  }

  @Post("documents/delivery")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسليم متعدد الأصناف من مستند إذن صرف معتمد وإغلاقه (B1)" })
  async documentsDelivery(
    @CurrentUser() session: ServerSession,
    @Body() dto: CustodyDeliveryMultiDto,
  ) {
    return this.millingService.custodyDeliveryMulti(session, dto);
  }

  @Post("custody/adjustment")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تعديل أمانة بإشارة صريحة وسبب إلزامي (B1)" })
  async custodyAdjustment(
    @CurrentUser() session: ServerSession,
    @Body() dto: CustodyAdjustmentDto,
  ) {
    return this.millingService.custodyAdjustment(session, dto);
  }

  @Post("documents/link-invoice")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "ربط مستند أمانة بفاتورة مبيعات رسمية (B1)" })
  async documentsLinkInvoice(
    @CurrentUser() session: ServerSession,
    @Body() dto: CustodyLinkInvoiceDto,
  ) {
    return this.millingService.linkCustodyInvoice(session, dto);
  }

  @Post("documents/process")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "معالجة مستند خدمة مطحنة: صرف حبوب + دخول نواتج (B1)" })
  async documentsProcess(
    @CurrentUser() session: ServerSession,
    @Body() dto: MillingDocumentProcessDto,
  ) {
    return this.millingService.processMillingDocument(session, dto);
  }

  @Post("documents/service")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "فاتورة خدمة مطحنة كاملة: استلام + فاتورة + دفتر + قيد (B1)" })
  async createServiceDocument(
    @CurrentUser() session: ServerSession,
    @Body() dto: MillingServiceDocumentDto,
  ) {
    return this.millingService.createServiceDocument(session, dto);
  }

  @Get("documents/service/:id/edit-context")
  @ApiOperation({ summary: "جلب سياق تعديل سند استلام المطحنة وفاتورة الأجور والعوائق" })
  async getIntakeEditContext(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.millingService.getIntakeEditContext(session, id);
  }

  @Get("documents/service/:id/revisions")
  @ApiOperation({ summary: "سجل مراجعات وتعديلات سند استلام المطحنة" })
  async getIntakeRevisions(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.millingService.getIntakeRevisions(session, id);
  }

  @Patch("documents/service/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل سند استلام المطحنة ذرياً (عكس وإعادة ترحيل + سجل تدقيق)" })
  async updateIntake(
    @CurrentUser() session: ServerSession,
    @Param("id") id: string,
    @Body() dto: UpdateMillingIntakeDto,
  ) {
    return this.millingService.updateIntake(session, id, dto);
  }

  @Get("custody/delivery/:id/edit-context")
  @ApiOperation({ summary: "جلب سياق تعديل سند تسليم أمانات المطحنة" })
  async getDeliveryEditContext(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.millingService.getDeliveryEditContext(session, id);
  }

  @Get("custody/delivery/:id/revisions")
  @ApiOperation({ summary: "سجل مراجعات وتعديلات سند تسليم أمانات المطحنة" })
  async getDeliveryRevisions(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.millingService.getDeliveryRevisions(session, id);
  }

  @Patch("custody/delivery/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل سند تسليم أمانات المطحنة ذرياً مع فحص الأرصدة والتدقيق" })
  async updateDelivery(
    @CurrentUser() session: ServerSession,
    @Param("id") id: string,
    @Body() dto: UpdateMillingDeliveryDto,
  ) {
    return this.millingService.updateDelivery(session, id, dto);
  }
}
