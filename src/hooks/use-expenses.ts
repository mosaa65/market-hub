/**
 * Expense module — data access hooks.
 *
 * Every read goes through a server-side function from
 * `..._expense_module_read_layer.sql`; nothing here ever selects a whole table.
 * Every write goes through a workflow RPC from `..._workflow_rpc.sql`; nothing
 * here attempts `insert()` or `update()` on a document table, because the
 * database does not grant that to `authenticated` and the status machine would
 * be bypassed if it did.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { executeCreateExpense } from "@/lib/api/expenses-bridge";
import { nestApi } from "@/lib/api/nest-client";
import {
  expenseDetailFn,
  expenseLookupsFn,
  expenseReportFn,
  expenseSummaryFn,
  listExpensesFn,
  millingServiceCostFn,
} from "@/functions/reports/expense-reads";
import {
  cancelExpenseFn,
  closeExpenseFn,
  decideExpenseFn,
  postExpenseFn,
  recordExpensePaymentFn,
  reverseExpenseFn,
  reverseExpensePaymentFn,
  submitExpenseFn,
  updateExpenseFn,
} from "@/functions/expenses/expense-transitions";
import {
  deleteExpenseCategoryFn,
  saveExpenseCategoryFn,
} from "@/functions/expenses/expense-settings";
import { useI18n } from "@/lib/i18n";
import { toLegacyPaymentValue } from "@/lib/payments/payment-methods";
import { toast } from "@/components/ui/sonner";
import {
  EMPTY_EXPENSE_FILTERS,
  expenseKeys,
  startOfMonth,
  today,
  type ExpenseListFilters,
} from "@/lib/expenses/query-keys";
import type {
  ExpenseDetail,
  ExpenseEntryType,
  ExpenseEntry,
  ExpenseLookups,
  ExpensePage,
  ExpensePaymentState,
  ExpensePayeeType,
  ExpenseReportGroupBy,
  ExpenseReportRow,
  ExpenseStatus,
  ExpenseSummary,
  ExpenseTaxMode,
  MillingServiceCostSummary,
} from "@/lib/expenses/types";

const PAGE_SIZE = 50;

/* ------------------------------------------------------------------ */
/*  Error normalisation                                                */
/* ------------------------------------------------------------------ */

/**
 * Turns whatever the RPC raised into something an operator can act on.
 *
 * A raw Postgres message is useless in a toast ("violates check constraint
 * expense_entries_paid_within_total"). The workflow functions already raise
 * human sentences, so those pass through untouched; anything that looks like a
 * database error is replaced with a calm generic message, and the real text is
 * logged so it still reaches the developer console.
 */
function describeExpenseError(error: unknown, lang: "ar" | "en"): string {
  /*
   * Supabase/PostgREST failures are plain objects (`{ message, details, code }`),
   * not Error instances. Reading `.message` explicitly — with a type guard,
   * because `message` may itself be undefined — is what stops a toast from
   * printing "[object Object]".
   */
  const rawString =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : ((error as { message?: unknown } | null)?.message ?? "");
  const raw = typeof rawString === "string" ? rawString : "";

  const looksInternal =
    /constraint|relation|column .* does not exist|permission denied|syntax error|violates|pg_|postgrest/i.test(
      raw,
    );

  if (raw && !looksInternal) {
    // Already a readable sentence from RAISE EXCEPTION. Still stripped of the
    // "ERROR:" prefix PostgREST sometimes prepends.
    return raw.replace(/^ERROR:\s*/i, "").trim();
  }

  if (raw) console.error("Expense operation failed", error);

  return lang === "ar"
    ? "تعذّر إتمام العملية. حاول مرة أخرى، وإن تكرر الخطأ راجع سجل الأخطاء."
    : "The operation could not be completed. Try again, and check the error log if it repeats.";
}

/* ------------------------------------------------------------------ */
/*  Reads                                                              */
/* ------------------------------------------------------------------ */

