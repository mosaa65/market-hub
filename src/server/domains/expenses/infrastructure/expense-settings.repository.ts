/**
 * مستودع إعدادات المصاريف — المرحلة 13.2 (جزء 2-ب).
 * يعيد إنتاج قراءات/كتابات دوال 010 الأصلية حرفيًا:
 *   expense_category_management، expense_category_postable_accounts،
 *   expense_ledger_account_management، save_expense_category،
 *   delete_expense_category، set_expense_category_account،
 *   set_expense_ledger_account، set_production_expense_category_eligibility،
 *   expense_approval_rule_management، save_expense_approval_rule،
 *   delete_expense_approval_rule.
 *
 * ADR-004: SQL هنا فقط. الرسائل نفسها (بالعربية حيث كانت) حتى تظل الواجهة
 * تعرض ما كانت تعرضه.
 */
import type { PoolClient } from "pg";
import { expenseRound } from "./expenses.repository";

/* ─────────────────────────────── reads ─────────────────────────────── */

export interface ExpenseCategoryManagementRow {
  id: string;
  name: string;
  name_ar: string | null;
  notes: string | null;
  is_active: boolean;
  production_cost_eligible: boolean;
  account_id: string | null;
  account_code: string | null;
  account_name_ar: string | null;
}

export async function expenseCategoryManagement(
  tx: PoolClient,
): Promise<ExpenseCategoryManagementRow[]> {
  const { rows } = await tx.query<ExpenseCategoryManagementRow>(
    `SELECT c.id::text AS id, c.name, c.name_ar, c.notes, c.is_active,
            c.production_cost_eligible, c.account_id::text AS account_id,
            a.code::text AS account_code, a.name_ar AS account_name_ar
       FROM public.expense_categories c
       LEFT JOIN public.accounts a ON a.id = c.account_id
      ORDER BY c.sort_order, c.name`,
  );
  return rows;
}

export interface ExpensePostableAccountRow {
  id: string;
  code: string;
  name_ar: string | null;
}

export async function expenseCategoryPostableAccounts(
  tx: PoolClient,
): Promise<ExpensePostableAccountRow[]> {
  const { rows } = await tx.query<ExpensePostableAccountRow>(
    `SELECT a.id::text AS id, a.code::text AS code, a.name_ar
       FROM public.accounts a
      WHERE a.account_type::text = 'EXPENSE' AND a.is_active AND a.is_postable
      ORDER BY a.code`,
  );
  return rows;
}

export interface ExpenseLedgerRoleRow {
  role: string;
  account_id: string | null;
  account_code: string | null;
  account_name_ar: string | null;
  account_type: string | null;
}

export interface ExpenseLedgerAccountRow {
  id: string;
  code: string;
  name_ar: string | null;
  account_type: string;
}

export interface ExpenseLedgerManagement {
  roles: ExpenseLedgerRoleRow[];
  accounts: ExpenseLedgerAccountRow[];
}

export async function expenseLedgerAccountManagement(
  tx: PoolClient,
): Promise<ExpenseLedgerManagement> {
  const { rows: roles } = await tx.query<ExpenseLedgerRoleRow>(
    `SELECT r.role,
            m.account_id::text AS account_id,
            a.code::text AS account_code,
            a.name_ar AS account_name_ar,
            a.account_type::text AS account_type
       FROM (VALUES
         ('INPUT_TAX'), ('SUPPLIER_PAYABLE'), ('EMPLOYEE_PAYABLE'), ('OTHER_PAYABLE')
       ) r(role)
       LEFT JOIN public.expense_ledger_account_mappings m ON m.role = r.role
       LEFT JOIN public.accounts a ON a.id = m.account_id
      ORDER BY r.role`,
  );
  const { rows: accounts } = await tx.query<ExpenseLedgerAccountRow>(
    `SELECT a.id::text AS id, a.code::text AS code, a.name_ar, a.account_type::text AS account_type
       FROM public.accounts a
      WHERE a.is_active AND a.is_postable
        AND a.account_type::text IN ('ASSET', 'LIABILITY')
      ORDER BY a.code`,
  );
  return { roles, accounts };
}

export interface ExpenseApprovalRuleRow {
  id: string;
  min_amount: string;
  required_role_rank: number;
}

