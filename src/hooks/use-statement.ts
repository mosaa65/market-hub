/**
 * useStatement — الجسر الوحيد بين الواجهة و Statement Engine
 *
 * كل شاشة كشوف تستخدم هذا الـ hook. لا تحسب أي شاشة رصيدًا بنفسها.
 *
 * الأداء (Phase 12 في الخطة):
 *   - React Query cache بمفتاح الكشف الكامل → لا إعادة جلب عند التنقل.
 *   - Engine نقي يُنفَّذ في useMemo لا في render مباشر.
 *   - الحركات تُجلَب مفلترة بمعرّف الجهة (لا جلب زائد).
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import { buildStatement } from "@/lib/statements/engine";
import { loadStatementSource } from "@/lib/statements/adapters";
import { isValidTreasuryEntityId } from "@/lib/statements/adapters/cash";
import { isWalkInCustomerId } from "@/lib/statements/adapters/customer";
import { isWalkInSupplierId } from "@/lib/statements/adapters/supplier";
import { loadStatementCompany, STATEMENT_COMPANY } from "@/lib/statements/company";
import { resolveStatementLayout, defaultTemplateFor } from "@/lib/statements/templates";
import { loadStatementRowDetails } from "@/lib/statements/details";
import { getStatementSettings, useStatementSettings } from "@/lib/statements/settings";
import type {
  StatementEntityType,
  StatementFieldKey,
  StatementLayout,
  StatementRequest,
  StatementResult,
  StatementTemplateId,
} from "@/lib/statements/types";
import type { StatementCompanyInfo } from "@/lib/statements/company";
import { useI18n } from "@/lib/i18n";

// ---------------------------------------------------------------------------
// Query keys — نقطة واحدة لإبطال الكاش
// ---------------------------------------------------------------------------

export const statementKeys = {
  all: ["statements"] as const,
  source: (entityType: StatementEntityType, entityId: string) =>
    [...statementKeys.all, "source", entityType, entityId] as const,
  company: () => [...statementKeys.all, "company"] as const,
  details: (entityType: StatementEntityType, entityId: string) =>
    [...statementKeys.all, "details", entityType, entityId] as const,
  debts: (entityType: StatementEntityType) => [...statementKeys.all, "debts", entityType] as const,
};

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface UseStatementOptions {
  entityType: StatementEntityType;
  entityId: string;
  from?: string | null;
  to?: string | null;
  includeZeroRows?: boolean;
  /** قالب صريح — وإلا يُستخدم الافتراضي من الإعدادات */
  templateId?: StatementTemplateId;
  /** تعطيل الجلب حتى يضغط المستخدم «إنشاء الكشف» */
  enabled?: boolean;
  /** اختيار «الأعمدة الظاهرة» على الشاشة — لتطابق الطباعة والتصدير ما يُعرض */
  columnVisibility?: Partial<Record<StatementFieldKey, boolean>>;
}