/** Reference data for the form and the filter sheet. Cached for 10 minutes. */
export function useExpenseLookups(enabled = true) {
  return useQuery({
    queryKey: expenseKeys.lookups(),
    queryFn: async (): Promise<ExpenseLookups> => {
      // مراجع النموذج عبر الباك اند (expense_lookups المنقولة — المرحلة 12).
      const res = await expenseLookupsFn();
      const data = (res ?? {}) as unknown as ExpenseLookups;
      return {
        categories: data.categories ?? [],
        warehouses: data.warehouses ?? [],
        cost_centers: data.cost_centers ?? [],
        projects: data.projects ?? [],
        suppliers: data.suppliers ?? [],
        employees: data.employees ?? [],
        // RPC يعيدها منذ الأساس؛ كانت تُهمل هنا فيفقد منتقي الدفع قائمة الحسابات.
        financial_accounts: data.financial_accounts ?? [],
      } as ExpenseLookups;
    },
    enabled,
    // Reference data changes rarely; refetching it on every drawer open would be
    // pure noise, so it is held far longer than the default.
    staleTime: 10 * 60 * 1000,
  });
}

/** The four summary cards. Computed in SQL over the filtered window. */
export function useExpenseSummary(
  dateFrom: string | null,
  dateTo: string | null,
  warehouseId: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: expenseKeys.summary(dateFrom, dateTo, warehouseId),
    queryFn: async (): Promise<ExpenseSummary> => {
      const res = await expenseSummaryFn({
        data: { dateFrom, dateTo, warehouseId },
      });
      return (res ?? {}) as unknown as ExpenseSummary;
    },
    enabled,
    staleTime: 30_000,
  });
}

/**
 * The register, one page at a time, keyset-paginated.
 *
 * `useInfiniteQuery` keeps every loaded page in cache and hands `getNextPageParam`
 * the last row of the previous page to build the cursor from — which is exactly
 * the contract `list_expenses` was written for.
 */
export function useExpenseList(filters: ExpenseListFilters, enabled = true) {
  const query = useInfiniteQuery({
    queryKey: expenseKeys.list(filters),
    initialPageParam: null as { date: string; id: string } | null,
    queryFn: async ({ pageParam }): Promise<ExpensePage> => {
      const res = await listExpensesFn({
        data: {
          search: filters.search.trim() || null,
          status: filters.status.length ? filters.status : null,
          categoryId: filters.categoryId,
          warehouseId: filters.warehouseId,
          costCenterId: filters.costCenterId,
          projectId: filters.projectId,
          supplierId: filters.supplierId,
          employeeId: filters.employeeId,
          paymentState: filters.paymentState,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
          amountMin: filters.amountMin,
          amountMax: filters.amountMax,
          limit: PAGE_SIZE,
          cursorDate: pageParam?.date ?? null,
          cursorId: pageParam?.id ?? null,
        },
      });

      const rows = (res ?? []) as any[];
      const last = rows[rows.length - 1];

      return {
        rows: rows as ExpensePage["rows"],
        nextCursor:
          rows.length === PAGE_SIZE && last
            ? { date: last.next_cursor_date, id: last.next_cursor_id }
            : null,
        totalCount: Number(rows[0]?.total_count ?? 0),
        isLastPage: rows.length < PAGE_SIZE,
      };
    },
    // Returning `null` is what tells TanStack there is nothing further; a falsy
    // value ends the sequence cleanly rather than firing a request with a null
    // cursor that would return page one again.
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? null,
    placeholderData: (previousData) => previousData,
    enabled,
    staleTime: 20_000,
  });

  const rows = useMemo(() => (query.data?.pages ?? []).flatMap((page) => page.rows), [query.data]);

  return {
    rows,
    totalCount: query.data?.pages?.[0]?.totalCount ?? 0,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    fetchNextPage: query.fetchNextPage,
    error: query.error as Error | null,
    refetch: query.refetch,
  };
}

/** One document with its lines, payments, approvals and attachments. */
export function useExpenseDetail(entryId: string | null) {
  return useQuery({
    queryKey: expenseKeys.detail(entryId ?? ""),
    queryFn: async (): Promise<ExpenseDetail | null> => {
      const res = await expenseDetailFn({ data: { entryId: entryId ?? "" } });
      return (res ?? null) as ExpenseDetail | null;
    },
    enabled: Boolean(entryId),
    staleTime: 15_000,
  });
}

/** A grouped report. The grouping column is validated server-side. */
function useExpenseReport(
  groupBy: ExpenseReportGroupBy,
  dateFrom: string | null,
  dateTo: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: [...expenseKeys.report(groupBy, dateFrom, dateTo), groupBy] as const,
    queryFn: async (): Promise<ExpenseReportRow[]> => {
      const res = await expenseReportFn({
        data: { groupBy, dateFrom, dateTo, limit: 200 },
      });
      return (res ?? []) as unknown as ExpenseReportRow[];
    },
    enabled,
    staleTime: 60_000,
  });
}