export async function expenseApprovalRuleManagement(
  tx: PoolClient,
): Promise<ExpenseApprovalRuleRow[]> {
  const { rows } = await tx.query<ExpenseApprovalRuleRow>(
    `SELECT r.id::text AS id, r.min_amount::text AS min_amount, r.required_role_rank
       FROM public.expense_approval_rules r
      ORDER BY r.min_amount`,
  );
  return rows;
}

/* ─────────────────────────── category writes ───────────────────────── */

export interface ExpenseCategoryRow {
  id: string;
  name: string;
  name_ar: string | null;
  notes: string | null;
  is_active: boolean;
  production_cost_eligible: boolean;
  account_id: string | null;
  sort_order: number;
}

export async function saveExpenseCategory(
  tx: PoolClient,
  actor: string,
  input: {
    id?: string | null;
    name?: string | null;
    nameAr?: string | null;
    sortOrder?: number | null;
    notes?: string | null;
    isActive?: boolean | null;
  },
): Promise<ExpenseCategoryRow> {
  const name = input.name?.trim() ? input.name.trim() : null;

  if (!input.id) {
    if (name === null) {
      throw Object.assign(new Error("A category needs a name"), { code: "22023" });
    }
    const { rows } = await tx.query<ExpenseCategoryRow>(
      `INSERT INTO public.expense_categories (name, name_ar, sort_order, notes, created_by, is_active)
       VALUES ($1,
               nullif(btrim(coalesce($2, '')), ''),
               coalesce($3, 100),
               nullif(btrim(coalesce($4, '')), ''),
               $5::uuid,
               coalesce($6, true))
       RETURNING id::text AS id, name, name_ar, notes, is_active,
                 production_cost_eligible, account_id::text AS account_id, sort_order`,
      [
        name,
        input.nameAr ?? null,
        input.sortOrder ?? null,
        input.notes ?? null,
        actor,
        input.isActive ?? null,
      ],
    );
    await insertAudit(tx, actor, "expense.category.created", "expense_category", rows[0].id, {
      name: rows[0].name,
    });
    return rows[0];
  }

  if (name !== null) {
    const { rows: clash } = await tx.query<{ id: string }>(
      `SELECT id::text AS id FROM public.expense_categories c
        WHERE upper(btrim(c.name)) = upper($1) AND c.id <> $2::uuid`,
      [name, input.id],
    );
    if (clash[0]) {
      throw Object.assign(new Error(`A category named "${name}" already exists`), {
        code: "23505",
      });
    }
  }

  const { rows } = await tx.query<ExpenseCategoryRow>(
    `UPDATE public.expense_categories
        SET name       = coalesce($2, name),
            name_ar    = CASE WHEN $3::text IS NULL THEN name_ar
                              ELSE nullif(btrim($3), '') END,
            sort_order = coalesce($4, sort_order),
            notes      = CASE WHEN $5::text IS NULL THEN notes
                              ELSE nullif(btrim($5), '') END,
            is_active  = coalesce($6, is_active)
      WHERE id = $1::uuid
      RETURNING id::text AS id, name, name_ar, notes, is_active,
                production_cost_eligible, account_id::text AS account_id, sort_order`,
    [
      input.id,
      name,
      input.nameAr ?? null,
      input.sortOrder ?? null,
      input.notes ?? null,
      input.isActive ?? null,
    ],
  );
  if (!rows[0]) {
    throw Object.assign(new Error("Category not found"), { code: "P0002" });
  }
  await insertAudit(tx, actor, "expense.category.updated", "expense_category", rows[0].id, {
    name: rows[0].name,
    is_active: rows[0].is_active,
  });
  return rows[0];
}

