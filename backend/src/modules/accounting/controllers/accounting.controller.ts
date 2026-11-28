import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { AccountingService } from "../services/accounting.service";
import {
  CreateJournalEntryDto,
  ReverseJournalEntryDto,
  SetPeriodStatusDto,
} from "../dto/journal-entry.dto";

@ApiTags("Accounting")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("accounting")
export class AccountingController {
  constructor(private readonly accountingService: AccountingService) {}

  @Post("journal-entries")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء قيد محاسبي يدوي متوازن (المالك والمحاسب فقط)" })
  @ApiResponse({ status: 201, description: "تم إنشاء القيد وترحيله بنجاح" })
  async createJournalEntry(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreateJournalEntryDto,
  ) {
    const result = await this.accountingService.createJournalEntry(session, dto);
    return { ok: true, ...result };
  }

  @Post("journal-entries/reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "عكس قيد محاسبي مُرحّل (المالك والمحاسب فقط)" })
  @ApiResponse({ status: 200, description: "تم عكس القيد بنجاح" })
  async reverseJournalEntry(
    @CurrentUser() session: ServerSession,
    @Body() dto: ReverseJournalEntryDto,
  ) {
    const result = await this.accountingService.reverseJournalEntry(session, dto);
    return { ok: true, ...result };
  }

  @Post("prepaid-contracts/activate")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تفعيل عقد مقدم/مؤجل من حالة DRAFT إلى ACTIVE" })
  async activatePrepaidContract(
    @CurrentUser() session: ServerSession,
    @Body() dto: { contractId: string },
  ) {
    await this.accountingService.activatePrepaidContract(session, dto.contractId);
    return { ok: true };
  }

  @Post("fiscal-periods/status")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "فتح أو إقفال فترة مالية" })
  @ApiResponse({ status: 200, description: "تم تغيير حالة الفترة بنجاح" })
  async setPeriodStatus(@CurrentUser() session: ServerSession, @Body() dto: SetPeriodStatusDto) {
    await this.accountingService.setPeriodStatus(session, dto);
    return { ok: true, message: "تم تغيير حالة الفترة المالية بنجاح" };
  }
}
