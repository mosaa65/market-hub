import {
  Body,
  Controller,
  Delete,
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
import { DocumentsAssetsService } from "../services/documents-assets.service";
import {
  AssetListDto,
  DocumentListDto,
  ReturnAssetDto,
  UpsertDocumentTypeDto,
  UpsertEmployeeAssetDto,
  UpsertEmployeeDocumentDto,
} from "../dto/documents-assets.dto";

@ApiTags("HR — Documents & Assets")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("hr")
export class DocumentsAssetsController {
  constructor(private readonly service: DocumentsAssetsService) {}

  /* ------------------------------ المستندات ------------------------------ */

  @Get("document-types")
  @ApiOperation({ summary: "أنواع المستندات" })
  async listTypes(@CurrentUser() session: ServerSession) {
    const result = await this.service.listTypes(session);
    return { ok: true, ...result };
  }

  @Post("document-types")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حفظ نوع مستند" })
  async saveType(@CurrentUser() session: ServerSession, @Body() dto: UpsertDocumentTypeDto) {
    return this.service.saveType(session, dto);
  }

  @Get("documents")
  @ApiOperation({ summary: "سجل مستندات الموظفين (مع تنبيهات الانتهاء)" })
  async listDocuments(@CurrentUser() session: ServerSession, @Query() query: DocumentListDto) {
    const result = await this.service.listDocuments(session, query);
    return { ok: true, ...result };
  }

  @Post("documents")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حفظ مستند موظف" })
  async saveDocument(
    @CurrentUser() session: ServerSession,
    @Body() dto: UpsertEmployeeDocumentDto,
  ) {
    return this.service.saveDocument(session, dto);
  }

  @Delete("documents/:id")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "حذف مستند" })
  async deleteDocument(@CurrentUser() session: ServerSession, @Param("id") id: string) {
    return this.service.deleteDocument(session, id);
  }

  /* --------------------------------- العهد --------------------------------- */

  @Get("assets")
  @ApiOperation({ summary: "عهدة أصول الموظفين" })
  async listAssets(@CurrentUser() session: ServerSession, @Query() query: AssetListDto) {
    const result = await this.service.listAssets(session, query);
    return { ok: true, ...result };
  }

  @Post("assets")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "تسليم/تعديل عهدة" })
  async saveAsset(@CurrentUser() session: ServerSession, @Body() dto: UpsertEmployeeAssetDto) {
    return this.service.saveAsset(session, dto);
  }

  @Post("assets/return")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "إرجاع عهدة" })
  async returnAsset(@CurrentUser() session: ServerSession, @Body() dto: ReturnAssetDto) {
    return this.service.returnAsset(session, dto);
  }
}