export async function deleteExpenseCategory(
  tx: PoolClient,
  actor: string,
  categoryId: string,
): Promise<ExpenseCategoryRow> {
  const { rows: usedRows } = await tx.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM public.expense_lines WHERE category_id = $1::uuid",
    [categoryId],
  );
  const used = Number(usedRows[0]?.n ?? 0);

  if (used > 0) {
    const { rows } = await tx.query<ExpenseCategoryRow>(
      `UPDATE public.expense_categories SET is_active = false WHERE id = $1::uuid
       RETURNING id::text AS id, name, name_ar, notes, is_active,
                 production_cost_eligible, account_id::text AS account_id, sort_order`,
      [categoryId],
    );
    await insertAudit(tx, actor, "expense.category.archived", "expense_category", categoryId, {
      reason: "in_use",
      usage_count: used,
    });
    return rows[0];
  }

  const { rows } = await tx.query<ExpenseCategoryRow>(
    `DELETE FROM public.expense_categories WHERE id = $1::uuid
     RETURNING id::text AS id, name, name_ar, notes, is_active,
               production_cost_eligible, account_id::text AS account_id, sort_order`,
    [categoryId],
  );
  if (!rows[0]) {
    throw Object.assign(new Error("Category not found"), { code: "P0002" });
  }
  await insertAudit(tx, actor, "expense.category.deleted", "expense_category", categoryId, {
    name: rows[0].name,
  });
  return rows[0];
}

export async function setExpenseCategoryAccount(
  tx: PoolClient,
  actor: string,
  categoryId: string | null,
  accountId: string | null,
): Promise<ExpenseCategoryRow> {
  if (!categoryId) {
    throw Object.assign(new Error("اختر تصنيف المصروف"), { code: "22023" });
  }

  let accountCode: string | null = null;
  if (accountId) {
    const { rows } = await tx.query<{
      code: string;
      account_type: string;
      is_active: boolean;
      is_postable: boolean;
    }>(
      `SELECT code, account_type::text AS account_type, is_active, is_postable
         FROM public.accounts WHERE id = $1::uuid FOR SHARE`,
      [accountId],
    );
    const acc = rows[0];
    if (
      !acc ||
      acc.account_type !== "EXPENSE" ||
      acc.is_active !== true ||
      acc.is_postable !== true
    ) {
      throw Object.assign(new Error("يجب اختيار حساب مصروف نشط وقابل للترحيل"), {
        code: "22023",
      });
    }
    accountCode = acc.code;
  }

  const { rows } = await tx.query<ExpenseCategoryRow>(
    `UPDATE public.expense_categories
        SET account_id = $2::uuid,
            production_cost_eligible = CASE WHEN $2::uuid IS NULL THEN false
                                            ELSE production_cost_eligible END
      WHERE id = $1::uuid
      RETURNING id::text AS id, name, name_ar, notes, is_active,
                production_cost_eligible, account_id::text AS account_id, sort_order`,
    [categoryId, accountId],
  );
  if (!rows[0]) {
    throw Object.assign(new Error("تصنيف المصروف غير موجود"), { code: "P0002" });
  }

  await insertAudit(tx, actor, "expense.category.account_changed", "expense_category", categoryId, {
    account_id: accountId,
    account_code: accountCode,
    production_cost_eligible: rows[0].production_cost_eligible,
  });
  return rows[0];
}

export async function setProductionExpenseCategoryEligibility(
  tx: PoolClient,
  actor: string,
  categoryId: string | null,
  eligible: boolean | null,
): Promise<boolean> {
  if (!categoryId || eligible === null || eligible === undefined) {
    throw Object.assign(new Error("اختر تصنيف المصروف وحالة الأهلية"), { code: "22023" });
  }

  const { rows } = await tx.query<{
    name: string | null;
    account_type: string | null;
    is_active: boolean | null;
    is_postable: boolean | null;
  }>(
    `SELECT coalesce(c.name_ar, c.name) AS name, a.account_type::text AS account_type,
            a.is_active, a.is_postable
       FROM public.expense_categories c
       LEFT JOIN public.accounts a ON a.id = c.account_id
      WHERE c.id = $1::uuid
      FOR UPDATE OF c`,
    [categoryId],
  );
  const row = rows[0];
  if (!row) {
    throw Object.assign(new Error("تصنيف المصروف غير موجود"), { code: "P0002" });
  }
  if (
    eligible &&
    (row.account_type !== "EXPENSE" || row.is_active !== true || row.is_postable !== true)
  ) {
    throw new Error("اربط التصنيف بحساب مصروف نشط وقابل للترحيل قبل تأهيله للإنتاج");
  }

  await tx.query(
    "UPDATE public.expense_categories SET production_cost_eligible = $2 WHERE id = $1::uuid",
    [categoryId, eligible],
  );
  await insertAudit(
    tx,
    actor,
    "expense.category.production_eligibility_changed",
    "expense_category",
    categoryId,
    { name: row.name, production_cost_eligible: eligible },
  );
  return eligible;
}

