import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { ServerSession } from "../../../core/auth/session-context";
import { OwnerDrawingsService } from "../services/owner-drawings.service";
import { CreateOwnerDrawingDto, ReverseOwnerDrawingDto } from "../dto/owner-drawings.dto";

@ApiTags("Treasury")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("treasury/owner-drawings")
export class OwnerDrawingsController {
  constructor(private readonly ownerDrawings: OwnerDrawingsService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسجيل سحب للمالك: مدين المسحوبات 32xx / دائن الصندوق أو البنك" })
  async create(@CurrentUser() session: ServerSession, @Body() dto: CreateOwnerDrawingDto) {
    const result = await this.ownerDrawings.create(session, dto as any);
    return { ok: true, ...result };
  }

  @Post("reverse")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إلغاء سحب للمالك بقيد عكسي" })
  async reverse(@CurrentUser() session: ServerSession, @Body() dto: ReverseOwnerDrawingDto) {
    const result = await this.ownerDrawings.reverse(session, dto as any);
    return { ok: true, ...result };
  }
}
