import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "@/core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "@/core/auth/decorators/current-user.decorator";
import { ServerSession } from "@/core/auth/session-context";
import { ExpensesService } from "../services/expenses.service";
import {
  CreateExpenseDto,
  SubmitExpenseDto,
  DecideExpenseDto,
  PostExpenseDto,
  RecordExpensePaymentDto,
} from "../dto/expenses.dto";

@ApiTags("Expenses")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("expenses")
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) { }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء مستند مصروف جديد (مسودة أو إرسال فوري)" })
  @ApiResponse({ status: 201, description: "تم إنشاء المصروف بنجاح" })
  async createExpense(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreateExpenseDto,
  ) {
    const result = await this.expensesService.createExpense(session, dto);
    return { ok: true, ...result };
  }

  @Post("submit")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "رفع المصروف للاعتماد" })
  @ApiResponse({ status: 200, description: "تم رفع المصروف للاعتماد" })
  async submitExpense(
    @CurrentUser() session: ServerSession,
    @Body() dto: SubmitExpenseDto,
  ) {
    return this.expensesService.submitExpense(session, dto);
  }

  @Post("decide")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد أو رفض المصروف (المالك والمدير فقط)" })
  @ApiResponse({ status: 200, description: "تم تسجيل قرار الاعتماد بنجاح" })
  async decideExpense(
    @CurrentUser() session: ServerSession,
    @Body() dto: DecideExpenseDto,
  ) {
    return this.expensesService.decideExpense(session, dto);
  }

  @Post("post")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "ترحيل المصروف المعتمد وإنشاء قيد الاستحقاق اليومي" })
  @ApiResponse({ status: 200, description: "تم ترحيل المصروف بنجاح" })
  async postExpense(
    @CurrentUser() session: ServerSession,
    @Body() dto: PostExpenseDto,
  ) {
    const result = await this.expensesService.postExpense(session, dto);
    return { ok: true, ...result };
  }

  @Post("payments")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "سداد مصروف مرحل مع قيد التسوية اليومي" })
  @ApiResponse({ status: 201, description: "تم سداد المصروف بنجاح" })
  async recordExpensePayment(
    @CurrentUser() session: ServerSession,
    @Body() dto: RecordExpensePaymentDto,
  ) {
    const result = await this.expensesService.recordExpensePayment(session, dto);
    return { ok: true, ...result };
  }
}
