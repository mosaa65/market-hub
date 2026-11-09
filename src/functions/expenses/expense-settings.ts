/** Transport — المرحلة 13.2 (جزء 2-ب): إعدادات المصاريف.
 *  استبدال: expense_category_management، expense_category_postable_accounts،
 *  expense_ledger_account_management، expense_approval_rule_management،
 *  save_expense_category، delete_expense_category، set_expense_category_account،
 *  set_expense_ledger_account، set_production_expense_category_eligibility،
 *  save_expense_approval_rule، delete_expense_approval_rule. */
import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sessionFromContext } from "@/server/shared/auth/session";
import {
  deleteExpenseApprovalRuleAction,
  deleteExpenseCategoryAction,
  readExpenseApprovalRules,
  readExpenseCategories,
  readExpenseCategoryAccounts,
  readExpenseLedgerAccounts,
  saveExpenseApprovalRuleAction,
  saveExpenseCategoryAction,
  setExpenseCategoryAccountAction,
  setExpenseLedgerAccountAction,
  setProductionExpenseEligibilityAction,
} from "@/server/domains/expenses/application/expense-settings.usecases";

export const expenseCategoriesFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => readExpenseCategories(sessionFromContext(context)));

export const expenseCategoryAccountsFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => readExpenseCategoryAccounts(sessionFromContext(context)));

export const expenseLedgerAccountsFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => readExpenseLedgerAccounts(sessionFromContext(context)));

export const expenseApprovalRulesFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => readExpenseApprovalRules(sessionFromContext(context)));

const saveCategorySchema = z.object({
  id: z.string().uuid().nullable().optional(),
  name: z.string().nullable().optional(),
  nameAr: z.string().nullable().optional(),
  sortOrder: z.number().int().nullable().optional(),
  notes: z.string().nullable().optional(),
  isActive: z.boolean().nullable().optional(),
});

export const saveExpenseCategoryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(saveCategorySchema.parse)
  .handler(async ({ data, context }) =>
    saveExpenseCategoryAction(sessionFromContext(context), data),
  );

export const deleteExpenseCategoryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: z.string().uuid() }).parse)
  .handler(async ({ data, context }) =>
    deleteExpenseCategoryAction(sessionFromContext(context), data.id),
  );

export const setExpenseCategoryAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({ categoryId: z.string().uuid(), accountId: z.string().uuid().nullable() }).parse,
  )
  .handler(async ({ data, context }) =>
    setExpenseCategoryAccountAction(sessionFromContext(context), data.categoryId, data.accountId),
  );

export const setProductionExpenseEligibilityFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ categoryId: z.string().uuid(), eligible: z.boolean() }).parse)
  .handler(async ({ data, context }) =>
    setProductionExpenseEligibilityAction(
      sessionFromContext(context),
      data.categoryId,
      data.eligible,
    ),
  );

export const setExpenseLedgerAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      role: z.enum(["INPUT_TAX", "SUPPLIER_PAYABLE", "EMPLOYEE_PAYABLE", "OTHER_PAYABLE"]),
      accountId: z.string().uuid(),
    }).parse,
  )
  .handler(async ({ data, context }) =>
    setExpenseLedgerAccountAction(sessionFromContext(context), data.role, data.accountId),
  );

export const saveExpenseApprovalRuleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      minAmount: z.number().nonnegative(),
      requiredRoleRank: z.union([z.literal(40), z.literal(50)]),
    }).parse,
  )
  .handler(async ({ data, context }) =>
    saveExpenseApprovalRuleAction(
      sessionFromContext(context),
      data.minAmount,
      data.requiredRoleRank,
    ),
  );

export const deleteExpenseApprovalRuleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ ruleId: z.string().uuid() }).parse)
  .handler(async ({ data, context }) =>
    deleteExpenseApprovalRuleAction(sessionFromContext(context), data.ruleId),
  );
