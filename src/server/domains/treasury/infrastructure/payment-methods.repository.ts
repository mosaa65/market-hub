/**
 * مستودع طرق الدفع (إعدادات المنشأة) — المرحلة 13.2 (جزء 2-ب).
 * يعيد إنتاج دوال 011 الأصلية حرفيًا:
 *   create_tenant_payment_method، update_payment_method_identity،
 *   remove_tenant_payment_method، payment_method_account_linkage،
 *   set_payment_method_default_account (+ قراءات الإعدادات المستخدمة).
 *
 * ملاحظة: المشغّلات `payment_methods_authoring_guard` و
 * `payment_methods_delete_guard` تبقى في القاعدة وتعمل هنا كما عملت سابقًا —
 * لكنها تقرأ `auth.uid()`؛ لذا تُحقن الـ claims داخل المعاملة (انظر
 * withClaims في treasury.usecases) حتى تظل الحماية فعالة حرفيًا.
 */
import type { PoolClient } from "pg";

/** نفس can_author_payment_methods: سوبر أدمن المنصة أو owner/manager. */
export async function canAuthorPaymentMethods(tx: PoolClient, userId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT (public.is_platform_superadmin($1::uuid)
             OR public.has_role($1::uuid, 'owner')
             OR public.has_role($1::uuid, 'manager')) AS ok`,
    [userId],
  );
  return rows[0]?.ok === true;
}

export async function isPlatformSuperadmin(tx: PoolClient, userId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    "SELECT public.is_platform_superadmin($1::uuid) AS ok",
    [userId],
  );
  return rows[0]?.ok === true;
}

/** payment_method_resolve_id حرفيًا (معرّف كتالوجي ← قيمة ENUM ← كما هي). */
export async function paymentMethodResolveId(
  tx: PoolClient,
  value: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ id: string | null }>(
    `WITH norm AS (SELECT lower(btrim(coalesce($1, ''))) AS v)
     SELECT coalesce(
       (SELECT m.id FROM public.payment_methods m, norm n WHERE m.id = n.v),
       (SELECT public.payment_method_catalog_id(n.v) FROM norm n WHERE n.v <> ''),
       (SELECT nullif(n.v, '') FROM norm n)
     ) AS id`,
    [value],
  );
  return rows[0]?.id ?? null;
}

/** payment_method_ledger_account حرفيًا. */
export async function paymentMethodLedgerAccount(
  tx: PoolClient,
  methodId: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ code: string | null }>(
    "SELECT public.payment_method_ledger_account($1) AS code",
    [methodId],
  );
  return rows[0]?.code ?? null;
}

/* ───────────────────────────── create ──────────────────────────────── */

const ALLOWED_STORED = ["cash", "card", "bank_transfer", "mobile_money", "cheque"] as const;
const ALLOWED_CONTEXTS = [
  "pos",
  "sales",
  "purchases",
  "expenses",
  "customer_collection",
  "sales_returns",
  "purchase_returns",
] as const;

const LEDGER_KIND_BY_STORED: Record<string, "CASH" | "BANK" | "WALLET" | undefined> = {
  cash: "CASH",
  bank_transfer: "BANK",
  mobile_money: "WALLET",
};

function clean(label: string | null | undefined): string | null {
  const v = (label ?? "").trim();
  return v === "" ? null : v;
}

function sqlError(message: string, code: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

export async function createTenantPaymentMethod(
  tx: PoolClient,
  actor: string,
  input: {
    nameAr: string | null;
    nameEn: string | null;
    iconKey: string | null;
    legacyId: string | null;
    contexts?: string[] | null;
    requiresReference?: boolean | null;
  },
): Promise<string> {
  if (!(await canAuthorPaymentMethods(tx, actor))) {
    throw sqlError(
      "لا تملك صلاحية إضافة طرق دفع — هذه الصلاحية لصاحب المنشأة والمدير وسوبر أدمن المنصة",
      "42501",
    );
  }

  const name = clean(input.nameAr);
  if (name === null) throw sqlError("اسم طريقة الدفع مطلوب", "23514");
  if (name.length > 60) throw sqlError("اسم طريقة الدفع طويل جداً (الحد 60 حرفاً)", "23514");

  const nameEn = clean(input.nameEn);
  if (nameEn !== null && nameEn.length > 60) {
    throw sqlError("الاسم الإنجليزي طويل جداً (الحد 60 حرفاً)", "23514");
  }

  const legacy = (input.legacyId ?? "").trim().toLowerCase();
  if (!(ALLOWED_STORED as readonly string[]).includes(legacy)) {
    throw sqlError(
      `القيمة المخزّنة "${input.legacyId ?? "(فارغ)"}" غير متاحة لطريقة تنشئها المنشأة (المتاح: cash, bank_transfer, mobile_money)`,
      "23514",
    );
  }

  const kind = LEDGER_KIND_BY_STORED[legacy];
  if (!kind) {
    // card/cheque مسموحة كمخزّن تاريخي فقط ولا تُنشئ عائلة جديدة.
    throw sqlError(
      `القيمة المخزّنة "${input.legacyId ?? "(فارغ)"}" غير متاحة لطريقة تنشئها المنشأة (المتاح: cash, bank_transfer, mobile_money)`,
      "23514",
    );
  }

  const contexts =
    input.contexts && input.contexts.length > 0
      ? input.contexts
      : ["pos", "sales", "purchases", "expenses", "customer_collection"];
  const unknown = contexts.filter((c) => !(ALLOWED_CONTEXTS as readonly string[]).includes(c));
  if (unknown.length > 0) throw sqlError("أحد الأقسام المختارة غير معروف", "23514");

  const { rows: clash } = await tx.query<{ id: string }>(
    `SELECT m.id FROM public.payment_methods m
      WHERE m.is_active AND lower(btrim(m.name_ar)) = lower($1)`,
    [name],
  );
  if (clash[0]) {
    throw sqlError(`توجد طريقة دفع مفعّلة بهذا الاسم: ${name}`, "23505");
  }

  // نفس اشتقاق الترحيل 16: الاسم الإنجليزي، وإلا معرّف الكتالوج، وإلا بادئة محايدة.
  let base = (nameEn ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (base === "") {
    const resolvedId = await paymentMethodResolveId(tx, legacy);
    base = (resolvedId ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }
  if (base === "") {
    base = "tenant_" + legacy.replace(/^_+|_+$/g, "");
  }

  // مفتاح واحد لكل معرّف يُشتق من هذا الاسم.
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('payment_method_id:' || $1))", [base]);

  let autoId = base;
  let suffix = 1;
  for (;;) {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM public.payment_methods m WHERE m.id = $1",
      [autoId],
    );
    if (Number(rows[0].n) === 0) break;
    suffix += 1;
    autoId = `${base}_${suffix}`;
  }

  const { rows: orderRows } = await tx.query<{ next_order: number }>(
    "SELECT coalesce(max(m.sort_order), 100) + 10 AS next_order FROM public.payment_methods m",
  );
  const sortOrder = orderRows[0].next_order;
  const defaultAccountCode = await paymentMethodLedgerAccount(tx, legacy);

  await tx.query(
    `INSERT INTO public.payment_methods (
       id, name_ar, name_en, icon_key, is_active, sort_order, allowed_contexts,
       ledger_kind, default_account_code, is_credit_term, requires_reference,
       legacy_ids, legacy_id, default_ledger_kind, is_system, created_by, notes
     ) VALUES (
       -- is_active = false: مشغّل القاعدة guard_four_payment_method_catalogue يمنع
       -- تفعيل أي معرّف خارج الأربعة النظامية (اكتشفه اختبار 13.2-ب):
       -- طريقة المنشأة تُنشأ **معطلة** ويُفعّلها المشغّل عند ذكره كأساس لاختيار.
       $1, $2, $3, coalesce($4, 'wallet'), false, $5, $6::text[],
       $7, $8, false, coalesce($9, true),
       ARRAY[]::text[], $10, $7, false, $11::uuid, 'طريقة دفع أنشأتها المنشأة.'
     )`,
    [
      autoId,
      name,
      nameEn,
      clean(input.iconKey),
      sortOrder,
      contexts,
      kind,
      defaultAccountCode,
      input.requiresReference ?? null,
      legacy,
      actor,
    ],
  );

  await tx.query(
    `INSERT INTO public.payment_method_settings (
       payment_method_id, enabled, sort_order, enabled_contexts, created_by
     )
     SELECT m.id, true, m.sort_order, m.allowed_contexts, $2::uuid
       FROM public.payment_methods m
      WHERE m.id = $1
     ON CONFLICT (payment_method_id) DO NOTHING`,
    [autoId, actor],
  );

  await insertAudit(tx, actor, "payment_method.created", "payment_method", null, {
    id: autoId,
    name_ar: name,
    legacy_id: legacy,
    ledger_kind: kind,
    contexts,
    by_platform: await isPlatformSuperadmin(tx, actor),
  });

  return autoId;
}

/* ───────────────────────────── update ──────────────────────────────── */

export interface PaymentMethodIdentityRow {
  id: string;
  name_ar: string;
  name_en: string | null;
  icon_key: string | null;
  is_system: boolean;
}

export async function updatePaymentMethodIdentity(
  tx: PoolClient,
  actor: string,
  input: {
    id: string;
    nameAr?: string | null;
    nameEn?: string | null;
    iconKey?: string | null;
  },
): Promise<PaymentMethodIdentityRow> {
  if (!(await canAuthorPaymentMethods(tx, actor))) {
    throw sqlError(
      "لا تملك صلاحية تعديل طرق الدفع — هذه الصلاحية لصاحب المنشأة والمدير وسوبر أدمن المنصة",
      "42501",
    );
  }

  const { rows } = await tx.query<{
    name_ar: string;
    name_en: string | null;
    icon_key: string | null;
    is_system: boolean;
  }>(
    `SELECT name_ar, name_en, icon_key, is_system
       FROM public.payment_methods WHERE payment_methods.id = $1 FOR UPDATE`,
    [input.id],
  );
  const current = rows[0];
  if (!current) {
    throw sqlError(`طريقة الدفع "${input.id}" غير موجودة في الكتالوج`, "02000");
  }

  if (input.nameAr !== undefined && input.nameAr !== null && clean(input.nameAr) === null) {
    throw sqlError("اسم طريقة الدفع لا يمكن أن يكون فارغاً", "23514");
  }

  const nameAr = clean(input.nameAr) ?? current.name_ar;
  const nameEn =
    input.nameEn === undefined || input.nameEn === null ? current.name_en : clean(input.nameEn);
  const iconKey = clean(input.iconKey) ?? current.icon_key;

  const { rows: updated } = await tx.query<PaymentMethodIdentityRow>(
    `UPDATE public.payment_methods m
        SET name_ar = $2, name_en = $3, icon_key = $4, updated_at = now()
      WHERE m.id = $1
      RETURNING m.id, m.name_ar, m.name_en, m.icon_key, m.is_system`,
    [input.id, nameAr, nameEn, iconKey],
  );

  await insertAudit(tx, actor, "payment_method.updated", "payment_method", null, {
    id: input.id,
    name_ar: nameAr,
    name_en: nameEn,
    icon_key: iconKey,
    by_platform: await isPlatformSuperadmin(tx, actor),
  });

  return updated[0];
}

/* ───────────────────────────── remove ──────────────────────────────── */

export async function removeTenantPaymentMethod(
  tx: PoolClient,
  actor: string,
  methodId: string,
): Promise<void> {
  if (!(await canAuthorPaymentMethods(tx, actor))) {
    throw sqlError("لا تملك صلاحية حذف طرق الدفع", "42501");
  }

  const { rows } = await tx.query<{
    is_system: boolean;
    name_ar: string;
    legacy_id: string | null;
  }>(
    `SELECT is_system, name_ar, legacy_id FROM public.payment_methods
      WHERE public.payment_methods.id = $1 FOR UPDATE`,
    [methodId],
  );
  const row = rows[0];
  if (!row) {
    throw sqlError(`طريقة الدفع "${methodId}" غير موجودة`, "02000");
  }
  if (row.is_system) {
    throw sqlError(
      `لا يمكن حذف طريقة دفع نظامية (${methodId}) — عطّلها أو غيّر تسميتها بدلاً من ذلك`,
      "23514",
    );
  }

  const legacy = row.legacy_id;
  const { rows: usedRows } = await tx.query<{ in_use: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.customer_payment_splits s WHERE s.method::text = $1
       UNION ALL
       SELECT 1 FROM public.sales_returns  r WHERE r.refund_method::text = $1
       UNION ALL
       SELECT 1 FROM public.purchase_returns r WHERE r.refund_method::text = $1
       UNION ALL
       SELECT 1 FROM public.expenses e WHERE e.payment_method::text = $1
     ) AS in_use`,
    [legacy],
  );
  if (usedRows[0]?.in_use) {
    throw sqlError(
      `طريقة الدفع "${methodId}" مستخدمة في مستندات قائمة — عطّلها (Disabled) بدلاً من حذفها`,
      "23514",
    );
  }

  await insertAudit(tx, actor, "payment_method.deleted", "payment_method", null, {
    id: methodId,
    name_ar: row.name_ar,
    legacy_id: legacy,
    by_platform: await isPlatformSuperadmin(tx, actor),
  });

  await tx.query("DELETE FROM public.payment_methods WHERE public.payment_methods.id = $1", [
    methodId,
  ]);
}

