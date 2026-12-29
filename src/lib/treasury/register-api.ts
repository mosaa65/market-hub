/**
 * سجل الخزينة من دفتر الأستاذ (migration 20270101000007).
 *
 * - `fetchTreasuryRegisterPage` — صفحة من 50 سطراً مرتبة على الخادم.
 * - `fetchTreasuryRegisterSummary` — إجماليات كامل السطور المطابقة للتصفية
 *   (لا تُحسب أبداً من الصفحات المحمّلة في المتصفح).
 *
 * المصدر هو قيود الأستاذ المرحّلة على حسابات الأوعية، فيشمل الرواتب
 * والمسحوبات والأرصدة الافتتاحية والقيود اليدوية — مثل الرصيد الرسمي (Y11).
 */
import { supabase } from "@/integrations/supabase/client";

export const TREASURY_REGISTER_PAGE_SIZE = 50;
export const TREASURY_REGISTER_KEY = "treasury-register-ledger";

export type TreasuryVesselType = "cashbox" | "bank" | "wallet";
export type TreasuryDirection = "all" | "in" | "out";
export type TreasurySourceGroup =
  | "opening"
  | "transfer"
  | "customer"
  | "supplier"
  | "sales"
  | "purchases"
  | "expense"
  | "payroll"
  | "drawing"
  | "milling"
  | "production"
  | "fx"
  | "other";
export type TreasurySort = "date_desc" | "date_asc" | "amount_desc" | "amount_asc";

export const TREASURY_SOURCE_GROUPS: readonly TreasurySourceGroup[] = [
  "customer",
  "supplier",
  "sales",
  "purchases",
  "expense",
  "transfer",
  "payroll",
  "drawing",
  "milling",
  "production",
  "opening",
  "fx",
  "other",
];

export interface TreasuryRegisterParams {
  /** معرّفات الأوعية الخام (UUID) لا صيغة `treasury:cashbox:…`. */
  vesselIds?: readonly string[];
  vesselTypes?: readonly TreasuryVesselType[];
  currencyCodes?: readonly string[];
  direction?: TreasuryDirection;
  sourceGroups?: readonly TreasurySourceGroup[];
  from?: string | null;
  to?: string | null;
  branchId?: string | null;
  search?: string | null;
}

export interface TreasuryRegisterRow {
  line_id: string;
  entry_id: string;
  entry_number: string | null;
  entry_date: string;
  created_at: string;
  entry_status: string;
  source_type: string | null;
  source_group: TreasurySourceGroup;
  source_id: string | null;
  memo: string | null;
  line_memo: string | null;
  account_id: string;
  account_code: string | null;
  vessel_id: string;
  vessel_type: TreasuryVesselType;
  vessel_kind: string;
  vessel_name: string;
  shared_account: boolean;
  currency_code: string;
  exchange_rate: number;
  original_debit: number;
  original_credit: number;
  debit: number;
  credit: number;
  ord: number;
  party_name: string | null;
  party_type: string | null;
  counter_vessel_name: string | null;
  counter_vessel_type: TreasuryVesselType | null;
}

export interface TreasuryRegisterPage {
  rows: TreasuryRegisterRow[];
  hasMore: boolean;
}

export interface TreasuryCurrencyFlow {
  currency_code: string;
  count: number;
  inflow: number;
  outflow: number;
  inflow_base: number;
  outflow_base: number;
}

export interface TreasuryGroupFlow {
  group: TreasurySourceGroup;
  count: number;
  inflow_base: number;
  outflow_base: number;
}

export interface TreasuryVesselFlow {
  vessel_id: string;
  vessel_type: TreasuryVesselType;
  count: number;
  inflow_base: number;
  outflow_base: number;
  last_at: string | null;
}

export interface TreasuryRegisterSummary {
  count: number;
  inflow_count: number;
  outflow_count: number;
  inflow_base: number;
  outflow_base: number;
  first_date: string | null;
  last_date: string | null;
  last_at: string | null;
  by_currency: TreasuryCurrencyFlow[];
  by_group: TreasuryGroupFlow[];
  by_vessel: TreasuryVesselFlow[];
}

const num = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const list = <T>(v: readonly T[] | undefined | null): T[] | null =>
  v && v.length > 0 ? [...v] : null;

/** معاملات RPC الموحدة: المصفوفة الفارغة تعني «بلا تصفية» (null). */
export function toRegisterRpcArgs(params: TreasuryRegisterParams) {
  const search = params.search?.trim() ?? "";
  return {
    p_vessel_ids: list(params.vesselIds),
    p_vessel_types: list(params.vesselTypes),
    p_currency_codes: list(params.currencyCodes?.map((c) => c.trim().toUpperCase())),
    p_direction: params.direction && params.direction !== "all" ? params.direction : null,
    p_source_groups: list(params.sourceGroups),
    p_from: params.from || null,
    p_to: params.to || null,
    p_branch_id: params.branchId && params.branchId !== "all" ? params.branchId : null,
    p_search: search || null,
  };
}

