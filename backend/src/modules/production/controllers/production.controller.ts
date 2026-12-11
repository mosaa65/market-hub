import {
  Controller,
  Get,
  Post,
  Put,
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
import { ProductionService, SmartManufactureService } from "../services/production.service";
import {
  CreateProductionOrderDto,
  ReverseProductionOrderDto,
  SmartManufactureDto,
  UpdateProductionOrderDto,
} from "../dto/production.dto";

@ApiTags("Production")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("production")
export class ProductionController {
  constructor(private readonly productionService: ProductionService) {}

  @Get("cost-sources")
  @ApiOperation({ summary: "جلب بنود المصروفات المتاحة للرسملة والتحميل على أوامر الإنتاج" })
  async getCostSources(@CurrentUser() session: ServerSession) {
    return this.productionService.getCostSources(session);
  }

  @Get("orders/:orderId/cost-detail")
  @ApiOperation({ summary: "جلب تفاصيل تكلفة أمر الإنتاج ومصادرها ومخرجاتها" })
  async getOrderCostDetail(
    @CurrentUser() session: ServerSession,
    @Param("orderId") orderId: string,
  ) {
    return this.productionService.getOrderCostDetail(session, orderId);
  }

  @Get("orders/:orderId/edit-context")
  @ApiOperation({ summary: "جلب بيانات تشغيلة الإنتاج وحالة أهلية التعديل والنسخ السابقة" })
  async getOrderEditContext(
    @CurrentUser() session: ServerSession,
    @Param("orderId") orderId: string,
  ) {
    return this.productionService.getOrderEditContext(session, orderId);
  }

  @Get("orders/:orderId/revisions")
  @ApiOperation({ summary: "جلب سجل تعديلات تشغيلة الإنتاج (revisions)" })
  async getOrderRevisions(
    @CurrentUser() session: ServerSession,
    @Param("orderId") orderId: string,
  ) {
    return this.productionService.getOrderRevisions(session, orderId);
  }

  @Post("orders")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "تنفيذ وترحيل أمر إنتاج كامل (صرف خامات + مخرجات تامة + قيد محاسبي)" })
  @ApiResponse({ status: 201, description: "تم ترحيل أمر الإنتاج بنجاح" })
  async createAndPostOrder(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreateProductionOrderDto,
  ) {
    const result = await this.productionService.createAndPostProductionOrder(session, dto);
    return { ok: true, ...result };
  }

  @Put("orders/:orderId")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "تعديل أمر إنتاج مرحل ذرياً (عكس القيود والمخزون والدفعات ثم إعادة الترحيل)",
  })
  @ApiResponse({ status: 200, description: "تم تعديل أمر الإنتاج بنجاح" })
  async updateOrder(
    @CurrentUser() session: ServerSession,
    @Param("orderId") orderId: string,
    @Body() dto: UpdateProductionOrderDto,
  ) {
    const result = await this.productionService.updateProductionOrder(session, orderId, dto);
    return { ok: true, ...result };
  }

  @Post("orders/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "عكس أمر إنتاج مرحل" })
  @ApiResponse({ status: 200, description: "تم عكس أمر الإنتاج بنجاح" })
  async reverseOrder(
    @CurrentUser() session: ServerSession,
    @Body() dto: ReverseProductionOrderDto,
  ) {
    return this.productionService.reverseProductionOrder(session, dto);
  }
}

/** B2: التصنيع الذكي — يستبدل RPC المحذوف smart_manufacture. */
@ApiTags("Production")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("production")
export class SmartManufactureController {
  constructor(private readonly smartManufactureService: SmartManufactureService) {}

  @Post("smart-manufacture")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تصنيع ذكي: صرف حبوب بوحدة قياس + نواتج بتوزيع تكلفة نسبي (B2)" })
  @ApiResponse({ status: 200, description: "تم التصنيع بنجاح" })
  async smartManufacture(@CurrentUser() session: ServerSession, @Body() dto: SmartManufactureDto) {
    return this.smartManufactureService.smartManufacture(session, dto);
  }
}
