import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import { FastifyRequest } from "fastify";
import { ServerSession } from "../session-context";

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ServerSession | undefined => {
    const request = ctx.switchToHttp().getRequest<FastifyRequest & { session?: ServerSession }>();
    return request.session;
  },
);
