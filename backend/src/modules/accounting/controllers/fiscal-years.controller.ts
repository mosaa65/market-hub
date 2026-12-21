import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { FiscalYearService } from "../services/fiscal-year.service";
import { CloseFiscalYearDto, OpenFiscalYearDto, ReopenFiscalYearDto } from "../dto/fiscal-year.dto";
import { SetPeriodStatusDto } from "../dto/journal-entry.dto";

function drawingsTarget(v: string | undefined): "NONE" | "3111" | "3911" {
  return v === "3111" || v === "3911" ? v : "NONE";
}

@ApiTags("Accounting · Fiscal years")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("accounting")
export class FiscalYearsController {
  constructor(private readonly fiscal: FiscalYearService) {}

  @Get("fiscal-years")
  @ApiOperation({ summary: "ملخص السنوات المالية وحالتها ونتيجتها" })
  async overview(@CurrentUser() session: ServerSession) {
    return this.fiscal.overview(session);
  }

  @Get("fiscal-years/events")
  @ApiOperation({ summary: "سجل أحداث الفتح والإقفال" })
  async events(@CurrentUser() session: ServerSession, @Query("year") year?: string) {
    const y = year ? Number(year) : null;
    return this.fiscal.events(session, Number.isInteger(y) ? y : null);
  }

  @Get("fiscal-years/:year/preview")
  @ApiOperation({ summary: "فحص جاهزية الإقفال ومعاينة قيد الإقفال دون أي كتابة" })
  async preview(
    @CurrentUser() session: ServerSession,
    @Param("year", ParseIntPipe) year: number,
    @Query("drawingsTarget") target?: string,
  ) {
    return this.fiscal.preview(session, year, drawingsTarget(target));
  }

  @Post("fiscal-years/open")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "فتح سنة مالية بإنشاء فتراتها الاثنتي عشرة" })
  async open(@CurrentUser() session: ServerSession, @Body() dto: OpenFiscalYearDto) {
    return { ok: true, ...(await this.fiscal.openYear(session, dto)) };
  }

  @Post("fiscal-years/close")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "الإقفال السنوي الرسمي: قيد إقفال + قفل الفترات + فتح السنة التالية" })
  async close(@CurrentUser() session: ServerSession, @Body() dto: CloseFiscalYearDto) {
    return { ok: true, ...(await this.fiscal.closeYear(session, dto)) };
  }

  @Post("fiscal-years/reopen")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إعادة فتح سنة مقفلة (المالك فقط) بقيد عكسي وسبب مكتوب" })
  async reopen(@CurrentUser() session: ServerSession, @Body() dto: ReopenFiscalYearDto) {
    return { ok: true, ...(await this.fiscal.reopenYear(session, dto)) };
  }

  @Post("fiscal-periods/status")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "فتح أو إقفال فترة مالية شهرية" })
  async setPeriodStatus(@CurrentUser() session: ServerSession, @Body() dto: SetPeriodStatusDto) {
    const res = await this.fiscal.setPeriodStatus(session, dto);
    return { ok: true, ...res, message: "تم تغيير حالة الفترة المالية بنجاح" };
  }
}