/** Actual milling-service costs allocated through the dedicated cost center. */
export function useMillingServiceCostReport(
  dateFrom: string | null,
  dateTo: string | null,
  costCenterId: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: ["expenses", "milling-service-cost", dateFrom, dateTo, costCenterId],
    queryFn: async (): Promise<MillingServiceCostSummary | null> => {
      const res = await millingServiceCostFn({
        data: { dateFrom, dateTo, costCenterId },
      });
      return (res ?? null) as unknown as MillingServiceCostSummary | null;
    },
    enabled,
    staleTime: 30_000,
  });
}

/* ------------------------------------------------------------------ */
/*  Cache invalidation                                                 */
/* ------------------------------------------------------------------ */

/**
 * Refreshes everything a document change can affect.
 *
 * The list, the detail and the summary are all invalidated together because a
 * single transition can change all three: posting moves a card total, paying
 * moves another, and both change the row the user is looking at. Invalidating
 * the whole `expenses` prefix is deliberate — the register is a few hundred
 * rows per page, so a refetch is cheap, and a missed invalidation is a wrong
 * number on screen, which is far more expensive.
 */
function invalidateExpenses(client: QueryClient, entryId?: string) {
  void client.invalidateQueries({ queryKey: expenseKeys.all });
  if (entryId) void client.invalidateQueries({ queryKey: expenseKeys.detail(entryId) });
}

/* ------------------------------------------------------------------ */
/*  Writes                                                             */
/* ------------------------------------------------------------------ */

export interface ExpenseLineInput {
  description?: string | null;
  category_id?: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  cost_center_id?: string | null;
  project_id?: string | null;
  note?: string | null;
}

export interface CreateExpenseInput {
  lines: ExpenseLineInput[];
  expense_date: string;
  due_date?: string | null;
  supplier_invoice_number?: string | null;
  entry_type?: ExpenseEntryType;
  payee_type?: ExpensePayeeType;
  payee_name?: string | null;
  supplier_id?: string | null;
  employee_id?: string | null;
  warehouse_id?: string | null;
  cost_center_id?: string | null;
  project_id?: string | null;
  description?: string | null;
  note?: string | null;
  tax_mode?: ExpenseTaxMode;
  tax_recoverable?: boolean;
  reference?: string | null;
  submit?: boolean;
  idempotency_key?: string;
  costing_scope?: "MANUFACTURING";
  /** عملة المستند (ISO 4217). الفارغ = العملة الأساسية؛ المبالغ بعملتها والخادم يحوّل. */
  currency_code?: string | null;
  /** سعر الصرف المجمّد: 1 من currency_code = exchange_rate من العملة الأساسية. */
  exchange_rate?: number | null;
}