/* ────────────────────────────── reads ──────────────────────────────── */

export interface PaymentMethodAccountLinkageRow {
  method_id: string;
  method_name: string;
  ledger_kind: string | null;
  is_active: boolean;
  account_code: string | null;
  account_name: string | null;
  account_exists: boolean;
  account_postable: boolean;
  is_healthy: boolean;
}

export async function paymentMethodAccountLinkage(
  tx: PoolClient,
): Promise<PaymentMethodAccountLinkageRow[]> {
  const { rows } = await tx.query<PaymentMethodAccountLinkageRow>(
    `SELECT m.id                        AS method_id,
            m.name_ar                   AS method_name,
            m.ledger_kind               AS ledger_kind,
            m.is_active                 AS is_active,
            coalesce(sa.code, l.account_code)               AS account_code,
            coalesce(sa.name_ar, ga.name_ar)                AS account_name,
            (coalesce(sa.id, ga.id) IS NOT NULL)            AS account_exists,
            coalesce(sa.is_postable, ga.is_postable, false) AS account_postable,
            CASE
              WHEN m.ledger_kind IN ('CREDIT', 'OTHER') THEN true
              ELSE coalesce(
                coalesce(sa.id, ga.id) IS NOT NULL
                AND coalesce(sa.is_postable, ga.is_postable, false)
                AND coalesce(sa.is_active, ga.is_active, false),
                false)
            END                         AS is_healthy
       FROM public.payment_methods m
       CROSS JOIN LATERAL (
         SELECT public.payment_method_ledger_account(m.id) AS account_code
       ) AS l
       LEFT JOIN public.payment_method_settings s ON s.payment_method_id = m.id
       LEFT JOIN public.accounts sa ON sa.id = s.default_account_id
       LEFT JOIN public.accounts ga ON ga.code = l.account_code
      ORDER BY m.sort_order, m.id`,
  );
  return rows;
}

