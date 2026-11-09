/**
 * Use Case: approve_item_policy_change — نُقل من القاعدة إلى الباك اند
 * (كان في 005_products_and_inventory.sql، أزيل من المِجرى).
 *
 * مطابق للسلوك المعتمد:
 *  - actor owner أو manager (فحص صريح عبر has_role المتبقية في القاعدة —
 *    مصدر الحقيقة الوحيد أثناء الانتقال).
 *  - السبب مكتوب إلزامي لكل تغيير سياسة.
 *  - القواعد: SERVICE ⇒ UNTRACKED فقط؛ UNTRACKED ⇒ tracking NONE؛
 *    costing NONE ⇒ غير متتبع؛ TRACKED يتطلب طريقة تقييم ≠ NONE؛
 *    الخروج من TRACKED مع رصيد شركة غير صفري مرفوض.
 *  - فتح حراس السياسة داخل المعاملة فقط: set_config('app.allow_policy_change','on',true)
 *    ثم UPDATE products.
 *  - لقطة تدقيق before/after عبر INSERT مباشر في public.audit_logs
 *    (actor_id nullable) بنفس حقول الدالة الأصلية public.audit_item_policy_snapshot
 *    التي كان المستهلك الوحيد لها هو هذه العملية المنقولة نفسها.
 *
 * ملاحظة أمان (نفس نمط identity.repository): الدالة الأصلية SECURITY DEFINER،
 * والمكافئ الخادمي تشغيل الكتابة بـ service_role بعد فحص الدور صراحة.
 */
import type { PoolClient } from "pg";
import {
  AuthorizationError,
  BusinessRuleError,
  NotFoundError,
} from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { hasRole } from "@/server/domains/identity/infrastructure/identity.repository";

export type ItemNature = "GOOD" | "SERVICE";
export type InventoryPolicy = "TRACKED" | "UNTRACKED" | "CUSTOMER_OWNED";
export type ItemTracking = "NONE" | "BATCH" | "SERIAL";
export type CostingMethod = "MOVING_AVERAGE" | "FIFO" | "STANDARD" | "NONE";

export interface ApprovePolicyChangeInput {
  itemId: string;
  itemNature: ItemNature;
  inventoryPolicy: InventoryPolicy;
  costingMethod: CostingMethod;
  tracking: ItemTracking;
  reason: string;
}

export interface ApprovePolicyChangeResult {
  /** معرّف صف لقطة التدقيق المُنشأ (قد يكون نصًا من الدالة الأصلية). */
  auditId: string | null;
}

export async function approveItemPolicyChange(
  session: ServerSession,
  input: ApprovePolicyChangeInput,
): Promise<ApprovePolicyChangeResult> {
  return withTransaction({}, async (tx: PoolClient) => {
    const isOwner = await hasRole(tx, session.userId, "owner");
    const isManager = await hasRole(tx, session.userId, "manager");
    if (!isOwner && !isManager) {
      throw new AuthorizationError("Only an owner or manager may approve an item policy change");
    }

    const reason = input.reason.trim();
    if (reason === "") {
      throw new BusinessRuleError("A written reason is required for every policy change");
    }

    const { rows: productRows } = await tx.query<{
      item_nature: string;
      inventory_policy: string;
      costing_method: string;
      tracking: string;
    }>(
      `SELECT item_nature::text, inventory_policy::text, costing_method::text, tracking::text
         FROM public.products WHERE id = $1::uuid FOR UPDATE`,
      [input.itemId],
    );
    if (productRows.length === 0) {
      throw new NotFoundError("product", input.itemId);
    }
    const current = productRows[0];
    const currentPolicy = current.inventory_policy;

    // Rule 2: الخدمة ليست وسيلة لإيقاف تتبع المخزون، ولا تحمل رصيدًا.
    if (input.itemNature === "SERVICE" && input.inventoryPolicy !== "UNTRACKED") {
      throw new BusinessRuleError("A SERVICE can only be UNTRACKED");
    }
    if (input.inventoryPolicy === "UNTRACKED" && input.tracking !== "NONE") {
      throw new BusinessRuleError("An UNTRACKED item cannot require batch or serial tracking");
    }
    if (input.costingMethod === "NONE" && input.inventoryPolicy !== "UNTRACKED") {
      throw new BusinessRuleError("Costing method NONE is only valid for an UNTRACKED item");
    }

    // الخروج من التتبع مع رصيد قائم يتيمة المخزون — يجب تصفيره أولًا.
    const { rows: balanceRows } = await tx.query<{ balance: string }>(
      `SELECT coalesce(sum(i.quantity), 0)::text AS balance
         FROM public.inventory i
        WHERE i.product_id = $1::uuid
          AND i.owner_type = 'COMPANY'
          AND i.owner_id IS NULL`,
      [input.itemId],
    );
    const balance = Number(balanceRows[0]?.balance ?? 0);
    if (input.inventoryPolicy !== "TRACKED" && currentPolicy === "TRACKED" && balance !== 0) {
      throw new BusinessRuleError(
        `Item ${input.itemId} still holds ${balance} units. Clear the balance with an adjustment before leaving TRACKED.`,
      );
    }

    if (input.inventoryPolicy === "TRACKED" && input.costingMethod === "NONE") {
      throw new BusinessRuleError("A TRACKED item requires a costing method other than NONE");
    }

    const before = {
      item_nature: current.item_nature,
      inventory_policy: current.inventory_policy,
      costing_method: current.costing_method,
      tracking: current.tracking,
    };
    const after = {
      item_nature: input.itemNature,
      inventory_policy: input.inventoryPolicy,
      costing_method: input.costingMethod,
      tracking: input.tracking,
    };

    // فتح الحارس لهذه المعاملة فقط (transaction-scoped، لا يتسرب لعبارة أخرى).
    await tx.query("SELECT set_config('app.allow_policy_change', 'on', true)");

    await tx.query(
      `UPDATE public.products
          SET item_nature      = $2::public.item_nature,
              inventory_policy = $3::public.inventory_policy,
              costing_method   = $4::public.costing_method,
              tracking         = $5::public.item_tracking,
              updated_at       = now()
        WHERE id = $1::uuid`,
      [input.itemId, input.itemNature, input.inventoryPolicy, input.costingMethod, input.tracking],
    );

    // لقطة تدقيق — مطابقة لما كانت تكتبه audit_item_policy_snapshot (005):
    // action coalesce، entity_type 'product_policy'، payload بـ before/after/
    // source_document/recorded_at. actor_id يُمرر صراحة لأن call_site بـ service_role.
    const { rows: auditRows } = await tx.query<{ id: string }>(
      `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
       VALUES (
         $1::uuid,
         coalesce(nullif(btrim('item_policy.changed'), ''), 'item_policy.updated'),
         'product_policy',
         $2::uuid,
         jsonb_build_object(
           'before', $3::jsonb,
           'after', $4::jsonb,
           'source_document', $5::text,
           'recorded_at', now()
         )
       )
       RETURNING id::text AS id`,
      [
        session.userId,
        input.itemId,
        JSON.stringify(before),
        JSON.stringify(after),
        `approval:${reason}`,
      ],
    );

    return { auditId: auditRows[0]?.id ?? null };
  });
}