/** Every write in the module, in one hook, sharing one invalidation policy. */
export function useExpenseMutations() {
  const client = useQueryClient();
  const { lang } = useI18n();
  const ar = lang === "ar";

  /** A stable per-attempt key so a retried payment cannot double-apply. */
  const makeIdempotencyKey = useCallback(
    (scope: string) =>
      `${scope}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`,
    [],
  );

  const create = useMutation({
    /* silent: متعدد الخطوات (حوار الإنتاج) يدير رسائله بنفسه — قاعدة الرسالة الواحدة. */
    mutationFn: async (input: CreateExpenseInput & { silent?: boolean }): Promise<ExpenseEntry> => {
      const res = await executeCreateExpense({
        lines: input.lines,
        expenseDate: input.expense_date,
        dueDate: input.due_date || null,
        entryType: input.entry_type ?? "DIRECT",
        payeeType: input.payee_type ?? "NONE",
        payeeName: input.payee_name || null,
        supplierId: input.supplier_id || null,
        employeeId: input.employee_id || null,
        warehouseId: input.warehouse_id || null,
        costCenterId: input.cost_center_id || null,
        projectId: input.project_id || null,
        description: input.description || null,
        note: input.note || null,
        submit: input.submit ?? false,
        // الإصلاح: المفتاح كان يُهمل في الجسر → تكرار النقر ينشئ مصروفين.
        idempotencyKey: input.idempotency_key ?? null,
        currencyCode: input.currency_code || null,
        exchangeRate: input.currency_code ? (input.exchange_rate ?? null) : null,
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry, variables) => {
      invalidateExpenses(client, entry?.id);
      if (variables.silent) return;
      toast.success(
        entry?.status === "SUBMITTED"
          ? ar
            ? `تم حفظ المصروف ${entry.reference} وإرساله للاعتماد`
            : `Expense ${entry.reference} saved and sent for approval`
          : ar
            ? `تم حفظ المسودة ${entry?.reference ?? ""}`
            : `Draft ${entry?.reference ?? ""} saved`,
      );
    },
    onError: (error, variables) => {
      if ((variables as { silent?: boolean } | undefined)?.silent) return;
      toast.error(describeExpenseError(error, lang));
    },
  });

  /**
   * الصرف المباشر في طلب واحد ذري: الخادم ينشئ المصروف ويعتمده ويرحّله
   * ويسدده معًا، فلا يبقى مصروف «معتمد» إذا فشل الترحيل.
   */
  const createDirect = useMutation({
    mutationFn: async (
      input: CreateExpenseInput & {
        silent?: boolean;
        approval_reason?: string | null;
        payment: {
          paymentMethod?: string;
          paymentMethodId?: string | null;
          cashboxId?: string | null;
          bankAccountId?: string | null;
          paymentDate?: string | null;
          referenceNo?: string | null;
          currencyCode?: string | null;
          exchangeRate?: number | null;
        };
      },
    ): Promise<ExpenseEntry> => {
      const res = await nestApi.expenses.createAndPostExpense({
        lines: input.lines,
        expenseDate: input.expense_date,
        dueDate: input.due_date || null,
        entryType: input.entry_type ?? "DIRECT",
        payeeType: input.payee_type ?? "NONE",
        payeeName: input.payee_name || null,
        supplierId: input.supplier_id || null,
        employeeId: input.employee_id || null,
        warehouseId: input.warehouse_id || null,
        costCenterId: input.cost_center_id || null,
        projectId: input.project_id || null,
        description: input.description || null,
        note: input.note || null,
        idempotencyKey: input.idempotency_key ?? null,
        approvalReason: input.approval_reason ?? null,
        currencyCode: input.currency_code || null,
        exchangeRate: input.currency_code ? (input.exchange_rate ?? null) : null,
        payment: {
          payNow: true,
          paymentMethod: toLegacyPaymentValue(input.payment.paymentMethod ?? "cash"),
          paymentMethodId: input.payment.paymentMethodId || null,
          cashboxId: input.payment.cashboxId || null,
          bankAccountId: input.payment.bankAccountId || null,
          paymentDate: input.payment.paymentDate || null,
          referenceNo: input.payment.referenceNo || null,
          currencyCode: input.payment.currencyCode || null,
          exchangeRate: input.payment.currencyCode ? (input.payment.exchangeRate ?? null) : null,
        },
      });
      return {
        id: res.entryId,
        reference: res.entryNumber,
        status: res.status,
        total_amount: res.totalAmount,
      } as unknown as ExpenseEntry;
    },
    onSuccess: (entry, variables) => {
      invalidateExpenses(client, entry?.id);
      if (variables.silent) return;
      toast.success(ar ? "تم صرف وسداد المصروف بنجاح" : "Expense disbursed and settled directly");
    },
    onError: (error, variables) => {
      if (variables.silent) return;
      toast.error(describeExpenseError(error, lang));
    },
  });

  const update = useMutation({
    mutationFn: async (input: {
      id: string;
      version: number;
      lines: ExpenseLineInput[];
      header: Partial<CreateExpenseInput>;
    }): Promise<ExpenseEntry> => {
      const h = input.header;
      const res = await updateExpenseFn({
        data: {
          entryId: input.id,
          expectedVersion: input.version,
          lines: input.lines,
          expenseDate: h.expense_date ?? null,
          dueDate: h.due_date || null,
          entryType: h.entry_type ?? null,
          payeeType: h.payee_type ?? null,
          payeeName: h.payee_name || null,
          supplierId: h.supplier_id || null,
          employeeId: h.employee_id || null,
          warehouseId: h.warehouse_id || null,
          costCenterId: h.cost_center_id || null,
          projectId: h.project_id || null,
          description: h.description || null,
          note: h.note || null,
          taxMode: h.tax_mode ?? null,
          taxRecoverable: h.tax_recoverable ?? false,
          supplierInvoiceNumber: h.supplier_invoice_number || null,
        },
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry) => {
      invalidateExpenses(client, entry?.id);
      toast.success(ar ? "تم تحديث المسودة" : "Draft updated");
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  const submit = useMutation({
    mutationFn: async (input: { id: string; version: number }): Promise<ExpenseEntry> => {
      const res = await submitExpenseFn({
        data: { entryId: input.id, expectedVersion: input.version },
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry) => {
      invalidateExpenses(client, entry?.id);
      toast.success(ar ? "تم إرسال المصروف للاعتماد" : "Expense sent for approval");
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  const decide = useMutation({
    mutationFn: async (input: {
      id: string;
      approve: boolean;
      reason?: string;
      version: number;
      silent?: boolean;
    }): Promise<ExpenseEntry> => {
      const res = await decideExpenseFn({
        data: {
          entryId: input.id,
          approve: input.approve,
          reason: input.reason || null,
          expectedVersion: input.version,
        },
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry, variables) => {
      invalidateExpenses(client, entry?.id);
      if (variables.silent) return;
      toast.success(
        variables.approve
          ? ar
            ? "تم اعتماد المصروف"
            : "Expense approved"
          : ar
            ? "تم إرجاع المصروف برفض مع السبب"
            : "Expense rejected with a reason",
      );
    },
    onError: (error, variables) => {
      if (variables.silent) return;
      toast.error(describeExpenseError(error, lang));
    },
  });

  const post = useMutation({
    /*
     * أدوات إعادة الطلب: Supabase لا يعيد المحاولة تلقائياً، لكن إعادة الإرسال
     * اليدوية (نقرة مزدوجة أو فشل شبكة بعد وصول الطلب) لا يجب أن تنشئ قيداً
     * ثانياً. المفتاح ثابت للمصروف نفسه، ورقم الإصدار يستخدم للتحقق التفاؤلي
     * وحده، فلا يغيّر هوية الطلب.
     */
    mutationKey: ["expenses", "post"],
    mutationFn: async (input: {
      id: string;
      version: number;
      payNow: boolean;
      paymentMethod?: string;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      accountId?: string | null;
      accountLabel?: string | null;
      paymentDate?: string | null;
      referenceNo?: string | null;
      silent?: boolean;
    }): Promise<ExpenseEntry> => {
      const res = await postExpenseFn({
        data: {
          entryId: input.id,
          expectedVersion: input.version,
          payNow: input.payNow,
          paymentMethod: toLegacyPaymentValue(input.paymentMethod ?? "cash"),
          accountLabel: input.accountLabel || null,
          paymentDate: input.paymentDate || null,
          idempotencyKey: input.payNow
            ? `post:${input.id}:${input.paymentMethodId ?? "cash"}`
            : null,
          accountId: input.accountId || null,
          cashboxId: input.cashboxId || null,
          bankAccountId: input.bankAccountId || null,
          paymentMethodId: input.paymentMethodId || null,
        },
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry, variables) => {
      invalidateExpenses(client, entry?.id);
      if (variables.silent) return;
      toast.success(
        variables.payNow
          ? ar
            ? "تم الترحيل والسداد معًا"
            : "Posted and settled in one step"
          : ar
            ? "تم ترحيل المصروف وتثبيت بياناته"
            : "Expense posted and recognized in register",
      );
    },
    onError: (error, variables) => {
      if (variables.silent) return;
      toast.error(describeExpenseError(error, lang));
    },
  });

  const pay = useMutation({
    mutationFn: async (input: {
      id: string;
      amount: number;
      paymentDate?: string;
      paymentMethod?: string;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      accountId?: string | null;
      accountLabel?: string | null;
      referenceNo?: string | null;
      note?: string | null;
      /**
       * مفتاح الطلب يأتي من النموذج ويبقى ثابتاً عبر إعادة المحاولة؛ مولّد
       * جديد في كل استدعاء كان يجعل إعادة الإرسال تعني دفعة جديدة.
       */
      idempotencyKey?: string;
    }): Promise<ExpenseEntry> => {
      const res = await recordExpensePaymentFn({
        data: {
          entryId: input.id,
          amount: input.amount,
          paymentDate: input.paymentDate || null,
          paymentMethod: toLegacyPaymentValue(input.paymentMethod ?? "cash"),
          accountLabel: input.accountLabel || null,
          referenceNo: input.referenceNo || null,
          note: input.note || null,
          idempotencyKey: input.idempotencyKey || makeIdempotencyKey(`pay:${input.id}`),
          accountId: input.accountId || null,
          cashboxId: input.cashboxId || null,
          bankAccountId: input.bankAccountId || null,
          paymentMethodId: input.paymentMethodId || null,
        },
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry) => {
      invalidateExpenses(client, entry?.id);
      toast.success(
        entry?.status === "PAID"
          ? ar
            ? "تم سداد المصروف بالكامل"
            : "Expense fully settled"
          : ar
            ? "تم تسجيل الدفعة الجزئية"
            : "Partial payment recorded",
      );
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  const cancel = useMutation({
    mutationFn: async (input: { id: string; reason: string; version: number }) => {
      const res = await cancelExpenseFn({
        data: { entryId: input.id, reason: input.reason, expectedVersion: input.version },
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry) => {
      invalidateExpenses(client, entry?.id);
      toast.success(ar ? "تم إلغاء المصروف" : "Expense cancelled");
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  const reverse = useMutation({
    mutationFn: async (input: { id: string; reason?: string }) => {
      const res = await reverseExpenseFn({
        data: { entryId: input.id, reason: input.reason || null },
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry) => {
      invalidateExpenses(client, entry?.id);
      toast.success(ar ? "تم إنشاء قيد عكسي للمصروف" : "A reversing entry was created");
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  const reversePayment = useMutation({
    mutationFn: async (input: { paymentId: string; entryId: string; reason?: string }) => {
      const res = await reverseExpensePaymentFn({
        data: { paymentId: input.paymentId, reason: input.reason || null },
      });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry) => {
      invalidateExpenses(client, entry?.id);
      toast.success(ar ? "تم عكس الدفعة" : "Payment reversed");
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  const close = useMutation({
    mutationFn: async (input: { id: string }) => {
      const res = await closeExpenseFn({ data: { entryId: input.id } });
      return (res as unknown as { entry: ExpenseEntry }).entry;
    },
    onSuccess: (entry) => {
      invalidateExpenses(client, entry?.id);
      toast.success(ar ? "تم إقفال المصروف" : "Expense closed");
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  const uploadAttachment = useMutation({
    mutationFn: async (input: { entryId: string; file: File }) => {
      if (input.file.size <= 0 || input.file.size > 10 * 1024 * 1024) {
        throw new Error(
          ar ? "حجم الملف يجب ألا يتجاوز 10 ميجابايت" : "File size must be 10 MB or less",
        );
      }
      const allowed = new Set([
        "application/pdf",
        "image/jpeg",
        "image/png",
        "image/webp",
        "text/plain",
      ]);
      if (!allowed.has(input.file.type))
        throw new Error(ar ? "نوع الملف غير مدعوم" : "Unsupported file type");
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) throw userError ?? new Error("Authentication required");
      const safeName =
        input.file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120) || "attachment";
      const path = `${userData.user.id}/${input.entryId}/${crypto.randomUUID()}-${safeName}`;
      const { error: uploadError } = await supabase.storage
        .from("expense-attachments")
        .upload(path, input.file, {
          contentType: input.file.type,
          upsert: false,
        });
      if (uploadError) throw uploadError;
      const { error: rowError } = await (supabase as any).from("expense_attachments").insert({
        entry_id: input.entryId,
        bucket_id: "expense-attachments",
        storage_path: path,
        file_name: input.file.name,
        mime_type: input.file.type,
        file_size: input.file.size,
        uploaded_by: userData.user.id,
      });
      if (rowError) {
        await supabase.storage.from("expense-attachments").remove([path]);
        throw rowError;
      }
    },
    onSuccess: (_value, input) => {
      invalidateExpenses(client, input.entryId);
      toast.success(ar ? "تم رفع المرفق" : "Attachment uploaded");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : describeExpenseError(error, lang)),
  });

  return {
    create,
    createDirect,
    /** نص خطأ مفهوم من استجابة الخادم (للشاشات التي تدير رسائلها بنفسها). */
    describeError: (error: unknown) => describeExpenseError(error, lang),
    update,
    submit,
    decide,
    post,
    pay,
    cancel,
    reverse,
    reversePayment,
    close,
    uploadAttachment,
    /** True while any write is in flight — used to lock the action bar. */
    isBusy:
      create.isPending ||
      createDirect.isPending ||
      update.isPending ||
      submit.isPending ||
      decide.isPending ||
      post.isPending ||
      pay.isPending ||
      cancel.isPending ||
      reverse.isPending ||
      reversePayment.isPending ||
      close.isPending ||
      uploadAttachment.isPending,
  };
}

/* ------------------------------------------------------------------ */
/*  Category management                                                */
/* ------------------------------------------------------------------ */

function useExpenseCategoryMutations() {
  const client = useQueryClient();
  const { lang } = useI18n();
  const ar = lang === "ar";

  const save = useMutation({
    mutationFn: async (input: {
      id?: string | null;
      name?: string;
      name_ar?: string | null;
      sort_order?: number;
      notes?: string | null;
      is_active?: boolean;
    }) => {
      return saveExpenseCategoryFn({
        data: {
          id: input.id ?? null,
          name: input.name ?? null,
          nameAr: input.name_ar ?? null,
          sortOrder: input.sort_order ?? null,
          notes: input.notes ?? null,
          isActive: input.is_active ?? null,
        },
      });
    },
    onSuccess: (_data, variables) => {
      void client.invalidateQueries({ queryKey: expenseKeys.lookups() });
      void client.invalidateQueries({ queryKey: expenseKeys.all });
      toast.success(
        variables.id
          ? ar
            ? "تم تحديث التصنيف"
            : "Category updated"
          : ar
            ? "تم إنشاء التصنيف"
            : "Category created",
      );
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      return deleteExpenseCategoryFn({ data: { id } });
    },
    onSuccess: (row: any) => {
      void client.invalidateQueries({ queryKey: expenseKeys.lookups() });
      // The server archives instead of deleting when the category is in use;
      // saying so is the difference between "why is it still there?" and a
      // message that explains the rule.
      toast.success(
        row?.is_active === false
          ? ar
            ? "التصنيف مستخدم في مصروفات، فتمت أرشفته بدل حذفه"
            : "The category is used by expenses, so it was archived instead of deleted"
          : ar
            ? "تم حذف التصنيف"
            : "Category deleted",
      );
    },
    onError: (error) => toast.error(describeExpenseError(error, lang)),
  });

  return { save, remove, isBusy: save.isPending || remove.isPending };
}
/* ------------------------------------------------------------------ */
/*  Realtime                                                           */
/* ------------------------------------------------------------------ */

/**
 * Live updates for the expense register.
 *
 * Deliberately narrow, for three reasons the plan calls out (§19):
 *
 *  1. `postgres_changes` on `expense_entries` sends the whole row. A document
 *     row is a few hundred bytes, so a busy register would waste bandwidth, and
 *     Postgres Realtime has no way to send a filtered projection. The listener
 *     therefore does NOT merge the payload into the list.
 *
 *  2. The list rows carry joined display names (`supplier_name`,
 *     `primary_category`) that the realtime payload does not contain. Merging a
 *     bare row into a page would blank those columns until the next refetch —
 *     the classic "the row went grey after someone else edited it" bug.
 *
 *  3. Instead, an event invalidates the list and the summary and lets TanStack
 *     refetch the affected keys. That costs one request per burst of changes
 *     and is always correct.
 *
 * The invalidations are coalesced over a short window: approving twelve
 * documents in a row should produce one refetch, not twelve.
 */
import { useExpenseRealtime } from "@/domains/expenses/realtime/expenses-realtime";
export { useExpenseRealtime };

/* ------------------------------------------------------------------ */
/*  Defaults                                                           */
/* ------------------------------------------------------------------ */

/** The default window for the register: the current month, which is the period
 *  an operator almost always wants, and which keeps the first load cheap. */
function useDefaultExpenseWindow() {
  return useMemo(() => ({ from: startOfMonth(), to: today() }), []);
}

export type { ExpenseListFilters };
export type {
  ExpenseDetail,
  ExpenseEntry,
  ExpenseLookups,
  ExpensePaymentState,
  ExpenseReportGroupBy,
  ExpenseReportRow,
  ExpenseStatus,
  ExpenseSummary,
};
