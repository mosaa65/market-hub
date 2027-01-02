import {
  Controller,
  Get,
  Patch,
  Post,
  Body,
  Query,
  Param,
  ParseUUIDPipe,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { CurrencyService } from "../services/currency.service";
import { FxService } from "../services/fx.service";
import {
  CreateExchangeRateDto,
  CreateCurrencyDto,
  EffectiveRateQueryDto,
  PostRevaluationDto,
  ReverseRevaluationDto,
  SetBaseCurrencyDto,
  UpdateCurrencyDto,
} from "../dto/currency.dto";

@ApiTags("Currency")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("currency")
export class CurrencyController {
  constructor(
    private readonly currencyService: CurrencyService,
    private readonly fxService: FxService,
  ) {}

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

  @Post("currencies")
  @HttpCode(HttpStatus.CREATED)
  async createCurrency(@CurrentUser() session: ServerSession, @Body() dto: CreateCurrencyDto) {
    const currency = await this.currencyService.createCurrency(session, dto);
    return { ok: true, currency };
  }

  @Patch("base-currency")
  @HttpCode(HttpStatus.OK)
  async setBaseCurrency(@CurrentUser() session: ServerSession, @Body() dto: SetBaseCurrencyDto) {
    const result = await this.currencyService.setBaseCurrency(session, dto.code);
    return { ok: true, ...result };
  }

  @Get("audit")
  @HttpCode(HttpStatus.OK)
  async listAudit(@CurrentUser() session: ServerSession, @Query("limit") limit?: string) {
    const parsedLimit = limit ? Number(limit) : undefined;
    const rows = await this.currencyService.listAudit(
      session,
      Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    );
    return { ok: true, audit: rows };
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

  @Get("revaluation")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "معاينة إعادة تقييم الأرصدة بعملة أجنبية (قراءة فقط)",
  })
  async previewRevaluation(@CurrentUser() session: ServerSession, @Query("date") date?: string) {
    const result = await this.fxService.previewRevaluation(session, {
      revaluationDate: date?.trim() || undefined,
    });
    return { ok: true, ...result };
  }

  @Get("revaluation/history")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "سجل عمليات إعادة تقييم فروق العملة (الأحدث أولاً)" })
  async listRevaluations(@CurrentUser() session: ServerSession, @Query("limit") limit?: string) {
    const parsed = limit ? Number(limit) : undefined;
    const result = await this.fxService.listRevaluations(session, {
      limit: Number.isFinite(parsed) ? parsed : undefined,
    });
    return { ok: true, ...result };
  }

  @Get("revaluation/:id/lines")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "سطور عملية إعادة تقييم واحدة" })
  async getRevaluationLines(
    @CurrentUser() session: ServerSession,
    @Param("id", new ParseUUIDPipe()) id: string,
  ) {
    const result = await this.fxService.getRevaluationLines(session, id);
    return { ok: true, ...result };
  }

  @Post("revaluation")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "إعادة تقييم أرصدة بعملة أجنبية (Unrealized FX) بترحيل قيد متوازن",
  })
  @ApiResponse({ status: 201, description: "تمت إعادة التقييم وترحيل القيد" })
  async postRevaluation(@CurrentUser() session: ServerSession, @Body() dto: PostRevaluationDto) {
    const result = await this.fxService.postRevaluation(session, dto as any);
    return { ok: true, ...result };
  }

  @Post("revaluation/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "عكس قيد إعادة تقييم عملة مرحّل",
  })
  @ApiResponse({ status: 200, description: "تم عكس إعادة التقييم" })
  async reverseRevaluation(
    @CurrentUser() session: ServerSession,
    @Body() dto: ReverseRevaluationDto,
  ) {
    const result = await this.fxService.reverseRevaluation(session, {
      revaluationId: dto.revaluationId,
      reason: dto.reason,
      reversalDate: dto.reversalDate ?? undefined,
    });
    return { ok: true, ...result };
  }
}
