import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "@/core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "@/core/auth/decorators/current-user.decorator";
import { ServerSession } from "@/core/auth/session-context";
import { SalesService } from "../services/sales.service";
import {
  CreateSaleDto,
  CreateSalesReturnDto,
  AdjustLoyaltyDto,
} from "../dto/sales.dto";

@ApiTags("Sales")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("sales")
export class SalesController {
  constructor(private readonly salesService: SalesService) { }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء فاتورة بيع ذرية مع قيود المخزون والحسابات" })
  @ApiResponse({ status: 201, description: "تم إنشاء الفاتورة بنجاح" })
  async createSale(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreateSaleDto,
  ) {
    const result = await this.salesService.createSale(session, dto);
    return { ok: true, ...result };
  }

  @Post("returns")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء مرتجع مبيعات ذري مع إعادة المخزون" })
  @ApiResponse({ status: 201, description: "تم إنشاء المرتجع بنجاح" })
  async createSalesReturn(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreateSalesReturnDto,
  ) {
    const result = await this.salesService.createSalesReturn(session, dto);
    return { ok: true, ...result };
  }

  @Post("loyalty/adjust")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل رصيد نقاط الولاء للعميل (اكتساب/استبدال/تعديل)" })
  @ApiResponse({ status: 200, description: "تم تحديث نقاط الولاء بنجاح" })
  async adjustLoyalty(
    @CurrentUser() session: ServerSession,
    @Body() dto: AdjustLoyaltyDto,
  ) {
    const result = await this.salesService.adjustLoyalty(session, dto);
    return { ok: true, ...result };
  }
}
