import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "@/core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "@/core/auth/decorators/current-user.decorator";
import { ServerSession } from "@/core/auth/session-context";
import { StockService } from "../services/stock.service";
import {
  DirectStockInDto,
  StockTransferDto,
  StockAdjustmentDto,
  CostingMethodDto,
} from "../dto/stock.dto";

@ApiTags("Stock")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("stock")
export class StockController {
  constructor(private readonly stockService: StockService) { }

  @Post("direct-in")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إدخال مخزني مباشر مع حساب التكلفة (مستودع/مدير/مالك)" })
  @ApiResponse({ status: 200, description: "تم الإدخال المخزني بنجاح" })
  async directStockIn(
    @CurrentUser() session: ServerSession,
    @Body() dto: DirectStockInDto,
  ) {
    return this.stockService.directStockIn(session, dto);
  }

  @Post("transfers")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء مناقلة مخزنية ذرية بين مستودعين" })
  @ApiResponse({ status: 201, description: "تم إنشاء وترحيل المناقلة بنجاح" })
  async createStockTransfer(
    @CurrentUser() session: ServerSession,
    @Body() dto: StockTransferDto,
  ) {
    const result = await this.stockService.createStockTransfer(session, dto);
    return { ok: true, ...result };
  }

  @Post("adjustments")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "ترحيل تسوية مخزنية مع القيد المحاسبي التوازني التلقائي" })
  @ApiResponse({ status: 201, description: "تم ترحيل التسوية المخزنية بنجاح" })
  async postStockAdjustment(
    @CurrentUser() session: ServerSession,
    @Body() dto: StockAdjustmentDto,
  ) {
    const result = await this.stockService.postStockAdjustment(session, dto);
    return { ok: true, ...result };
  }

  @Post("costing-method")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تحديد طريقة التكلفة المعتمدة للمنشأة (المالك فقط)" })
  @ApiResponse({ status: 200, description: "تم حفظ طريقة التكلفة بنجاح" })
  async setCompanyCostingMethod(
    @CurrentUser() session: ServerSession,
    @Body() dto: CostingMethodDto,
  ) {
    return this.stockService.setCompanyCostingMethod(session, dto);
  }
}
