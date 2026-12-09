import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { TerminationsService } from "../services/terminations.service";
import {
  CreateTerminationDto,
  SettleTerminationDto,
  TerminationActionDto,
  TerminationListDto,
} from "../dto/terminations.dto";

@ApiTags("HR — Terminations")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class TerminationsController {
  constructor(private readonly terminations: TerminationsService) { }

  @Get("terminations")
  @ApiOperation({ summary: "سجل إنهاء الخدمة" })
  async list(@CurrentUser() session: ServerSession, @Query() query: TerminationListDto) {
    const result = await this.terminations.list(session, query);
    return { ok: true, ...result };
  }

  @Get("terminations/preview")
  @ApiOperation({ summary: "معاينة التسوية النهائية لموظف" })
  async preview(
    @CurrentUser() session: ServerSession,
    @Query("employee_id") employeeId: string,
    @Query("last_working_day") lastWorkingDay: string,
  ) {
    const result = await this.terminations.preview(session, employeeId, lastWorkingDay);
    return { ok: true, ...result };
  }

  @Get("terminations/:id")
  @ApiOperation({ summary: "تفاصيل إنهاء" })
  async detail(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.terminations.detail(session, id);
    return { ok: true, ...result };
  }

  @Post("terminations")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء إنهاء خدمة (يحسب التسوية)" })
  async create(@CurrentUser() session: ServerSession, @Body() dto: CreateTerminationDto) {
    return this.terminations.create(session, dto);
  }

  @Post("terminations/approve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد الإنهاء" })
  async approve(@CurrentUser() session: ServerSession, @Body() dto: TerminationActionDto) {
    return this.terminations.approve(session, dto);
  }

  @Post("terminations/settle")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسوية نهائية (P-06 + الدفع)" })
  async settle(@CurrentUser() session: ServerSession, @Body() dto: SettleTerminationDto) {
    return this.terminations.settle(session, dto);
  }

  @Post("terminations/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إلغاء إنهاء مسودة" })
  async cancel(@CurrentUser() session: ServerSession, @Body() dto: TerminationActionDto) {
    return this.terminations.cancel(session, dto);
  }
}
