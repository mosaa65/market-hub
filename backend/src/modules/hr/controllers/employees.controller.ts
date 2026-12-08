import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { EmployeesService } from "../services/employees.service";
import {
  UpsertEmployeeDto,
  EmployeeListDto,
  UpsertContractDto,
  UpsertComponentDto,
  AssignComponentDto,
} from "../dto/employee.dto";

@ApiTags("HR — Employees")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) { }

  /* ---------------------------- الموظفون ---------------------------- */

  @Get("employees")
  @ApiOperation({ summary: "قائمة الموظفين (مع حجب حقول الراتب حسب الصلاحية)" })
  async list(@CurrentUser() session: ServerSession, @Query() query: EmployeeListDto) {
    const result = await this.employeesService.listEmployees(session, query);
    return { ok: true, ...result };
  }

  @Get("employees/:id")
  @ApiOperation({ summary: "ملف الموظف 360: البيانات والعقود والمكوّنات" })
  async detail(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.employeesService.getEmployee(session, id);
    return { ok: true, ...result };
  }

  @Post("employees")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل موظف" })
  async save(@CurrentUser() session: ServerSession, @Body() dto: UpsertEmployeeDto) {
    return this.employeesService.saveEmployee(session, dto);
  }

  /* ---------------------------- العقود ---------------------------- */

  @Get("employees/:id/contracts")
  @ApiOperation({ summary: "عقود الموظف" })
  async listContracts(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.employeesService.listContracts(session, id);
    return { ok: true, ...result };
  }

  @Post("contracts")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل عقد" })
  async saveContract(@CurrentUser() session: ServerSession, @Body() dto: UpsertContractDto) {
    return this.employeesService.saveContract(session, dto);
  }

  /* ------------------------ مكوّنات الراتب ------------------------ */

  @Get("components")
  @ApiOperation({ summary: "دليل مكوّنات الراتب" })
  async listComponents(@CurrentUser() session: ServerSession) {
    const result = await this.employeesService.listComponents(session);
    return { ok: true, ...result };
  }

  @Post("components")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل مكوّن راتب" })
  async saveComponent(@CurrentUser() session: ServerSession, @Body() dto: UpsertComponentDto) {
    return this.employeesService.saveComponent(session, dto);
  }

  @Delete("components/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف مكوّن راتب غير مُسند" })
  async deleteComponent(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.employeesService.deleteComponent(session, id);
  }

  /* --------------------- إسنادات الموظف --------------------- */

  @Get("employees/:id/components")
  @ApiOperation({ summary: "مكوّنات راتب الموظف" })
  async listEmployeeComponents(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    const result = await this.employeesService.listEmployeeComponents(session, id);
    return { ok: true, ...result };
  }

  @Post("employee-components")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إسناد مكوّن راتب لموظف" })
  async assignComponent(@CurrentUser() session: ServerSession, @Body() dto: AssignComponentDto) {
    return this.employeesService.assignComponent(session, dto);
  }

  @Delete("employee-components/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إزالة إسناد مكوّن" })
  async removeEmployeeComponent(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.employeesService.removeEmployeeComponent(session, id);
  }
}
