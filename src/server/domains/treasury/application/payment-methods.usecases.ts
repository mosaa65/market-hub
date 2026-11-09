/**
 * Use Cases: إعدادات طرق الدفع — المرحلة 13.2 (جزء 2-ب).
 * نقل حرفي لدوال 011: create_tenant_payment_method، update_payment_method_identity،
 * remove_tenant_payment_method، set_payment_method_default_account،
 * payment_method_account_linkage.
 *
 * الحماية: الدوال الأصلية كانت SECURITY DEFINER وتتحقق من can_author_payment_methods.
 * المشغّلات `payment_methods_authoring_guard`/`payment_methods_delete_guard` تبقى في
 * القاعدة وتقرأ `auth.uid()` — لهذا يعمل كل عمل داخل معاملة service_role تُحقن فيها
 * الـ claims (same semantics as SECURITY DEFINER).
 */
import type { PoolClient } from "pg";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import {
  canAuthorPaymentMethods,
  createTenantPaymentMethod,
  paymentMethodAccountLinkage,
  removeTenantPaymentMethod,
  setPaymentMethodDefaultAccount,
  updatePaymentMethodIdentity,
  type PaymentMethodAccountLinkageRow,
  type PaymentMethodIdentityRow,
  type SetDefaultAccountResult,
} from "../infrastructure/payment-methods.repository";

/**
 * معاملة الخادم مع هوية المستخدم داخل claims — تطابق SECURITY DEFINER:
 * الدور service_role تبقى عليه صلاحيات القراءة، لكن auth.uid() يعمل داخل
 * المشغّلات كما عمل عند الاستدعاء عبر PostgREST.
 */
function withAuthorSession<T>(
  session: ServerSession,
  fn: (tx: PoolClient) => Promise<T>,
): Promise<T> {
  return withTransaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: session.userId, role: "authenticated" }),
    ]);
    return fn(tx);
  });
}

export async function readPaymentMethodAccountLinkage(
  session: ServerSession,
): Promise<PaymentMethodAccountLinkageRow[]> {
  return withAuthorSession(session, async (tx) => {
    // الأرضية نفسها: القراءة كانت SECURITY DEFINER بلا فحص قدرة صريح،
    // لكنها تُستخدم من شاشة إعدادات لا يصلها إلا من يملك can_author.
    if (!(await canAuthorPaymentMethods(tx, session.userId))) {
      throw new Error(
        "لا تملك صلاحية عرض طرق الدفع — هذه الصلاحية لصاحب المنشأة والمدير وسوبر أدمن المنصة",
      );
    }
    return paymentMethodAccountLinkage(tx);
  });
}

export interface CreatePaymentMethodInput {
  nameAr: string;
  nameEn?: string | null;
  iconKey?: string | null;
  legacyId: string;
  contexts?: string[] | null;
  requiresReference?: boolean | null;
}

export function createPaymentMethodAction(
  session: ServerSession,
  input: CreatePaymentMethodInput,
): Promise<{ id: string }> {
  return withAuthorSession(session, async (tx) => {
    const id = await createTenantPaymentMethod(tx, session.userId, {
      nameAr: input.nameAr,
      nameEn: input.nameEn ?? null,
      iconKey: input.iconKey ?? null,
      legacyId: input.legacyId,
      contexts: input.contexts ?? null,
      requiresReference: input.requiresReference ?? null,
    });
    return { id };
  });
}

export function updatePaymentMethodIdentityAction(
  session: ServerSession,
  input: { id: string; nameAr?: string | null; nameEn?: string | null; iconKey?: string | null },
): Promise<PaymentMethodIdentityRow> {
  return withAuthorSession(session, (tx) => updatePaymentMethodIdentity(tx, session.userId, input));
}

export function removePaymentMethodAction(
  session: ServerSession,
  methodId: string,
): Promise<{ ok: true }> {
  return withAuthorSession(session, async (tx) => {
    await removeTenantPaymentMethod(tx, session.userId, methodId);
    return { ok: true as const };
  });
}

export function setPaymentMethodDefaultAccountAction(
  session: ServerSession,
  methodId: string,
  accountId: string | null,
): Promise<SetDefaultAccountResult> {
  return withAuthorSession(session, (tx) =>
    setPaymentMethodDefaultAccount(tx, session.userId, methodId, accountId),
  );
}