export function normalizeRegisterRow(raw: Record<string, unknown>): TreasuryRegisterRow {
  return {
    ...(raw as unknown as TreasuryRegisterRow),
    currency_code: String(raw.currency_code ?? "").toUpperCase(),
    exchange_rate: num(raw.exchange_rate) || 1,
    original_debit: num(raw.original_debit),
    original_credit: num(raw.original_credit),
    debit: num(raw.debit),
    credit: num(raw.credit),
    ord: num(raw.ord),
    shared_account: Boolean(raw.shared_account),
  };
}

export function normalizeRegisterSummary(raw: unknown): TreasuryRegisterSummary {
  const r = (raw ?? {}) as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  return {
    count: num(r.count),
    inflow_count: num(r.inflow_count),
    outflow_count: num(r.outflow_count),
    inflow_base: num(r.inflow_base),
    outflow_base: num(r.outflow_base),
    first_date: (r.first_date as string) ?? null,
    last_date: (r.last_date as string) ?? null,
    last_at: (r.last_at as string) ?? null,
    by_currency: arr(r.by_currency).map((c) => ({
      currency_code: String(c.currency_code ?? "").toUpperCase(),
      count: num(c.count),
      inflow: num(c.inflow),
      outflow: num(c.outflow),
      inflow_base: num(c.inflow_base),
      outflow_base: num(c.outflow_base),
    })),
    by_group: arr(r.by_group).map((g) => ({
      group: (g.group as TreasurySourceGroup) ?? "other",
      count: num(g.count),
      inflow_base: num(g.inflow_base),
      outflow_base: num(g.outflow_base),
    })),
    by_vessel: arr(r.by_vessel).map((v) => ({
      vessel_id: String(v.vessel_id),
      vessel_type: v.vessel_type as TreasuryVesselType,
      count: num(v.count),
      inflow_base: num(v.inflow_base),
      outflow_base: num(v.outflow_base),
      last_at: (v.last_at as string) ?? null,
    })),
  };
}

export async function fetchTreasuryRegisterPage(
  params: TreasuryRegisterParams,
  sort: TreasurySort,
  pageIndex: number,
  pageSize = TREASURY_REGISTER_PAGE_SIZE,
): Promise<TreasuryRegisterPage> {
  const { data, error } = await (supabase as any).rpc("fn_treasury_register_page", {
    ...toRegisterRpcArgs(params),
    p_sort: sort,
    p_limit: pageSize,
    p_offset: pageIndex * pageSize,
  });
  if (error) throw error;
  const payload = (data ?? {}) as { rows?: Record<string, unknown>[]; has_more?: boolean };
  return {
    rows: (payload.rows ?? []).map(normalizeRegisterRow),
    hasMore: Boolean(payload.has_more),
  };
}

export async function fetchTreasuryRegisterSummary(
  params: TreasuryRegisterParams,
): Promise<TreasuryRegisterSummary> {
  const { data, error } = await (supabase as any).rpc(
    "fn_treasury_register_summary",
    toRegisterRpcArgs(params),
  );
  if (error) throw error;
  return normalizeRegisterSummary(data);
}

/** تسميات مجموعات المصدر وألوانها وأيقوناتها (تُستخدم في الفلاتر والصفوف). */
export const SOURCE_GROUP_LABELS: Record<TreasurySourceGroup, readonly [string, string]> = {
  customer: ["سندات العملاء", "Customer vouchers"],
  supplier: ["سندات الموردين", "Supplier vouchers"],
  sales: ["مبيعات نقدية", "Cash sales"],
  purchases: ["مشتريات نقدية", "Cash purchases"],
  expense: ["مصروفات", "Expenses"],
  transfer: ["تحويلات بين الأوعية", "Transfers"],
  payroll: ["رواتب وأجور", "Payroll"],
  drawing: ["مسحوبات المالك", "Owner drawings"],
  milling: ["الطحن والأمانات", "Milling"],
  production: ["الإنتاج", "Production"],
  opening: ["أرصدة افتتاحية", "Opening balances"],
  fx: ["فروق عملة", "FX revaluation"],
  other: ["قيود أخرى", "Other entries"],
};

export function sourceGroupLabel(group: TreasurySourceGroup | string, isRtl: boolean): string {
  const label = SOURCE_GROUP_LABELS[group as TreasurySourceGroup] ?? SOURCE_GROUP_LABELS.other;
  return label[isRtl ? 0 : 1];
}

/** يحوّل معرّف الشاشة `treasury:cashbox:<uuid>` إلى المعرّف الخام. */
export function rawVesselId(entityId: string): string {
  const parts = entityId.split(":");
  return parts[parts.length - 1] ?? entityId;
}

/** معرّف الشاشة للوعاء من صف السجل. */
export function registerRowEntityId(row: Pick<TreasuryRegisterRow, "vessel_type" | "vessel_id">) {
  return `treasury:${row.vessel_type === "cashbox" ? "cashbox" : "account"}:${row.vessel_id}`;
}
