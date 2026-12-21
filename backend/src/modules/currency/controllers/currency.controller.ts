import {
  Controller,
  Get,
  Patch,
  Post,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { CurrencyService } from "../services/currency.service";
import {
  CreateExchangeRateDto,
  EffectiveRateQueryDto,
  UpdateCurrencyDto,
} from "../dto/currency.dto";

@ApiTags("Currency")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("currency")
export class CurrencyController {
  constructor(private readonly currencyService: CurrencyService) {}

  @Get("currencies")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "قائمة العملات مع العملة الأساسية وآخر سعر صرف لكل عملة" })
  @ApiResponse({ status: 200, description: "قائمة العملات" })
  async listCurrencies(@CurrentUser() session: ServerSession) {
    const result = await this.currencyService.listCurrencies(session);
    return { ok: true, ...result };
  }

  @Patch("currencies")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل بيانات عملة (المالك/المدير)" })
  async updateCurrency(@CurrentUser() session: ServerSession, @Body() dto: UpdateCurrencyDto) {
    const currency = await this.currencyService.updateCurrency(session, dto);
    return { ok: true, currency };
  }

  @Get("rates")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "سجل أسعار الصرف التاريخي (مع فلترة اختيارية بالزوج)" })
  async listRates(
    @CurrentUser() session: ServerSession,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("limit") limit?: string,
  ) {
    const parsedLimit = limit ? Number(limit) : undefined;
    const rates = await this.currencyService.listRates(session, {
      from: from?.trim().toUpperCase() || undefined,
      to: to?.trim().toUpperCase() || undefined,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    });
    return { ok: true, rates };
  }

  @Post("rates")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إضافة سعر صرف جديد (Append-only — لا يُعدَّل القديم)" })
  @ApiResponse({ status: 201, description: "تمت إضافة سعر الصرف" })
  async createRate(@CurrentUser() session: ServerSession, @Body() dto: CreateExchangeRateDto) {
    const rate = await this.currencyService.createRate(session, dto);
    return { ok: true, rate };
  }

  @Get("rates/effective")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "السعر الفعّال لزوج عملتين بتاريخ (مباشر/معكوس/عابر)" })
  async effectiveRate(
    @CurrentUser() session: ServerSession,
    @Query() query: EffectiveRateQueryDto,
  ) {
    const result = await this.currencyService.getEffectiveRate(session, query);
    return { ok: true, ...result };
  }
}
