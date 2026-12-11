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
import { AttendanceService } from "../services/attendance.service";
import {
  UpsertShiftDto,
  AssignShiftDto,
  UpsertHolidayDto,
  AttendanceListDto,
  SaveAttendanceDto,
  ImportAttendanceDto,
  UpsertOvertimeDto,
  DecideOvertimeDto,
} from "../dto/attendance.dto";

@ApiTags("HR — Attendance")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  /* ---------------------------- الورديات ---------------------------- */

  @Get("shifts")
  @ApiOperation({ summary: "قائمة الورديات" })
  async listShifts(@CurrentUser() session: ServerSession) {
    const result = await this.attendanceService.listShifts(session);
    return { ok: true, ...result };
  }

  @Post("shifts")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل وردية" })
  async saveShift(@CurrentUser() session: ServerSession, @Body() dto: UpsertShiftDto) {
    return this.attendanceService.saveShift(session, dto);
  }

  @Delete("shifts/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف وردية غير مُسندة" })
  async deleteShift(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.attendanceService.deleteShift(session, id);
  }

  /* ------------------------ إسناد الورديات ------------------------ */

  @Get("shift-assignments")
  @ApiOperation({ summary: "قائمة إسنادات الورديات (جدول الورديات)" })
  async listShiftAssignments(
    @CurrentUser() session: ServerSession,
    @Query("employee_id") employeeId?: string,
    @Query("shift_id") shiftId?: string,
    @Query("active_on") activeOn?: string,
  ) {
    const result = await this.attendanceService.listShiftAssignments(session, {
      employee_id: employeeId,
      shift_id: shiftId,
      active_on: activeOn,
    });
    return { ok: true, ...result };
  }

  @Post("shift-assignments")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إسناد وردية لموظف لفترة" })
  async assignShift(@CurrentUser() session: ServerSession, @Body() dto: AssignShiftDto) {
    return this.attendanceService.assignShift(session, dto);
  }

  @Delete("shift-assignments/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إلغاء إسناد وردية" })
  async deleteShiftAssignment(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.attendanceService.deleteShiftAssignment(session, id);
  }

  /* ---------------------------- العطلات ---------------------------- */

  @Get("holidays")
  @ApiOperation({ summary: "تقويم العطلات" })
  async listHolidays(@CurrentUser() session: ServerSession, @Query("year") year?: string) {
    const parsed = year ? Number(year) : undefined;
    const result = await this.attendanceService.listHolidays(
      session,
      Number.isFinite(parsed) ? parsed : undefined,
    );
    return { ok: true, ...result };
  }

  @Post("holidays")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل عطلة" })
  async saveHoliday(@CurrentUser() session: ServerSession, @Body() dto: UpsertHolidayDto) {
    return this.attendanceService.saveHoliday(session, dto);
  }

  @Delete("holidays/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف عطلة" })
  async deleteHoliday(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.attendanceService.deleteHoliday(session, id);
  }

  /* ---------------------------- الحضور ---------------------------- */

  @Get("attendance")
  @ApiOperation({ summary: "سجل الحضور لفترة" })
  async listAttendance(@CurrentUser() session: ServerSession, @Query() query: AttendanceListDto) {
    const result = await this.attendanceService.listAttendance(session, query);
    return { ok: true, ...result };
  }

  @Post("attendance")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حفظ حضور جماعي (upsert على الموظف والتاريخ)" })
  async saveAttendance(@CurrentUser() session: ServerSession, @Body() dto: SaveAttendanceDto) {
    return this.attendanceService.saveAttendance(session, dto);
  }

  /* ---------------------------- استيراد الحضور ---------------------------- */

  @Post("attendance/import")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "استيراد دفعة حضور (CSV) مع تقرير أخطاء لكل صف" })
  async importAttendance(@CurrentUser() session: ServerSession, @Body() dto: ImportAttendanceDto) {
    return this.attendanceService.importAttendance(session, dto);
  }

  /* ---------------------------- الوقت الإضافي ---------------------------- */

  @Get("overtime")
  @ApiOperation({ summary: "طلبات الوقت الإضافي" })
  async listOvertime(
    @CurrentUser() session: ServerSession,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("status") status?: string,
  ) {
    const result = await this.attendanceService.listOvertime(session, { from, to, status });
    return { ok: true, ...result };
  }

  @Post("overtime")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل طلب وقت إضافي" })
  async saveOvertime(@CurrentUser() session: ServerSession, @Body() dto: UpsertOvertimeDto) {
    return this.attendanceService.saveOvertime(session, dto);
  }

  @Post("overtime/decide")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "اعتماد أو رفض طلب وقت إضافي" })
  async decideOvertime(@CurrentUser() session: ServerSession, @Body() dto: DecideOvertimeDto) {
    return this.attendanceService.decideOvertime(session, dto);
  }

  @Delete("overtime/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف طلب وقت إضافي غير معتمد" })
  async deleteOvertime(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.attendanceService.deleteOvertime(session, id);
  }
}
