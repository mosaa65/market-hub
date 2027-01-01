/**
 * خط بيانات مركز الإشعارات.
 *
 * بدل استعلام واحد ضخم ينتظر عشرة طلبات معًا، كل مصدر له استعلام مستقل:
 *  - يظهر كل قسم فور وصول بياناته (لا ينتظر أبطأ مصدر).
 *  - فشل مصدر لا يُسقط بقية الإشعارات.
 *  - الأقسام المعطّلة في تفضيلات المستخدم/الدور لا تُجلب أصلًا.
 *  - البيانات الخام مستقلة عن اللغة؛ النصوص تُبنى في الذاكرة فلا يعيد
 *    تبديل اللغة الجلب من الخادم.
 *  - المخزون يُحسب في قاعدة البيانات (get_notification_stock_signals) فلا
 *    يُنقل جدول المخزون كاملًا إلى المتصفح.
 */

import { useCallback, useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";
import { chartOfAccountsFn } from "@/functions/reports/accounting-reads";
import { money, num } from "@/lib/format";
import { dateKey } from "@/components/dashboard/dashboard-period";
import { normalizeAlertDay } from "./alert-filters";
import type { AlertPreferences } from "./alert-preferences";
import type { AlertItem } from "./notification-model";
import {
  buildBatchExpiryAlerts,
  buildCashAlerts,
  buildSensitiveInvoiceAuditAlerts,
  buildStagnantProductAlerts,
} from "./smart-alerts";
import {
  type StockSignalCounts,
  type StockSignalRow,
  buildStagnantSignalAlerts,
  buildStockSignalAlerts,
  classifyStockRows,
  parseStockSignalsPayload,
} from "./stock-signals";

export const NOTIFICATION_FEED_KEY = ["notification-center"] as const;

/** أقصى عدد أصناف يُعرض لكل نوع من إشارات المخزون. */
export const STOCK_SIGNAL_LIMIT = 150;
const PARTY_LIMIT = 60;

const STALE_MS = 60_000;
const REFRESH_MS = 120_000;

const db = supabase as any;

const toDay = (value: string | null | undefined) => normalizeAlertDay(value, dateKey);

/* ------------------------------------------------------------------------ */
/*                                 Fetchers                                 */
/* ------------------------------------------------------------------------ */

interface StockRaw {
  source: "rpc" | "fallback";
  counts: StockSignalCounts;
  items: StockSignalRow[];
  stagnant: StockSignalRow[];
  /** في المسار الاحتياطي يُحسب الركود على المتصفح. */
  fallbackStagnant?: {
    products: Array<{
      id: string;
      name: string;
      name_ar?: string | null;
      updated_at?: string | null;
      created_at?: string | null;
    }>;
    stock: Map<string, number>;
    lastActivity: Map<string, string>;
  };
}

async function fetchStockSignals(stagnantDays: number): Promise<StockRaw> {
  const { data, error } = await db.rpc("get_notification_stock_signals", {
    p_limit: STOCK_SIGNAL_LIMIT,
    p_stagnant_days: stagnantDays,
  });
  const parsed = !error ? parseStockSignalsPayload(data) : null;
  if (parsed) {
    return {
      source: "rpc",
      counts: parsed.counts,
      items: parsed.items,
      stagnant: parsed.stagnant,
    };
  }
  return fetchStockSignalsFallback();
}

/** مسار احتياطي إلى أن تُرحَّل دالة الخادم: أصناف متتبَّعة وأرصدة الشركة فقط. */
async function fetchStockSignalsFallback(): Promise<StockRaw> {
  const [prodsRes, invRes, movesRes] = await Promise.all([
    db
      .from("products")
      .select("id,name,name_ar,sku,min_stock,updated_at,created_at")
      .eq("is_active", true)
      .eq("is_service", false)
      .eq("inventory_policy", "TRACKED")
      .limit(5000),
    db
      .from("inventory")
      .select("product_id,quantity,updated_at")
      .eq("owner_type", "COMPANY")
      .limit(20000),
    db
      .from("stock_movements")
      .select("product_id,created_at")
      .order("created_at", { ascending: false })
      .limit(1000),
  ]);
  if (prodsRes.error) throw prodsRes.error;

  const stock = new Map<string, { qty: number; updatedAt?: string }>();
  for (const i of (invRes.data ?? []) as Array<{
    product_id: string;
    quantity: number;
    updated_at?: string;
  }>) {
    const prev = stock.get(i.product_id);
    const updatedAt =
      prev?.updatedAt && i.updated_at && prev.updatedAt > i.updated_at
        ? prev.updatedAt
        : (i.updated_at ?? prev?.updatedAt);
    stock.set(i.product_id, { qty: (prev?.qty ?? 0) + Number(i.quantity || 0), updatedAt });
  }
  const products = (prodsRes.data ?? []) as Array<{
    id: string;
    name: string;
    name_ar?: string | null;
    sku?: string | null;
    min_stock?: number;
    updated_at?: string | null;
    created_at?: string | null;
  }>;
  const { rows, counts } = classifyStockRows(products, stock, STOCK_SIGNAL_LIMIT);

  const lastActivity = new Map<string, string>();
  for (const m of (movesRes.data ?? []) as Array<{ product_id: string; created_at: string }>) {
    if (!m.product_id || !m.created_at) continue;
    const prev = lastActivity.get(m.product_id);
    if (!prev || m.created_at > prev) lastActivity.set(m.product_id, m.created_at);
  }
  for (const [pid, s] of stock) {
    if (!s.updatedAt) continue;
    const prev = lastActivity.get(pid);
    if (!prev || s.updatedAt > prev) lastActivity.set(pid, s.updatedAt);
  }
  return {
    source: "fallback",
    counts: { ...counts, stagnant: 0 },
    items: rows,
    stagnant: [],
    fallbackStagnant: {
      products: products.map((p) => ({ ...p, name: p.name ?? p.name_ar ?? "" })),
      stock: new Map(Array.from(stock, ([k, v]) => [k, v.qty])),
      lastActivity,
    },
  };
}

interface PartiesRaw {
  customers: Array<{
    id: string;
    name: string;
    phone?: string | null;
    balance: number;
    credit_limit?: number | null;
    updated_at?: string | null;
    created_at?: string | null;
  }>;
  suppliers: Array<{
    id: string;
    name: string;
    balance: number;
    updated_at?: string | null;
    created_at?: string | null;
  }>;
  customersTotal: number;
  suppliersTotal: number;
}

async function fetchPartySignals(): Promise<PartiesRaw> {
  const [custs, supps] = await Promise.all([
    db
      .from("customers")
      .select("id,name,phone,balance,credit_limit,updated_at,created_at", { count: "exact" })
      .gt("balance", 0)
      .order("balance", { ascending: false })
      .limit(PARTY_LIMIT),
    db
      .from("suppliers")
      .select("id,name,balance,updated_at,created_at", { count: "exact" })
      .gt("balance", 0)
      .order("balance", { ascending: false })
      .limit(PARTY_LIMIT),
  ]);
  if (custs.error && supps.error) throw custs.error;
  return {
    customers: custs.data ?? [],
    suppliers: supps.data ?? [],
    customersTotal: custs.count ?? (custs.data ?? []).length,
    suppliersTotal: supps.count ?? (supps.data ?? []).length,
  };
}

interface BatchesRaw {
  batches: Array<{
    id: string;
    product_id: string;
    batch_number: string;
    expiry_date: string | null;
    quantity: number;
    updated_at?: string | null;
    product?: { id: string; name: string; name_ar?: string | null } | null;
  }>;
}

async function fetchBatchSignals(warningDays: number): Promise<BatchesRaw> {
  const horizon = new Date();
  horizon.setDate(horizon.getDate() + Math.max(1, warningDays));
  const { data, error } = await db
    .from("product_batches")
    .select(
      "id,product_id,batch_number,expiry_date,quantity,updated_at,product:products(id,name,name_ar)",
    )
    .gt("quantity", 0)
    .not("expiry_date", "is", null)
    .lte("expiry_date", dateKey(horizon))
    .order("expiry_date", { ascending: true })
    .limit(200);
  if (error) throw error;
  return { batches: data ?? [] };
}

interface CashRaw {
  sessions: any[];

  cashboxes: any[];
  balances: Array<[string, number]>;
}

async function fetchCashSignals(): Promise<CashRaw> {
  const [sessionsRes, cashboxes] = await Promise.all([
    db
      .from("cashier_sessions")
      .select(
        "id,session_number,opened_at,closed_at,cashbox:cashboxes(id,name_ar,code),variances:cashier_session_variances(currency_code,expected,counted,variance)",
      )
      .order("opened_at", { ascending: false })
      .limit(30),
    nestApi.treasuryVessels
      .listCashboxes({ includeInactive: false })

      .then((r) => (r.cashboxes ?? []) as any[])
      .catch(() => []),
  ]);
  // دليل الحسابات يُجلب فقط عند وجود صناديق مرتبطة بحسابات.
  const needsBalances = cashboxes.some((c) => c && c.account_id && c.is_active !== false);
  const accounts = needsBalances ? await chartOfAccountsFn().catch(() => []) : [];
  const balances: Array<[string, number]> = [];
  for (const raw of accounts as Array<Record<string, unknown>>) {
    if (raw && raw.id) balances.push([String(raw.id), Number(raw.current_balance) || 0]);
  }
  return {
    sessions: !sessionsRes.error && sessionsRes.data ? sessionsRes.data : [],
    cashboxes,
    balances,
  };
}

interface AuditRaw {
  logs: any[];
}

async function fetchAuditSignals(): Promise<AuditRaw> {
  const since = new Date();
  since.setDate(since.getDate() - 60);
  // الفلترة على الخادم: سجلات الفواتير والمرتجعات فقط، لا آخر 120 سجلًا من كل شيء.
  const { data, error } = await db
    .from("audit_logs")
    .select("id,action,entity_type,entity_id,created_at,payload")
    .or("entity_type.ilike.%invoice%,entity_type.ilike.%return%")
    .gte("created_at", since.toISOString())
    .order("created_at", { ascending: false })
    .limit(150);
  if (error) throw error;
  return { logs: data ?? [] };
}

/* ------------------------------------------------------------------------ */
/*                                   Hook                                   */
/* ------------------------------------------------------------------------ */

export type FeedSourceKey = "stock" | "parties" | "batches" | "cash" | "audit";
export type FeedSourceStatus = "off" | "loading" | "ready" | "error";

export interface FeedSourceState {
  key: FeedSourceKey;
  status: FeedSourceStatus;
  isFetching: boolean;
  updatedAt: number;
  error: unknown;
}

export interface NotificationFeed {
  alerts: AlertItem[];
  sources: Record<FeedSourceKey, FeedSourceState>;
  stockCounts: StockSignalCounts | null;
  stockSource: "rpc" | "fallback" | null;
  partyTotals: { customers: number; suppliers: number } | null;
  /** لا توجد أي بيانات بعد (أول تحميل). */
  isInitialLoading: boolean;
  isFetching: boolean;
  updatedAt: number;
  refetch: () => Promise<void>;
}

export function useNotificationFeed(prefs: AlertPreferences, isAr: boolean): NotificationFeed {
  const cats = prefs.enabledCategories;
  const stockEnabled = cats.stock || cats.stagnant;
  const common = {
    staleTime: STALE_MS,
    gcTime: 10 * 60_000,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
    retry: 1,
  } as const;

  const results = useQueries({
    queries: [
      {
        ...common,
        queryKey: [...NOTIFICATION_FEED_KEY, "stock", prefs.stagnantDays],
        queryFn: () => fetchStockSignals(prefs.stagnantDays),
        enabled: stockEnabled,
      },
      {
        ...common,
        queryKey: [...NOTIFICATION_FEED_KEY, "parties"],
        queryFn: fetchPartySignals,
        enabled: cats.debts,
      },
      {
        ...common,
        queryKey: [...NOTIFICATION_FEED_KEY, "batches", prefs.batchWarningDays],
        queryFn: () => fetchBatchSignals(prefs.batchWarningDays),
        enabled: cats.expiry,
      },
      {
        ...common,
        queryKey: [...NOTIFICATION_FEED_KEY, "cash"],
        queryFn: fetchCashSignals,
        enabled: cats.cash,
      },
      {
        ...common,
        queryKey: [...NOTIFICATION_FEED_KEY, "audit"],
        queryFn: fetchAuditSignals,
        enabled: cats.audit,
      },
    ],
  });

  const [stockQ, partiesQ, batchesQ, cashQ, auditQ] = results;
  const stockData = stockQ.data as StockRaw | undefined;
  const partiesData = partiesQ.data as PartiesRaw | undefined;
  const batchesData = batchesQ.data as BatchesRaw | undefined;
  const cashData = cashQ.data as CashRaw | undefined;
  const auditData = auditQ.data as AuditRaw | undefined;
  const cashLowThreshold = prefs.cashLowThreshold;
  const batchWarningDays = prefs.batchWarningDays;
  const stagnantDays = prefs.stagnantDays;

  const stockAlerts = useMemo(() => {
    if (!stockData) return [];
    const opts = { isAr, formatNum: num, toDay };
    const list = buildStockSignalAlerts(stockData.items, opts);
    if (stockData.source === "rpc") {
      list.push(...buildStagnantSignalAlerts(stockData.stagnant, opts));
    } else if (stockData.fallbackStagnant) {
      const f = stockData.fallbackStagnant;
      list.push(
        ...(buildStagnantProductAlerts(f.products, f.stock, f.lastActivity, {
          today: dateKey(new Date()),
          stagnantDays,
          isAr,
          formatNum: num,
        }) as AlertItem[]),
      );
    }
    return list;
  }, [stockData, isAr, stagnantDays]);

  const partyAlerts = useMemo<AlertItem[]>(() => {
    if (!partiesData) return [];
    const out: AlertItem[] = [];
    for (const c of partiesData.customers) {
      const balance = Number(c.balance);
      const limit = Number(c.credit_limit ?? 0);
      const over = limit > 0 && balance > limit;
      out.push({
        id: `cust-${c.id}`,
        date: toDay(c.updated_at ?? c.created_at),
        overLimit: over,
        customerPhone: c.phone ?? null,
        balanceAmount: balance,
        creditLimitAmount: limit,
        numericValue: balance,
        kind: "debt_c",
        title: c.name,
        sub: over
          ? isAr
            ? `تجاوز الحد الائتماني المسموح (${money(limit)})`
            : `Exceeded credit limit (${money(limit)})`
          : isAr
            ? "مستحقات ذمم مدينة غير مسددة"
            : "Outstanding customer debt",
        meta: money(balance),
        severity: over ? "danger" : "info",
        actionUrl: "/debts",
        actionLabel: isAr ? "تحصيل الآن" : "Collect",
      });
    }
    for (const s of partiesData.suppliers) {
      const balance = Number(s.balance);
      out.push({
        id: `supp-${s.id}`,
        date: toDay(s.updated_at ?? s.created_at),
        balanceAmount: balance,
        numericValue: balance,
        kind: "debt_s",
        title: s.name,
        sub: isAr ? "مستحقات للمورد واجبة السداد" : "Payable balance due to supplier",
        meta: money(balance),
        severity: "warn",
        actionUrl: "/settlements",
        actionLabel: isAr ? "سداد المورد" : "Settle",
      });
    }
    return out;
  }, [partiesData, isAr]);

  const batchAlerts = useMemo<AlertItem[]>(() => {
    if (!batchesData) return [];
    const productsById = new Map(
      batchesData.batches
        .filter((b) => b.product)
        .map((b) => [String(b.product_id), { ...b.product!, id: String(b.product_id) }]),
    );
    return buildBatchExpiryAlerts(batchesData.batches, productsById, {
      today: dateKey(new Date()),
      warningDays: batchWarningDays,
      isAr,
      formatNum: num,
    }) as AlertItem[];
  }, [batchesData, batchWarningDays, isAr]);

  const cashAlerts = useMemo<AlertItem[]>(() => {
    if (!cashData) return [];
    return buildCashAlerts(cashData.sessions, cashData.cashboxes, new Map(cashData.balances), {
      lowBalanceThreshold: cashLowThreshold,
      isAr,
      formatMoney: money,
      today: dateKey(new Date()),
      toLocalDay: dateKey,
    }) as AlertItem[];
  }, [cashData, cashLowThreshold, isAr]);

  const auditAlerts = useMemo<AlertItem[]>(() => {
    if (!auditData) return [];
    return buildSensitiveInvoiceAuditAlerts(auditData.logs, {
      isAr,
      toLocalDay: dateKey,
    }) as AlertItem[];
  }, [auditData, isAr]);

  const alerts = useMemo(
    () => [...stockAlerts, ...partyAlerts, ...batchAlerts, ...cashAlerts, ...auditAlerts],
    [stockAlerts, partyAlerts, batchAlerts, cashAlerts, auditAlerts],
  );

  const enabledFlags: Record<FeedSourceKey, boolean> = {
    stock: stockEnabled,
    parties: cats.debts,
    batches: cats.expiry,
    cash: cats.cash,
    audit: cats.audit,
  };
  const keys: FeedSourceKey[] = ["stock", "parties", "batches", "cash", "audit"];
  const sources = {} as Record<FeedSourceKey, FeedSourceState>;
  keys.forEach((key, i) => {
    const q = results[i];
    sources[key] = {
      key,
      status: !enabledFlags[key]
        ? "off"
        : q.isError && !q.data
          ? "error"
          : q.data
            ? "ready"
            : "loading",
      isFetching: q.isFetching,
      updatedAt: q.dataUpdatedAt,
      error: q.error,
    };
  });

  const active = keys.filter((k) => enabledFlags[k]);
  const isInitialLoading =
    active.length > 0 && active.every((k) => sources[k].status === "loading");
  const isFetching = active.some((k) => sources[k].isFetching);
  const updatedAt = Math.max(0, ...active.map((k) => sources[k].updatedAt || 0));

  const refetchers = results.map((r) => r.refetch);
  const refetch = useCallback(async () => {
    await Promise.all(active.map((k) => refetchers[keys.indexOf(k)]()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active.join(","), ...refetchers]);

  return {
    alerts,
    sources,
    stockCounts: stockData?.counts ?? null,
    stockSource: stockData?.source ?? null,
    partyTotals: partiesData
      ? { customers: partiesData.customersTotal, suppliers: partiesData.suppliersTotal }
      : null,
    isInitialLoading,
    isFetching,
    updatedAt,
    refetch,
  };
}
