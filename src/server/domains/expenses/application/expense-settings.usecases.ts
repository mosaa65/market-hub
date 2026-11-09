/**
 * Use Cases: إعدادات المصاريف — المرحلة 13.2 (جزء 2-ب).
 * نقل حرفي لدوال 010/011: قراءات الإدارة + كتابات التصنيفات/حسابات الدفتر/
 * قواعد الموافقة. كلها كانت SECURITY DEFINER تحت `expense_assert_capability`
 * بصلاحية `expense.category.manage` (رتبة ≥ 40) — يُعاد الفحص نفسه هنا.
 */
import type { PoolClient } from "pg";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import {
  expenseAssertCapability,
  expenseCan,
} from "@/server/domains/expenses/infrastructure/expenses.repository";
import {
  deleteExpenseApprovalRule,
  deleteExpenseCategory,
  expenseApprovalRuleManagement,
  expenseCategoryManagement,
  expenseCategoryPostableAccounts,
  expenseLedgerAccountManagement,
  saveExpenseApprovalRule,
  saveExpenseCategory,
  setExpenseCategoryAccount,
  setExpenseLedgerAccount,
  setProductionExpenseCategoryEligibility,
  type ExpenseApprovalRuleRow,
  type ExpenseCategoryManagementRow,
  type ExpenseCategoryRow,
  type ExpenseLedgerManagement,
  type ExpensePostableAccountRow,
} from "../infrastructure/expense-settings.repository";

const CAPABILITY = "expense.category.manage";

/** فحص القدرة كما في expense_assert_capability — بنفس رسالة الرفض. */
export async function assertCategoryCapability(
  tx: PoolClient,
  session: ServerSession,
): Promise<void> {
  await expenseAssertCapability(tx, session.userId, CAPABILITY);
}

/** القدرة تُعاد للواجهة كما في expense_detail (can_*). */
export async function canManageExpenseSettings(
  tx: PoolClient,
  session: ServerSession,
): Promise<boolean> {
  return expenseCan(tx, session.userId, CAPABILITY);
}

/* ─────────────────────────────── reads ─────────────────────────────── */

export function readExpenseCategories(
  session: ServerSession,
): Promise<ExpenseCategoryManagementRow[]> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return expenseCategoryManagement(tx);
  });
}

export function readExpenseCategoryAccounts(
  session: ServerSession,
): Promise<ExpensePostableAccountRow[]> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return expenseCategoryPostableAccounts(tx);
  });
}

export function readExpenseLedgerAccounts(
  session: ServerSession,
): Promise<ExpenseLedgerManagement> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return expenseLedgerAccountManagement(tx);
  });
}

export function readExpenseApprovalRules(
  session: ServerSession,
): Promise<ExpenseApprovalRuleRow[]> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return expenseApprovalRuleManagement(tx);
  });
}

/* ────────────────────────────── writes ─────────────────────────────── */

export interface SaveExpenseCategoryInput {
  id?: string | null;
  name?: string | null;
  nameAr?: string | null;
  sortOrder?: number | null;
  notes?: string | null;
  isActive?: boolean | null;
}

export function saveExpenseCategoryAction(
  session: ServerSession,
  input: SaveExpenseCategoryInput,
): Promise<ExpenseCategoryRow> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return saveExpenseCategory(tx, session.userId, input);
  });
}

export function deleteExpenseCategoryAction(
  session: ServerSession,
  categoryId: string,
): Promise<ExpenseCategoryRow> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return deleteExpenseCategory(tx, session.userId, categoryId);
  });
}

export function setExpenseCategoryAccountAction(
  session: ServerSession,
  categoryId: string,
  accountId: string | null,
): Promise<ExpenseCategoryRow> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return setExpenseCategoryAccount(tx, session.userId, categoryId, accountId);
  });
}

export function setProductionExpenseEligibilityAction(
  session: ServerSession,
  categoryId: string,
  eligible: boolean,
): Promise<boolean> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return setProductionExpenseCategoryEligibility(tx, session.userId, categoryId, eligible);
  });
}

export function setExpenseLedgerAccountAction(
  session: ServerSession,
  role: string,
  accountId: string,
): Promise<{ ok: true }> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    await setExpenseLedgerAccount(tx, session.userId, role, accountId);
    return { ok: true as const };
  });
}

export function saveExpenseApprovalRuleAction(
  session: ServerSession,
  minAmount: number,
  requiredRoleRank: number,
): Promise<{ id: string; min_amount: string; required_role_rank: number }> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    return saveExpenseApprovalRule(tx, session.userId, minAmount, requiredRoleRank);
  });
}

export function deleteExpenseApprovalRuleAction(
  session: ServerSession,
  ruleId: string,
): Promise<{ ok: true }> {
  return withTransaction(async (tx) => {
    await assertCategoryCapability(tx, session);
    await deleteExpenseApprovalRule(tx, session.userId, ruleId);
    return { ok: true as const };
  });
}
