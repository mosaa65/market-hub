import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { HrService } from "../services/hr.service";
import {
  UpsertDepartmentDto,
  UpsertPositionDto,
  UpdateHrSettingsDto,
  GrantCapabilityDto,
  RevokeCapabilityDto,
} from "../dto/hr.dto";

@ApiTags("HR")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class HrController {
  constructor(private readonly hrService: HrService) { }

  /* ---------------------------- الإدارات ---------------------------- */

  @Get("departments")
  @ApiOperation({ summary: "قائمة الإدارات" })
  async listDepartments(@CurrentUser() session: ServerSession) {
    const departments = await this.hrService.listDepartments(session);
    return { ok: true, departments };
  }

  @Post("departments")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل إدارة" })
  @ApiResponse({ status: 200, description: "تم حفظ الإدارة" })
  async saveDepartment(@CurrentUser() session: ServerSession, @Body() dto: UpsertDepartmentDto) {
    return this.hrService.saveDepartment(session, dto);
  }

  @Delete("departments/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف إدارة غير مستخدمة" })
  async deleteDepartment(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.hrService.deleteDepartment(session, id);
  }

  /* ---------------------------- الوظائف ---------------------------- */

  @Get("positions")
  @ApiOperation({ summary: "قائمة الوظائف" })
  async listPositions(@CurrentUser() session: ServerSession) {
    const positions = await this.hrService.listPositions(session);
    return { ok: true, positions };
  }

  @Post("positions")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إنشاء أو تعديل وظيفة" })
  async savePosition(@CurrentUser() session: ServerSession, @Body() dto: UpsertPositionDto) {
    return this.hrService.savePosition(session, dto);
  }

  @Delete("positions/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف وظيفة" })
  async deletePosition(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.hrService.deletePosition(session, id);
  }

  /* ---------------------------- الإعدادات ---------------------------- */

  @Get("settings")
  @ApiOperation({ summary: "إعدادات الموارد البشرية" })
  async getSettings(@CurrentUser() session: ServerSession) {
    const settings = await this.hrService.getSettings(session);
    return { ok: true, settings };
  }

  @Post("settings")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تحديث إعدادات الموارد البشرية" })
  async updateSettings(@CurrentUser() session: ServerSession, @Body() dto: UpdateHrSettingsDto) {
    const settings = await this.hrService.updateSettings(session, dto);
    return { ok: true, settings };
  }

  /* ---------------------------- القدرات ---------------------------- */

  @Get("grants")
  @ApiOperation({ summary: "قائمة منح القدرات" })
  async listGrants(@CurrentUser() session: ServerSession) {
    const grants = await this.hrService.listGrants(session);
    return { ok: true, grants };
  }

  @Post("grants")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "منح قدرة لمستخدم" })
  async grantCapability(@CurrentUser() session: ServerSession, @Body() dto: GrantCapabilityDto) {
    return this.hrService.grantCapability(session, dto.user_id, dto.capability);
  }

  @Post("grants/revoke")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "سحب قدرة من مستخدم" })
  async revokeCapability(@CurrentUser() session: ServerSession, @Body() dto: RevokeCapabilityDto) {
    return this.hrService.revokeCapability(session, dto.user_id, dto.capability);
  }
}
