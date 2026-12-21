import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { FastifyRequest } from "fastify";
import { ServerSession, extractCompanyId } from "../session-context";

interface JwtPayload {
  sub: string;
  role?: string;
  email?: string;
  app_metadata?: {
    role?: string;
    company_id?: string;
    [key: string]: unknown;
  };
  user_metadata?: Record<string, unknown>;
  exp?: number;
  [key: string]: unknown;
}

@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<FastifyRequest & { session?: ServerSession }>();
    const authHeader = request.headers.authorization;

    if (!authHeader) {
      throw new UnauthorizedException("المصادقة مطلوبة (رأس التفويض مفقود).");
    }

    const match = authHeader.match(/^Bearer\s+(\S+)$/i);
    if (!match) {
      throw new UnauthorizedException("صيغة التوكن غير صحيحة (Bearer token required).");
    }

    const token = match[1];
    try {
      const payload = this.parseJwt(token);
      if (!payload.sub) {
        throw new UnauthorizedException("رمز التفويض لا يحوي معرّف مستخدم صالح.");
      }

      // Check expiration if present
      if (payload.exp && Date.now() >= payload.exp * 1000) {
        throw new UnauthorizedException("انتهت صلاحية رمز التفويض (Token expired).");
      }

      const role = payload.app_metadata?.role || payload.role;
      // سياق الشركة (المرحلة 10): نقرأ company_id من الجذر أو app_metadata بصيغة UUID صالحة فقط.
      const companyId = extractCompanyId(payload as Record<string, unknown>);

      const session: ServerSession = {
        userId: payload.sub,
        role,
        companyId,
        companyScoped: Boolean(companyId),
        claims: payload,
      };

      // Attach session to the Fastify request for use in controllers/decorators
      request.session = session;
      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException("فشل التحقق من صلاحية رمز المصادقة.");
    }
  }

  private parseJwt(token: string): JwtPayload {
    const parts = token.split(".");
    if (parts.length !== 3) {
      throw new Error("Invalid JWT token format");
    }
    const payloadBase64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const jsonStr = Buffer.from(payloadBase64, "base64").toString("utf-8");
    return JSON.parse(jsonStr) as JwtPayload;
  }
}
