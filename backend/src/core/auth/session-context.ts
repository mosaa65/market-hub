import { AuthorizationError } from "../errors/domain-error";

/**
 * سياق الشركة (استعداد لتعدد الشركات — المرحلة 10).
 * `companyId` هو المعرّف UUID للشركة في الوثائق/الأسعار المرتبطة بشركة، و
 * فارغ (null/undefined) يعني «المنشأة الحالية» الأحادية (NULL = مشترك).
 */
export interface CompanyContext {
  companyId: string | null;
  /** هل الطلب مُقيّد بشركة محدّدة (تعدد شركات فعلي)؟ */
  scoped: boolean;
}

export interface ServerSession {
  /** auth.uid() */
  userId: string;
  role?: string;
  claims: Record<string, unknown>;
  /** معرّف الشركة (UUID) — اختياري؛ غيابه = المنشأة الحالية الأحادية. */
  companyId?: string;
  /** هل الجلسة مقيّدة بشركة (من JWT)؟ تُشتق تلقائياً عند القراءة. */
  companyScoped?: boolean;
}

/** يقرأ معرّف الشركة من الـ claims (الجذر أو app_metadata) بصيغة UUID صالحة فقط. */
export function extractCompanyId(claims: Record<string, unknown> | undefined): string | undefined {
  if (!claims) return undefined;
  const raw =
    (claims["company_id"] as string | undefined) ??
    ((claims["app_metadata"] as Record<string, unknown> | undefined)?.["company_id"] as
      string | undefined);
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)
    ? trimmed
    : undefined;
}

export function sessionFromContext(ctx: {
  userId: string;
  role?: string;
  claims: Record<string, unknown>;
}): ServerSession {
  const companyId = extractCompanyId(ctx.claims);
  return { userId: ctx.userId, role: ctx.role, claims: ctx.claims, companyId };
}

/**
 * سياق الشركة الموحّد للخدمات: يُستخدم في تمرير `companyId` لمستودعات
 * العملات/أسعار الصرف/إعادة التقييم (عزل الأسعار + تمييز المستندات).
 * بلا `companyId` (والوضع الأحادي الحالي) = الوضع المشترك (NULL).
 */
export function resolveCompanyContext(
  session?: Pick<ServerSession, "companyId" | "claims"> | null,
): CompanyContext {
  const raw = session?.companyId ?? extractCompanyId(session?.claims);
  const companyId = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  return { companyId, scoped: Boolean(companyId) };
}

/** هل الجلسة مقيّدة بشركة محدّدة؟ */
export function isCompanyScoped(
  session?: Pick<ServerSession, "companyId" | "claims"> | null,
): boolean {
  return resolveCompanyContext(session).scoped;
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
