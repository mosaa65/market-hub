import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { StockService, StockConversionService } from "../services/stock.service";
import {
  DirectStockInDto,
  StockTransferDto,
  StockAdjustmentDto,
  CostingMethodDto,
  ConvertStockDto,
} from "../dto/stock.dto";

@ApiTags("Stock")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("stock")
export class StockController {
  constructor(private readonly stockService: StockService) {}

  @Post("direct-in")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إدخال مخزني مباشر مع حساب التكلفة (مستودع/مدير/مالك)" })
  @ApiResponse({ status: 200, description: "تم الإدخال المخزني بنجاح" })
  async directStockIn(@CurrentUser() session: ServerSession, @Body() dto: DirectStockInDto) {
    return this.stockService.directStockIn(session, dto);
  }

  @Post("transfers")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء مناقلة مخزنية ذرية بين مستودعين" })
  @ApiResponse({ status: 201, description: "تم إنشاء وترحيل المناقلة بنجاح" })
  async createStockTransfer(@CurrentUser() session: ServerSession, @Body() dto: StockTransferDto) {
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

  @Post("opening-balances")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء مستند أرصدة أول المدة" })
  async createOpeningBalance(@CurrentUser() session: ServerSession, @Body() body: any) {
    return this.stockService.createOpeningBalance(session, body);
  }

  @Post("opening-balances/update")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تحديث مستند أرصدة أول المدة" })
  async updateOpeningBalance(@CurrentUser() session: ServerSession, @Body() body: any) {
    return this.stockService.updateOpeningBalance(session, body);
  }

  @Post("opening-balances/post")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "ترحيل مستند أرصدة أول المدة" })
  async postOpeningBalance(
    @CurrentUser() session: ServerSession,
    @Body() body: { documentId: string },
  ) {
    return this.stockService.postOpeningBalance(session, body.documentId);
  }

  @Post("opening-balances/adjust")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل مستند أرصدة أول المدة المرحّل بقيد تسوية بالفرق" })
  async adjustPostedOpeningBalance(
    @CurrentUser() session: ServerSession,
    @Body()
    body: {
      documentId: string;
      effectiveDate?: string | null;
      lines: unknown;
      notes?: string | null;
      reason: string;
    },
  ) {
    return this.stockService.adjustPostedOpeningBalance(session, body);
  }

  @Post("opening-balances/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "عكس مستند أرصدة أول المدة" })
  async reverseOpeningBalance(
    @CurrentUser() session: ServerSession,
    @Body() body: { documentId: string; reason: string },
  ) {
    return this.stockService.reverseOpeningBalance(session, body);
  }
}

@ApiTags("Stock")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("stock")
export class StockConversionController {
  constructor(private readonly stockConversionService: StockConversionService) {}

  /** B2: تحويل مخزني بعدّ المنتجات — يستبدل RPC المحذوف convert_stock. */
  @Post("convert")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تحويل مخزني: صرف المصدر + توريد النواتج + فاقد اختياري (B2)" })
  @ApiResponse({ status: 200, description: "تم التحويل المخزني بنجاح" })
  async convertStock(@CurrentUser() session: ServerSession, @Body() dto: ConvertStockDto) {
    return this.stockConversionService.convertStock(session, dto);
  }
}
