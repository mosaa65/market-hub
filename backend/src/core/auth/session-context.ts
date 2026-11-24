import { AuthorizationError } from "../errors/domain-error";

export interface ServerSession {
  /** auth.uid() */
  userId: string;
  role?: string;
  claims: Record<string, unknown>;
  companyId?: string;
}

export function sessionFromContext(ctx: {
  userId: string;
  role?: string;
  claims: Record<string, unknown>;
}): ServerSession {
  const companyId =
    (ctx.claims["company_id"] as string | undefined) ??
    ((ctx.claims["app_metadata"] as Record<string, unknown> | undefined)?.["company_id"] as
      string | undefined);
  return { userId: ctx.userId, role: ctx.role, claims: ctx.claims, companyId };
}

export interface Capability {
  domain: string;
  action: string;
}

export function authorize(session: ServerSession | undefined, _capability?: Capability): void {
  if (!session?.userId) {
    throw new AuthorizationError("المصادقة مطلوبة لهذه العملية.");
  }
}