/* ────────────────────────── ledger-role writes ─────────────────────── */

const LEDGER_ROLE_TYPE: Record<string, "ASSET" | "LIABILITY"> = {
  INPUT_TAX: "ASSET",
  SUPPLIER_PAYABLE: "LIABILITY",
  EMPLOYEE_PAYABLE: "LIABILITY",
  OTHER_PAYABLE: "LIABILITY",
};

export async function setExpenseLedgerAccount(
  tx: PoolClient,
  actor: string,
  role: string,
  accountId: string | null,
): Promise<void> {
  const expectedType = LEDGER_ROLE_TYPE[role] ?? null;
  if (expectedType === null || !accountId) {
    throw Object.assign(new Error("Choose a supported expense ledger role and account"), {
      code: "22023",
    });
  }
  const { rows } = await tx.query<{
    code: string;
    account_type: string;
    is_active: boolean;
    is_postable: boolean;
  }>(
    `SELECT code, account_type::text AS account_type, is_active, is_postable
       FROM public.accounts WHERE id = $1::uuid FOR SHARE`,
    [accountId],
  );
  const acc = rows[0];
  if (!acc || acc.account_type !== expectedType || !acc.is_active || !acc.is_postable) {
    throw Object.assign(
      new Error(`The selected account must be active, postable, and of type ${expectedType}`),
      { code: "22023" },
    );
  }

  await tx.query(
    `INSERT INTO public.expense_ledger_account_mappings(role, account_id, updated_by, updated_at)
     VALUES ($1, $2::uuid, $3::uuid, now())
     ON CONFLICT (role) DO UPDATE
       SET account_id = EXCLUDED.account_id,
           updated_by = EXCLUDED.updated_by,
           updated_at = EXCLUDED.updated_at`,
    [role, accountId, actor],
  );
  await insertAudit(tx, actor, "expense.ledger_account.changed", "expense_ledger_account", null, {
    role,
    account_id: accountId,
    account_code: acc.code,
  });
}

/* ───────────────────────── approval-rule writes ────────────────────── */

export async function saveExpenseApprovalRule(
  tx: PoolClient,
  actor: string,
  minAmount: number | null,
  requiredRoleRank: number | null,
): Promise<{ id: string; min_amount: string; required_role_rank: number }> {
  if (
    minAmount === null ||
    minAmount === undefined ||
    minAmount < 0 ||
    (requiredRoleRank !== 40 && requiredRoleRank !== 50)
  ) {
    throw Object.assign(
      new Error("Use a non-negative amount and choose manager or owner approval"),
      { code: "22023" },
    );
  }

  const { rows } = await tx.query<{ id: string; min_amount: string; required_role_rank: number }>(
    `INSERT INTO public.expense_approval_rules(min_amount, required_role_rank, created_by, updated_at)
     VALUES (public.expense_round($1::numeric), $2, $3::uuid, now())
     ON CONFLICT (min_amount) DO UPDATE
       SET required_role_rank = EXCLUDED.required_role_rank,
           updated_at = now()
     RETURNING id::text AS id, min_amount::text AS min_amount, required_role_rank`,
    [expenseRound(minAmount), requiredRoleRank, actor],
  );
  await insertAudit(tx, actor, "expense.approval_rule.saved", "expense_approval_rule", rows[0].id, {
    minimum_amount: rows[0].min_amount,
    required_role_rank: rows[0].required_role_rank,
  });
  return rows[0];
}

export async function deleteExpenseApprovalRule(
  tx: PoolClient,
  actor: string,
  ruleId: string,
): Promise<void> {
  const { rows } = await tx.query<{ min_amount: string }>(
    `SELECT min_amount::text AS min_amount FROM public.expense_approval_rules
      WHERE id = $1::uuid FOR UPDATE`,
    [ruleId],
  );
  if (!rows[0]) return;
  if (Number(rows[0].min_amount) === 0) {
    throw Object.assign(new Error("The base manager approval rule cannot be removed"), {
      code: "55000",
    });
  }
  await tx.query("DELETE FROM public.expense_approval_rules WHERE id = $1::uuid", [ruleId]);
  await insertAudit(tx, actor, "expense.approval_rule.deleted", "expense_approval_rule", ruleId, {
    minimum_amount: rows[0].min_amount,
  });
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
