import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { FastifyReply, FastifyRequest } from "fastify";
import { CurrentUser } from "../../../core/auth/decorators/current-user.decorator";
import { SupabaseAuthGuard } from "../../../core/auth/guards/supabase-auth.guard";
import { ServerSession } from "../../../core/auth/session-context";
import {
  InspectDriveBackupDto,
  RestoreDriveBackupDto,
  SaveOAuthAppConfigDto,
  StartOAuthDto,
  UpdateDriveScheduleDto,
} from "../dto/google-drive-backup.dto";
import { GoogleDriveBackupService } from "../services/google-drive-backup.service";

function resolveRequestOrigin(req: FastifyRequest): string {
  const originHeader = req.headers.origin;
  if (typeof originHeader === "string" && originHeader.startsWith("http")) {
    return originHeader.replace(/\/$/, "");
  }
  const hostHeader = req.headers["x-forwarded-host"] || req.headers.host || "localhost:3000";
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  const isLocal = /^(localhost|127\.0\.0\.1)(:|$)/i.test(host);
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string" && protoHeader.length > 0
      ? protoHeader.split(",")[0].trim()
      : isLocal
        ? "http"
        : "https";
  return `${proto}://${host}`.replace(/\/$/, "");
}

function extractDirectDriveToken(req: FastifyRequest): string | undefined {
  const raw = req.headers["x-gdrive-access-token"];
  if (typeof raw === "string" && raw.trim().length > 10) {
    return raw.trim();
  }
  return undefined;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

@ApiTags("Google Drive Backup")
@Controller("backups/google-drive")
export class GoogleDriveBackupController {
  constructor(private readonly driveBackupService: GoogleDriveBackupService) {}

  @Get("status")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "حالة ربط Google Drive والجدولة وسجل النسخ" })
  async getStatus(@CurrentUser() session: ServerSession, @Req() req: FastifyRequest) {
    const status = await this.driveBackupService.getStatus(
      session,
      resolveRequestOrigin(req),
      extractDirectDriveToken(req),
    );
    return { ok: true, status };
  }

  @Post("oauth/config")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "حفظ معرّفات تطبيق Google OAuth (للمالك فقط)" })
  async saveOAuthConfig(@CurrentUser() session: ServerSession, @Body() dto: SaveOAuthAppConfigDto) {
    const result = await this.driveBackupService.saveOAuthAppConfig(session, dto);
    return { ok: true, ...result };
  }

  @Post("direct/connect")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "ربط حساب Google Drive مباشرة عبر رمز الجلسة من المتصفح" })
  async connectDirect(
    @CurrentUser() session: ServerSession,
    @Req() req: FastifyRequest,
    @Body() body: { folderName?: string } = {},
  ) {
    const directToken = extractDirectDriveToken(req);
    const result = await this.driveBackupService.connectDirectToken(
      session,
      directToken,
      body?.folderName,
    );
    return { ok: true, ...result };
  }

  @Post("oauth/start")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "بدء مسار الربط لمرة واحدة مع Google Drive" })
  async startOAuth(
    @CurrentUser() session: ServerSession,
    @Req() req: FastifyRequest,
    @Body() dto: StartOAuthDto,
  ) {
    const origin = dto?.origin?.replace(/\/$/, "") || resolveRequestOrigin(req);
    const result = await this.driveBackupService.startOAuthFlow(session, origin);
    return { ok: true, ...result };
  }

  @Get("oauth/callback")
  @ApiOperation({ summary: "استقبال رد تفويض Google OAuth وحفظ رمز التحديث بأمان" })
  async handleOAuthCallback(
    @Query("code") code: string | undefined,
    @Query("state") state: string | undefined,
    @Query("error") error: string | undefined,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const fallbackOrigin = resolveRequestOrigin(req);
    const result = await this.driveBackupService.handleOAuthCallback({
      code,
      state,
      error,
      fallbackOrigin,
    });

    const payloadJson = JSON.stringify({
      type: "vortex-gdrive-oauth-result",
      ok: result.ok,
      email: result.email || null,
      error: result.errorMessage || null,
    });
    const targetOriginJson = JSON.stringify(result.origin || fallbackOrigin);
    const title = result.ok ? "تم ربط Google Drive بنجاح" : "تعذر إتمام ربط Google Drive";
    const desc = result.ok
      ? `تم ربط الحساب (${result.email || ""}) بنجاح. يمكنك إغلاق هذه النافذة والعودة إلى النظام.`
      : result.errorMessage || "حدث خطأ غير متوقع أثناء الربط.";
    const redirectFallback = `${(result.origin || fallbackOrigin).replace(/\/$/, "")}/settings?section=backup`;

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0b1120; color: #f8fafc; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 24px; }
    .card { max-width: 440px; width: 100%; background: #111827; border: 1px solid ${result.ok ? "#10b98155" : "#ef444455"}; border-radius: 20px; padding: 24px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
    .badge { display: inline-block; padding: 6px 14px; border-radius: 999px; font-size: 12px; font-weight: 700; margin-bottom: 12px; background: ${result.ok ? "#10b98122" : "#ef444422"}; color: ${result.ok ? "#34d399" : "#f87171"}; }
    h1 { font-size: 18px; margin: 0 0 10px; }
    p { font-size: 13px; line-height: 1.7; color: #cbd5e1; margin: 0 0 18px; }
    a, button { display: inline-block; background: #2563eb; color: #fff; border: 0; border-radius: 12px; padding: 10px 18px; font-size: 13px; font-weight: 700; text-decoration: none; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${result.ok ? "نجاح الربط" : "فشل الربط"}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(desc)}</p>
    <button type="button" onclick="window.close()">إغلاق النافذة</button>
  </div>
  <script>
    (function () {
      var payload = ${payloadJson};
      var targetOrigin = ${targetOriginJson};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(payload, targetOrigin);
          setTimeout(function () { window.close(); }, 600);
        } else {
          setTimeout(function () { window.location.href = ${JSON.stringify(redirectFallback)}; }, 1200);
        }
      } catch (e) {}
    })();
  </script>
</body>
</html>`;

    reply.header("Content-Type", "text/html; charset=utf-8").send(html);
  }

  @Post("disconnect")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "فصل حساب Google Drive عن المستخدم الحالي" })
  async disconnect(@CurrentUser() session: ServerSession) {
    const result = await this.driveBackupService.disconnect(session);
    return { ok: true, ...result };
  }

  @Put("schedule")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "حفظ إعدادات جدولة النسخ الاحتياطي التلقائي إلى Google Drive" })
  async updateSchedule(@CurrentUser() session: ServerSession, @Body() dto: UpdateDriveScheduleDto) {
    const result = await this.driveBackupService.updateSchedule(session, dto);
    return { ok: true, ...result };
  }

  @Post("export-local")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "إنشاء وتنزيل نسخة احتياطية مشفّرة مباشرة للجهاز" })
  async exportLocal(@CurrentUser() session: ServerSession, @Res() reply: FastifyReply) {
    const { fileName, content } = await this.driveBackupService.createLocalBackupPackage(session);
    const bytes = Buffer.from(content, "utf8");
    reply
      .header("Content-Type", "application/json; charset=utf-8")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`)
      .header("Content-Length", String(bytes.length))
      .send(bytes);
  }

  @Post("run-now")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "إنشاء نسخة احتياطية كاملة ورفعها الآن إلى Google Drive" })
  async runNow(@CurrentUser() session: ServerSession, @Req() req: FastifyRequest) {
    return this.driveBackupService.runBackupNow(session, extractDirectDriveToken(req));
  }

  @Get("files")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "سرد ملفات النسخ الاحتياطي المحفوظة في Google Drive" })
  async listFiles(@CurrentUser() session: ServerSession, @Req() req: FastifyRequest) {
    const result = await this.driveBackupService.listDriveFiles(
      session,
      extractDirectDriveToken(req),
    );
    return { ok: true, ...result };
  }

  @Get("files/:fileId/download")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "تنزيل نسخة احتياطية من Google Drive" })
  async downloadFile(
    @CurrentUser() session: ServerSession,
    @Param("fileId") fileId: string,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const { fileName, content } = await this.driveBackupService.downloadDriveFile(
      session,
      fileId,
      extractDirectDriveToken(req),
    );
    const bytes = Buffer.from(content, "utf8");
    reply
      .header("Content-Type", "application/json; charset=utf-8")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`)
      .header("Content-Length", String(bytes.length))
      .send(bytes);
  }

  @Delete("files/:fileId")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "حذف نسخة احتياطية من Google Drive" })
  async deleteFile(
    @CurrentUser() session: ServerSession,
    @Param("fileId") fileId: string,
    @Req() req: FastifyRequest,
  ) {
    const result = await this.driveBackupService.deleteDriveFile(
      session,
      fileId,
      extractDirectDriveToken(req),
    );
    return { ok: true, ...result };
  }

  @Post("files/:fileId/inspect")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "فحص ومعاينة نسخة Google Drive قبل الاستعادة دون تعديل البيانات" })
  async inspectFile(
    @CurrentUser() session: ServerSession,
    @Param("fileId") fileId: string,
    @Body() dto: InspectDriveBackupDto,
    @Req() req: FastifyRequest,
  ) {
    const inspection = await this.driveBackupService.inspectDriveFile(
      session,
      fileId,
      dto?.passphrase,
      extractDirectDriveToken(req),
    );
    return { ok: true, inspection };
  }

  @Post("files/:fileId/restore")
  @ApiBearerAuth()
  @UseGuards(SupabaseAuthGuard)
  @ApiOperation({ summary: "استعادة النظام من نسخة Google Drive بعد أخذ نسخة أمان مسبقة" })
  async restoreFile(
    @CurrentUser() session: ServerSession,
    @Param("fileId") fileId: string,
    @Body() dto: RestoreDriveBackupDto,
    @Req() req: FastifyRequest,
  ) {
    return this.driveBackupService.restoreFromDriveFile(session, fileId, {
      passphrase: dto.passphrase,
      createSafetyBackup: dto.createSafetyBackup,
      directAccessToken: extractDirectDriveToken(req),
    });
  }
}