/* ────────────────────── default-account linkage ────────────────────── */

export interface SetDefaultAccountResult {
  payment_method_id: string;
  default_account_id: string | null;
  account_code: string | null;
}

export async function setPaymentMethodDefaultAccount(
  tx: PoolClient,
  actor: string,
  methodId: string,
  accountId: string | null,
): Promise<SetDefaultAccountResult> {
  if (!(await canAuthorPaymentMethods(tx, actor))) {
    throw sqlError(
      "لا تملك صلاحية تعديل طرق الدفع — هذه الصلاحية لصاحب المنشأة والمدير وسوبر أدمن المنصة",
      "42501",
    );
  }

  // قبل 13.2-ب كانت الدالة تقرأ is_active = true؛ بعد إنشاء طرق المنشأة معطّلة
  // (guard_four_payment_method_catalogue) يُقبل الربط لطريقة موجودة غير نظامية.
  const { rows: kindRows } = await tx.query<{ ledger_kind: string | null; is_system: boolean }>(
    "SELECT m.ledger_kind, m.is_system FROM public.payment_methods m WHERE m.id = $1",
    [methodId],
  );
  const kind = kindRows[0]?.ledger_kind ?? null;
  if (!kindRows[0]) {
    throw sqlError(`طريقة الدفع غير موجودة أو متوقفة: ${methodId}`, "23503");
  }
  if (!["CASH", "BANK", "WALLET"].includes(kind ?? "")) {
    throw sqlError(`هذه الطريقة لا تُسوّى على حساب: ${methodId}`, "23514");
  }

  if (accountId) {
    const { rows } = await tx.query<{
      code: string;
      is_postable: boolean;
      is_active: boolean;
    }>("SELECT code, is_postable, is_active FROM public.accounts a WHERE a.id = $1::uuid", [
      accountId,
    ]);
    const acct = rows[0];
    if (!acct) {
      throw sqlError("الحساب غير موجود في دليل الحسابات", "23503");
    }
    if (acct.is_postable !== true || acct.is_active !== true) {
      throw sqlError(`الحساب "${acct.code}" غير قابل للترحيل أو غير مفعّل`, "23514");
    }

    const expected = kind === "CASH" ? "1101" : kind === "BANK" ? "1111" : "1131";
    const expectedCode = (await paymentMethodLedgerAccount(tx, methodId)) ?? expected;
    const inFamily =
      acct.code === expected ||
      acct.code.startsWith(expected) ||
      acct.code === expectedCode ||
      acct.code.startsWith(expectedCode);
    if (!inFamily) {
      throw sqlError(
        `الحساب "${acct.code}" لا ينتمي إلى عائلة هذه الطريقة (المتوقع ${expected} أو أحد فروعه)`,
        "23514",
      );
    }
  }

  await tx.query(
    `INSERT INTO public.payment_method_settings AS s (
       payment_method_id, enabled, sort_order, enabled_contexts, default_account_id,
       updated_at, updated_by
     )
     VALUES (
       $1, true,
       coalesce((SELECT m.sort_order FROM public.payment_methods m WHERE m.id = $1), 100),
       ARRAY[]::text[], $2::uuid, now(), $3::uuid
     )
     ON CONFLICT (payment_method_id) DO UPDATE
       SET default_account_id = EXCLUDED.default_account_id,
           updated_at         = now(),
           updated_by         = EXCLUDED.updated_by`,
    [methodId, accountId, actor],
  );

  const { rows } = await tx.query<SetDefaultAccountResult>(
    `SELECT s.payment_method_id, s.default_account_id::text AS default_account_id, a.code
       FROM public.payment_method_settings s
       LEFT JOIN public.accounts a ON a.id = s.default_account_id
      WHERE s.payment_method_id = $1`,
    [methodId],
  );
  return rows[0];
}

/* ─────────────────────────────── helpers ───────────────────────────── */

async function insertAudit(
  tx: PoolClient,
  actor: string,
  action: string,
  entityType: string,
  entityId: string | null,
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.query(
    `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
     VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb)`,
    [actor, action, entityType, entityId, JSON.stringify(payload)],
  );
}
