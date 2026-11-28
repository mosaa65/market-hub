import { Controller, Post, Body, UseGuards, HttpCode, HttpStatus } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { IdentityService } from "../services/identity.service";
import { SetProfileActiveDto, SetProfileActiveResponseDto } from "../dto/set-profile-active.dto";

@ApiTags("Identity")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("identity")
export class IdentityController {
  constructor(private readonly identityService: IdentityService) {}

  @Post("set-profile-active")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تنشيط أو تعطيل حساب مستخدم (مقتصر على المالك أو مدير المنصة)" })
  @ApiResponse({
    status: 200,
    description: "تم تحديث حالة الحساب بنجاح",
    type: SetProfileActiveResponseDto,
  })
  async setProfileActive(
    @CurrentUser() session: ServerSession,
    @Body() dto: SetProfileActiveDto,
  ): Promise<SetProfileActiveResponseDto> {
    await this.identityService.setProfileActive(session, dto);
    return { ok: true, message: "تم تحديث حالة الحساب بنجاح" };
  }
}
