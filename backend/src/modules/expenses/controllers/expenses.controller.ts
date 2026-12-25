import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { ExpensesService } from "../services/expenses.service";
import {
  CreateExpenseDto,
  CreateAndPostExpenseDto,
  SubmitExpenseDto,
  DecideExpenseDto,
  PostExpenseDto,
  RecordExpensePaymentDto,
  UpdateExpenseDto,
  CloseExpenseDto,
  CancelExpenseDto,
  ReverseExpenseDto,
} from "../dto/expenses.dto";

@ApiTags("Expenses")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("expenses")
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "إنشاء مستند مصروف جديد (مسودة أو إرسال فوري)" })
  @ApiResponse({ status: 201, description: "تم إنشاء المصروف بنجاح" })
  async createExpense(@CurrentUser() session: ServerSession, @Body() dto: CreateExpenseDto) {
    const result = await this.expensesService.createExpense(session, dto);
    return { ok: true, ...result };
  }

  @Post("direct")
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: "صرف مباشر: إنشاء المصروف واعتماده وترحيله وسداده في معاملة واحدة" })
  @ApiResponse({ status: 201, description: "تم صرف المصروف وترحيله" })
  async createAndPostExpense(
    @CurrentUser() session: ServerSession,
    @Body() dto: CreateAndPostExpenseDto,
  ) {
    const result = await this.expensesService.createAndPostExpense(session, dto);
    return { ok: true, ...result };
  }

  @Post("submit")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "رفع المصروف للاعتماد" })
  @ApiResponse({ status: 200, description: "تم رفع المصروف للاعتماد" })
  async submitExpense(@CurrentUser() session: ServerSession, @Body() dto: SubmitExpenseDto) {
    return this.expensesService.submitExpense(session, dto);
  }

  @Post("decide")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد أو رفض المصروف (المالك والمدير فقط)" })
  @ApiResponse({ status: 200, description: "تم تسجيل قرار الاعتماد بنجاح" })
  async decideExpense(@CurrentUser() session: ServerSession, @Body() dto: DecideExpenseDto) {
    return this.expensesService.decideExpense(session, dto);
  }

  @Post("post")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "ترحيل المصروف المعتمد وإنشاء قيد الاستحقاق اليومي" })
  @ApiResponse({ status: 200, description: "تم ترحيل المصروف بنجاح" })
  async postExpense(@CurrentUser() session: ServerSession, @Body() dto: PostExpenseDto) {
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

  @Post("update")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تعديل مسودة/مرفوض (بمطابقة الإصدار التفاؤلي)" })
  async updateExpense(@CurrentUser() session: ServerSession, @Body() dto: UpdateExpenseDto) {
    return this.expensesService.updateExpense(session, dto);
  }

  @Post("close")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إقفال مصروف مسدد بالكامل" })
  async closeExpense(@CurrentUser() session: ServerSession, @Body() dto: CloseExpenseDto) {
    return this.expensesService.closeExpense(session, dto);
  }

  @Post("cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إلغاء مصروف بسبب مكتوب (ليس رفضًا)" })
  async cancelExpense(@CurrentUser() session: ServerSession, @Body() dto: CancelExpenseDto) {
    return this.expensesService.cancelExpense(session, dto);
  }

  @Post("reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "عكس مصروف مرحل بقيد عكسي" })
  async reverseExpense(@CurrentUser() session: ServerSession, @Body() dto: ReverseExpenseDto) {
    return this.expensesService.reverseExpense(session, dto);
  }
}