export interface UseStatementReturn {
  result: StatementResult | null;
  layout: StatementLayout | null;
  company: StatementCompanyInfo | null;
  hasSourceData: boolean;
  derived: boolean;
  partialData: boolean;
  warnings: string[];
  informationalCount: number;
  breakdown?: {
    collections: number;
    supplierPayments: number;
    expenses: number;
    salesRefunds?: number;
    purchaseRefunds?: number;
    transfersIn?: number;
    transfersOut?: number;
  };
  isLoading: boolean;
  /** إعادة جلب خلفية لا تفرّغ الجدول ولا تُعيد إظهار الهيكل */
  isFetching: boolean;
  /** جاري تحميل الأعمدة التفصيلية (لا يمنع عرض الكشف) */
  detailsLoading: boolean;
  isError: boolean;
  error: Error | null;
  refetch: () => void;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REALTIME_TABLES: Record<StatementEntityType, readonly string[]> = {
  customer: [
    "customer_ledger",
    "sales_invoices",
    "customer_payments",
    "sales_returns",
    "customers",
  ],
  supplier: [
    "supplier_ledger",
    "purchase_invoices",
    "supplier_payments",
    "supplier_refunds",
    "purchase_returns",
    "suppliers",
  ],
  cash: [
    "customer_payments",
    "customer_payment_splits",
    "sales_invoices",
    "purchase_invoices",
    "payment_splits",
    "expenses",
    "expense_payments",
    "supplier_payments",
    "supplier_refunds",
    "treasury_vouchers",
    "treasury_transfers",
    "sales_returns",
    "purchase_returns",
    "owner_drawings",
    "cashboxes",
    "company_bank_accounts",
  ],
};

function isEntityIdValid(entityType: StatementEntityType, entityId: string): boolean {
  if (!entityId) return false;
  if (entityType === "cash") return isValidTreasuryEntityId(entityId);
  if (entityType === "customer" && isWalkInCustomerId(entityId)) return true;
  if (entityType === "supplier" && isWalkInSupplierId(entityId)) return true;
  return UUID_PATTERN.test(entityId);
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useStatement(options: UseStatementOptions): UseStatementReturn {
  const { lang } = useI18n();
  const { settings } = useStatementSettings();

  const {
    entityType,
    entityId,
    from = null,
    to = null,
    includeZeroRows,
    templateId,
    enabled = true,
    columnVisibility,
  } = options;

  const effectiveIncludeZeroRows = includeZeroRows ?? settings.includeZeroRowsDefault;
  const isValidId = isEntityIdValid(entityType, entityId);

  const realtimeQueryKeys = useMemo<readonly (readonly unknown[])[]>(() => {
    const keys: (readonly unknown[])[] = [
      statementKeys.source(entityType, entityId),
      statementKeys.details(entityType, entityId),
    ];
    if (entityType === "customer" || entityType === "supplier") {
      return [
        ...keys,
        ["statements", "parties", entityType === "customer" ? "customers" : "suppliers"],
      ];
    }
    return keys;
  }, [entityType, entityId]);

  useRealtimeInvalidate(
    `statements:${entityType}`,
    REALTIME_TABLES[entityType],
    realtimeQueryKeys,
    { enabled: enabled && isValidId },
  );

  // 1) قراءة المصدر (adapters) — مخزّنة بمفتاح الجهة فقط ومقيّدة بصحة المعرّف
  const sourceQuery = useQuery({
    queryKey: statementKeys.source(entityType, entityId),
    queryFn: () => loadStatementSource(entityType, entityId, lang),
    enabled: enabled && isValidId,
    // نفس منطق شاشة المبيعات والفواتير: نُبقي البيانات حيّة عبر Realtime دون وميض
    // أو إعادة جلب قسرية مع كل تركيز نافذة.
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    placeholderData: undefined,
  });

  // 2) بيانات المنشأة للطباعة — مخزّنة بمفتاح عام
  const companyQuery = useQuery({
    queryKey: statementKeys.company(),
    queryFn: () => loadStatementCompany(),
    staleTime: 5 * 60_000,
  });

  // 3) الحساب — نقي ومحسوب محليًا في useMemo (لا رحلة شبكة)
  const request: StatementRequest = useMemo(
    () => ({
      entityType,
      entityId,
      from,
      to,
      includeZeroRows: effectiveIncludeZeroRows,
    }),
    [entityType, entityId, from, to, effectiveIncludeZeroRows],
  );

  // 2-ب) تفاصيل المستندات الأصلية لكل حركة — طلب منفصل لا يؤخر الكشف ولا يكسره
  const sourceEntries = sourceQuery.data?.entries;
  const detailsQuery = useQuery({
    queryKey: [...statementKeys.details(entityType, entityId), sourceEntries?.length ?? 0, lang],
    queryFn: () => loadStatementRowDetails(entityType, sourceEntries ?? [], lang),
    enabled: enabled && isValidId && Boolean(sourceEntries?.length),
    staleTime: 60_000,
    retry: 0,
  });

  const baseResult = useMemo<StatementResult | null>(() => {
    const source = sourceQuery.data;
    if (!source || !isValidId) return null;
    if (source.entity && source.entity.id !== entityId) return null;
    return buildStatement({
      request,
      entity: source.entity,
      entries: source.entries,
      cachedBalance: source.cachedBalance,
      lang,
      partialData: source.partialData ?? false,
      warnings: source.warnings ?? [],
    });
  }, [sourceQuery.data, isValidId, entityId, request, lang]);

  const details = detailsQuery.data;
  const result = useMemo<StatementResult | null>(() => {
    if (!baseResult || !details) return baseResult;
    const attach = (row: StatementResult["transactions"][number]) => {
      const d = details.byEntryId[row.id];
      return d ? { ...row, details: d } : row;
    };
    return {
      ...baseResult,
      transactions: baseResult.transactions.map(attach),
      informationalRows: baseResult.informationalRows?.map(attach),
    };
  }, [baseResult, details]);

  // 4) الوصف البصري (Layout) — يستهلك نتيجة الحساب + إعدادات المستخدم
  const resolvedTemplate = templateId ?? settings.defaultTemplate ?? defaultTemplateFor(entityType);

  const layout = useMemo<StatementLayout | null>(() => {
    if (!result) return null;
    return resolveStatementLayout({
      result,
      settings,
      templateId: resolvedTemplate,
      lang,
      columnVisibility,
    });
  }, [result, settings, resolvedTemplate, lang, columnVisibility]);

  const alignedSource =
    sourceQuery.data && isValidId && sourceQuery.data.entity?.id === entityId
      ? sourceQuery.data
      : null;

  return {
    result,
    layout,
    company: companyQuery.data ?? STATEMENT_COMPANY,
    hasSourceData: alignedSource?.hasSourceData ?? false,
    derived: alignedSource?.derived ?? false,
    partialData: result?.partialData ?? false,
    warnings: result?.warnings ?? [],
    informationalCount: result?.informationalCount ?? 0,
    breakdown: alignedSource?.breakdown,
    isLoading: isValidId && enabled ? sourceQuery.isLoading : false,
    isFetching: isValidId && enabled ? sourceQuery.isFetching : false,
    detailsLoading: isValidId && enabled ? detailsQuery.isFetching : false,
    isError: isValidId && enabled ? sourceQuery.isError : false,
    error: isValidId && enabled ? ((sourceQuery.error as Error | null) ?? null) : null,
    refetch: () => {
      if (isValidId && enabled) void sourceQuery.refetch();
    },
  };
}

/**
 * إعدادات الكشف الحالية بشكل متزامن (للاستخدام في المكوّنات التي لا تحتاج Hook).
 * مُغلَّف لتفادي استيراد قابل للخطأ في مسارات SSR.
 */
function currentStatementSettings() {
  return getStatementSettings();
}
