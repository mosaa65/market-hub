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

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();

    // 1. Zod Validation Exceptions
    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError();
      return reply.status(HttpStatus.BAD_REQUEST).send({
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "خطأ في التحقق من صحة البيانات المدخلة",
          details: zodError?.issues || zodError,
        },
      });
    }

    // 2. Domain Errors (Business logic errors)
    if (exception instanceof DomainError) {
      const status = this.mapDomainCodeToStatus(exception.code);
      return reply.status(status).send({
        ok: false,
        error: {
          code: exception.code,
          message: exception.message,
          details: exception.details || null,
        },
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
        error: {
          code: `HTTP_${status}`,
          message: Array.isArray(message) ? message.join(", ") : String(message),
          details: typeof res === "object" ? res : null,
        },
      });
    }

    // 4. PostgreSQL Errors
    if (exception && typeof (exception as { code?: unknown }).code === "string") {
      const mapped = mapPgError(exception);
      const status = this.mapDomainCodeToStatus(mapped.code);
      return reply.status(status).send({
        ok: false,
        error: {
          code: mapped.code,
          message: mapped.message,
          details: mapped.details || null,
        },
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
