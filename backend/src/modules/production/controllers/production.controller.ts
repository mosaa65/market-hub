import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { ProductionService, SmartManufactureService } from "../services/production.service";
import {
  CreateProductionOrderDto,
  ReverseProductionOrderDto,
  SmartManufactureDto,
} from "../dto/production.dto";

@ApiTags("Production")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("production")
export class ProductionController {
  constructor(private readonly productionService: ProductionService) {}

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
