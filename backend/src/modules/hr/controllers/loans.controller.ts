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
import { LoansService } from "../services/loans.service";
import {
  CreateLoanDto,
  DisburseLoanDto,
  LoanActionDto,
  LoanListDto,
} from "../dto/loans.dto";

@ApiTags("HR — Loans")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class LoansController {
  constructor(private readonly loans: LoansService) { }

  @Get("loans")
  @ApiOperation({ summary: "سجل القروض والسلف" })
  async list(@CurrentUser() session: ServerSession, @Query() query: LoanListDto) {
    const result = await this.loans.list(session, query);
    return { ok: true, ...result };
  }

  @Get("loans/:id")
  @ApiOperation({ summary: "تفاصيل القرض وجدولته" })
  async detail(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.loans.detail(session, id);
    return { ok: true, ...result };
  }

  @Post("loans")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء قرض/سلفة وجدولتها" })
  async create(@CurrentUser() session: ServerSession, @Body() dto: CreateLoanDto) {
    return this.loans.create(session, dto);
  }

  @Post("loans/disburse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "صرف قرض/سلفة (P-05)" })
  async disburse(@CurrentUser() session: ServerSession, @Body() dto: DisburseLoanDto) {
    return this.loans.disburse(session, dto);
  }

  @Post("loans/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إلغاء قرض مسودة" })
  async cancel(@CurrentUser() session: ServerSession, @Body() dto: LoanActionDto) {
    return this.loans.cancel(session, dto);
  }
}
