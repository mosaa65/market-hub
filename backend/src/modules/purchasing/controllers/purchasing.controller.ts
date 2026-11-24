import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "@/core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "@/core/auth/decorators/current-user.decorator";
import { ServerSession } from "@/core/auth/session-context";
import { PurchasingService } from "../services/purchasing.service";
import { CreatePurchaseDto, CreatePurchaseReturnDto } from "../dto/purchasing.dto";

@ApiTags("Purchasing")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("purchasing")
export class PurchasingController {
  constructor(private readonly purchasingService: PurchasingService) { }

  @Post("invoices")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء فاتورة مشتريات ذرية مع توريد المخزون وحساب التكلفة" })
  @ApiResponse({ status: 201, description: "تم إنشاء فاتورة المشتريات بنجاح" })
  async createPurchase(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreatePurchaseDto,
  ) {
    const result = await this.purchasingService.createPurchase(session, dto);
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
}
