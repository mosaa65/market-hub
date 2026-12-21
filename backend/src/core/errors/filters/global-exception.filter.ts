import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { FastifyReply } from "fastify";
import { ZodValidationException } from "nestjs-zod";
import { DomainError } from "../domain-error";
import { mapPgError } from "../pg-error-mapper";
import { toArabicMessage } from "../arabic-message";

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();

    // 1. Zod Validation Exceptions
    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError() as { issues?: unknown[] } | unknown[] | undefined;
      const issues = Array.isArray(zodError)
        ? zodError
        : ((zodError as { issues?: unknown[] } | undefined)?.issues ?? zodError);
      return reply.status(HttpStatus.BAD_REQUEST).send({
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "خطأ في التحقق من صحة البيانات المدخلة",
          details: issues,
        },
      });
    }

    // 2. Domain Errors (Business logic errors)
    if (exception instanceof DomainError) {
      const status = this.mapDomainCodeToStatus(exception.code);
      return reply.status(status).send({
        ok: false,
        error: this.arabic(exception.code, exception.message, exception.details),
      });
    }

    // 3. NestJS Standard HttpExceptions
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const res = exception.getResponse();
      const message =
        typeof res === "object" && res !== null && "message" in res
          ? (res as { message: unknown }).message
          : exception.message;

      return reply.status(status).send({
        ok: false,
        error: this.arabic(
          `HTTP_${status}`,
          Array.isArray(message) ? message.join(", ") : String(message),
          typeof res === "object" ? (res as Record<string, unknown>) : null,
        ),
      });
    }

    // 4. PostgreSQL Errors
    if (exception && typeof (exception as { code?: unknown }).code === "string") {
      const mapped = mapPgError(exception);
      const status = this.mapDomainCodeToStatus(mapped.code);
      if (status >= 500) {
        const err = exception as Error;
        this.logger.error(`Database error: ${err?.message}`, err?.stack);
      }
      return reply.status(status).send({
        ok: false,
        error: this.arabic(mapped.code, mapped.message, mapped.details),
      });
    }

    // 5. Unhandled / Internal Server Error
    const err = exception as Error;
    this.logger.error(`Unhandled Exception: ${err?.message || exception}`, err?.stack);

    return reply.status(HttpStatus.INTERNAL_SERVER_ERROR).send({
      ok: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "حدث خطأ غير متوقع في الخادم",
      },
    });
  }

  /** Arabic user-facing message; the original text stays in details for support. */
  private arabic(
    code: string,
    message: unknown,
    details: Record<string, unknown> | null | undefined,
  ): { code: string; message: string; details: Record<string, unknown> | null } {
    const translated = toArabicMessage(message, code);
    const merged =
      translated.originalMessage != null
        ? { ...(details ?? {}), originalMessage: translated.originalMessage }
        : details || null;
    return { code, message: translated.message, details: merged };
  }

  private mapDomainCodeToStatus(code: string): number {
    switch (code) {
      case "VALIDATION_ERROR":
        return HttpStatus.BAD_REQUEST;
      case "AUTHORIZATION":
        return HttpStatus.FORBIDDEN;
      case "NOT_FOUND":
        return HttpStatus.NOT_FOUND;
      case "CONFLICT":
      case "INTEGRITY":
        return HttpStatus.CONFLICT;
      case "BUSINESS_RULE":
        return HttpStatus.UNPROCESSABLE_ENTITY;
      default:
        return HttpStatus.INTERNAL_SERVER_ERROR;
    }
  }
}
