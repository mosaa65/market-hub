/**
 * Vortex ERP â€” Standalone NestJS Fastify API Client
 *
 * عميل موحد للاتصال بخادم NestJS المستقل، يتولى:
 *  1. حقن رمز المصادقة (Supabase JWT Bearer token) تلقائياً في ظƒل طلب.
 *  2. توفير واجهات برمجية مطابقة للأنواع (Strongly-typed) ظ„ظƒافة النطاقات.
 *  3. التعامل الموحد مع الأخطاء والرسائل المترجمة الصادرة من GlobalExceptionFilter.
 */
import { supabase } from "@/integrations/supabase/client";
import {
  FALLBACK_BASE_CURRENCY,
  fillCurrencyField,
  fillExpensePaymentCurrency,
  fillInvoicePaymentCurrencies,
  fillTenderCurrencies,
  fillTransferCurrencies,
  normalizeCurrencyCode,
} from "@/lib/api/default-currency";
import type {
  HrAttendanceDay,
  HrAttendanceFilters,
  HrAttendanceImportRow,
  HrAttendanceInput,
  HrCapability,
  HrContract,
  HrDepartment,
  HrEmployee,
  HrEmployeeComponent,
  HrEmployeeListFilters,
  HrGrant,
  HrHoliday,
  HrLeaveBalance,
  HrLeaveRequest,
  HrLeaveRequestFilters,
  HrLeaveType,
  HrOvertimeRequest,
  HrPayrollAdjustment,
  HrPayrollException,
  HrPayrollLine,
  HrPayrollLineComponent,
  HrPayrollPeriod,
  HrPayrollRun,
  HrPayslip,
  HrPosition,
  HrSalaryComponent,
  HrSettings,
  HrShift,
  HrShiftAssignment,
  HrPayrollJournalResponse,
  HrPostPayrollRunResult,
  HrReversePayrollRunResult,
  HrLedgerMapping,
  HrPostableAccount,
  HrLoan,
  HrLoanInstallment,
  HrPaymentsSummary,
  HrTermination,
  HrTerminationPreview,
  HrDocumentType,
  HrEmployeeDocument,
  HrEmployeeAsset,
  HrDashboard,
} from "@/lib/hr/types";
import type {
  DrawingsTarget,
  FiscalClosePreview,
  FiscalYearEvent,
  FiscalYearSummary,
} from "@/lib/fiscal/fiscal-types";

const LOOPBACK_HOST = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i;

/**
 * عنوان خادم NestJS ظƒما يراه المتصفح.
 *
 * الافتراضي هو `/api` على نفس النطاق: على Vercel تُوجَّه `/api/*` لخدمة الباك
 * إند عبر rewrites، وفي Docker/التطوير يمررها خادم الواجهة (`src/server.ts`)
 * إلى الباك إند الداخلي. ظ‡ظƒذا يعمل إنشاء الحسابات وبقية الخدمات من أي جهاز
 * (سطح المكتب، الجوال على الشبكɡ أو النطاق المنشور) دون الاعتماد على منفذ
 * مكشوف أو على `localhost` الذي يشير على الجوال إلى الجوال نفسه.
 *
 * `VITE_BACKEND_API_URL` يبقى متاحاً لتجاوز ذلك، لكن إن ظƒان يشير إلى
 * localhost والصفحة مفتوحة من مضيف آخر (جوال أو نطاق عام) نتجاهله ونعود إلى
 * نفس النطاق، لأن ذلك العنوان لا يمكن أن يصل من ذلك الجهاز.
 */
function resolveApiBaseUrl(): string {
  const configured = (
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
    (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL) ||
    ""
  )
    .toString()
    .trim();

  if (typeof window === "undefined") {
    // الاستدعاءات من الخادم نفسه (نادرة) تحتاج عنواناً مطلقاً.
    if (/^https?:\/\//i.test(configured)) return configured;
    const internal =
      (typeof process !== "undefined" && process.env?.BACKEND_INTERNAL_URL) ||
      "http://127.0.0.1:3001";
    return `${internal.replace(/\/$/, "")}/api`;
  }

  if (!configured) return "/api";
  if (!/^https?:\/\//i.test(configured)) return configured;

  try {
    const target = new URL(configured);
    if (LOOPBACK_HOST.test(target.hostname) && !LOOPBACK_HOST.test(window.location.hostname)) {
      return "/api";
    }
  } catch {
    return "/api";
  }
  return configured;
}

export const API_BASE_URL = resolveApiBaseUrl();

const SERVICE_UNAVAILABLE_MESSAGE =
  "خدمة الخادم غير متاحة حالياً. تأكد من تشغيل خدمة الباك إند (NestJS) ثم أعد المحاولة.";

export interface ApiResponse<T> {
  ok: boolean;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  data?: T;
}

class ApiError extends Error {
  readonly code: string;
  readonly details?: unknown;
  readonly status: number;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

async function request<T>(endpoint: string, options: RequestInit = {}, retry = true): Promise<T> {
  const sessionRes = await supabase.auth.getSession();
  let token = sessionRes.data?.session?.access_token;

  // التوكن قريب من الانتهاء (< 30 ثانية) أو انتهى — نحدّثه قبل الطلب
  // لتجنب 401 على كل نداء بعد فترة سكون.
  const expiresAt = sessionRes.data?.session?.expires_at;
  if (token && expiresAt && expiresAt * 1000 - Date.now() < 30_000) {
    const refreshed = await supabase.auth.refreshSession();
    token = refreshed.data?.session?.access_token ?? token;
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const url = `${API_BASE_URL.replace(/\/$/, "")}/${endpoint.replace(/^\//, "")}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch (cause) {
    // انقطاع الشبكة أو خادم لا يستجيب: رسالة واضحة بدل "Failed to fetch".
    throw new ApiError("SERVICE_UNREACHABLE", SERVICE_UNAVAILABLE_MESSAGE, 0, {
      url,
      cause: cause instanceof Error ? cause.message : String(cause),
    });
  }

  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const body = isJson ? await response.json().catch(() => ({})) : {};

  if (!response.ok) {
    const errorInfo = body?.error || {};
    // ردّ غير JSON يعني أن الطلب لم يصل للباك إند (صفحة الواجهة، بوابة، أو
    // وكيل لا يجد الخدمة) — لا تعرض للمستخدم "Not Found" مبهمة.
    if (!isJson || response.status === 502 || response.status === 503 || response.status === 504) {
      throw new ApiError(
        errorInfo.code || "SERVICE_UNAVAILABLE",
        errorInfo.message || SERVICE_UNAVAILABLE_MESSAGE,
        response.status,
        errorInfo.details,
      );
    }
    // 401 مع توكن: انتهت صلاحيته رغم الفحص أعلاه — حدّثه وأعد المحاولة مرة واحدة
    if (response.status === 401 && token && retry) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.data?.session?.access_token) {
        return request<T>(endpoint, options, false);
      }
    }
    throw new ApiError(
      errorInfo.code || `HTTP_${response.status}`,
      errorInfo.message || response.statusText || "فشل الاتصال بالخادم",
      response.status,
      errorInfo.details,
    );
  }

  if (!isJson) {
    // ردّ ناجح بلا JSON: جسم فارغ (204 / void) مقبول، أما صفحة HTML فتعني أن
    // الطلب ذهب للواجهة بدل الباك إند.
    const text = await response.text().catch(() => "");
    if (/^\s*</.test(text)) {
      throw new ApiError("SERVICE_UNAVAILABLE", SERVICE_UNAVAILABLE_MESSAGE, response.status);
    }
    return {} as T;
  }

  return body as T;
}

/* ───── العملة الأساسية للمنشأة (لتعبئة عملة الحركات النقدية الفارغة) ───── */
const BASE_CURRENCY_TTL_MS = 5 * 60 * 1000;
let baseCurrencyCache: { code: string; at: number } | null = null;
let baseCurrencyInflight: Promise<string | null> | null = null;

/** يُحدّث الذاكرة المؤقتة عند جلب قائمة العملات أو تغيير العملة الأساسية. */
export function rememberBaseCurrency(code: string | null | undefined): void {
  const c = normalizeCurrencyCode(code);
  if (c) baseCurrencyCache = { code: c, at: Date.now() };
}

async function resolveBaseCurrencyCode(): Promise<string> {
  if (baseCurrencyCache && Date.now() - baseCurrencyCache.at < BASE_CURRENCY_TTL_MS) {
    return baseCurrencyCache.code;
  }
  if (!baseCurrencyInflight) {
    baseCurrencyInflight = request<{ baseCurrency?: string | null }>("currency/currencies")
      .then((res) => {
        rememberBaseCurrency(res?.baseCurrency);
        return normalizeCurrencyCode(res?.baseCurrency);
      })
      .catch(() => null)
      .finally(() => {
        baseCurrencyInflight = null;
      });
  }
  const fetched = await baseCurrencyInflight;
  return fetched ?? baseCurrencyCache?.code ?? FALLBACK_BASE_CURRENCY;
}

/**
 * يمرر العملة الأساسية لدالة التعبئة: الحقل الفارغ = ما تعرضه الشاشة (الأساسية)،
 * فيُرسل صراحةً بدل أن يرفضه الخادم بـ«يجب تحديد عملة الحركة صراحةً».
 */
async function withBaseCurrency<T>(fill: (baseCurrency: string) => T): Promise<T> {
  return fill(await resolveBaseCurrencyCode());
}

export const nestApi = {
  // System Health
  system: {
    getHealth: () =>
      request<{ status: string; database: { connected: boolean; latencyMs: number } }>("health"),
  },

  // Currency Domain (multi-currency)
  currency: {
    listCurrencies: () =>
      request<{
        ok: true;
        baseCurrency: string;
        currencies: Array<{
          code: string;
          name_ar: string;
          name_en: string;
          symbol: string;
          decimal_places: number;
          is_active: boolean;
          is_system: boolean;
          sort_order: number;
          last_rate: number | null;
          last_rate_date: string | null;
        }>;
      }>("currency/currencies").then((res) => {
        rememberBaseCurrency(res?.baseCurrency);
        return res;
      }),

    updateCurrency: (dto: {
      code: string;
      name_ar?: string;
      name_en?: string;
      symbol?: string;
      decimal_places?: number;
      is_active?: boolean;
    }) =>
      request<{ ok: true; currency: any }>("currency/currencies", {
        method: "PATCH",
        body: JSON.stringify(dto),
      }),

    createCurrency: (dto: {
      code: string;
      name_ar: string;
      name_en: string;
      symbol: string;
      decimal_places: number;
    }) =>
      request<{ ok: true; currency: any }>("currency/currencies", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    setBaseCurrency: (code: string) =>
      request<{ ok: true; baseCurrency: string }>("currency/base-currency", {
        method: "PATCH",
        body: JSON.stringify({ code }),
      }).then((res) => {
        rememberBaseCurrency(res?.baseCurrency ?? code);
        return res;
      }),

    listCurrencyAudit: (limit = 100) =>
      request<{ ok: true; audit: Array<any> }>(`currency/audit?limit=${limit}`),

    listRates: (filter?: { from?: string; to?: string; limit?: number }) => {
      const qs = new URLSearchParams();
      if (filter?.from) qs.set("from", filter.from);
      if (filter?.to) qs.set("to", filter.to);
      if (filter?.limit) qs.set("limit", String(filter.limit));
      const q = qs.toString();
      return request<{
        ok: true;
        rates: Array<{
          id: string;
          from_currency: string;
          to_currency: string;
          rate: number;
          effective_date: string;
          source: string | null;
          created_at: string;
          created_by?: string | null;
          created_by_name?: string | null;
        }>;
      }>(`currency/rates${q ? `?${q}` : ""}`);
    },

    createRate: (dto: {
      from_currency: string;
      to_currency: string;
      rate: number;
      effective_date: string;
      source?: string | null;
    }) =>
      request<{ ok: true; rate: any }>("currency/rates", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    previewRevaluation: (date?: string | null) => {
      const qs = date ? `?date=${encodeURIComponent(date)}` : "";
      return request<{
        ok: true;
        revaluationDate: string;
        baseCurrency: string;
        items: Array<{
          account_code: string;
          account_name: string;
          account_type: string | null;
          side: "ASSET" | "LIABILITY";
          unclassified: boolean;
          partner_type: string | null;
          partner_id: string | null;
          partner_name?: string | null;
          currency_code: string;
          foreign_balance: number;
          old_rate: number;
          new_rate: number;
          base_before: number;
          base_after: number;
          gain_loss: number;
          residual_only?: boolean;
        }>;
        totalGain: number;
        totalLoss: number;
        net: number;
        missingRateCurrencies?: string[];
      }>(`currency/revaluation${qs}`);
    },

    postRevaluation: (dto: {
      revaluationDate?: string | null;
      notes?: string | null;
      items: Array<{
        account_code: string;
        partner_type?: string | null;
        partner_id?: string | null;
        currency_code: string;
        foreign_balance?: number;
        old_rate?: number;
        new_rate?: number;
      }>;
    }) =>
      request<{
        ok: true;
        revaluationId: string;
        journalEntryId: string;
        autoReversalEntryId?: string;
        autoReversalDate?: string;
        totalGain: number;
        totalLoss: number;
        unclassifiedAccounts: string[];
      }>("currency/revaluation", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    listRevaluations: (limit = 50) =>
      request<{
        ok: true;
        items: Array<{
          id: string;
          revaluation_date: string;
          status: string;
          total_gain: number;
          total_loss: number;
          notes: string | null;
          auto_reversal_date: string | null;
          entry_number: string | null;
          auto_reversal_entry_number: string | null;
          reversed_at: string | null;
          created_at: string;
          line_count: number;
        }>;
      }>(`currency/revaluation/history?limit=${limit}`),

    getRevaluationLines: (revaluationId: string) =>
      request<{
        ok: true;
        items: Array<{
          account_code: string;
          account_name: string | null;
          partner_type: string | null;
          partner_id: string | null;
          partner_name?: string | null;
          currency_code: string;
          foreign_balance: number;
          old_rate: number;
          new_rate: number;
          base_before: number;
          base_after: number;
          gain_loss: number;
        }>;
      }>(`currency/revaluation/${encodeURIComponent(revaluationId)}/lines`),

    reverseRevaluation: (dto: { revaluationId: string; reason: string; reversalDate?: string }) =>
      request<{ ok: true; revaluationId: string; reversalEntryId: string }>(
        "currency/revaluation/reverse",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    getEffectiveRate: (from: string, to: string, date?: string) => {
      const qs = new URLSearchParams({ from, to });
      if (date) qs.set("date", date);
      return request<{
        ok: true;
        from: string;
        to: string;
        date: string;
        rate: number;
        via: string;
      }>(`currency/rates/effective?${qs.toString()}`);
    },
  },

  // Identity Domain
  identity: {
    createUser: (dto: {
      email: string;
      full_name: string;
      phone?: string | null;
      role: "owner" | "manager" | "accountant" | "cashier" | "warehouse";
      language: "ar" | "en";
      password?: string;
    }) =>
      request<{
        ok: true;
        user_id: string;
        email: string;
        full_name: string;
        role: string;
        password?: string;
        /** رسالة خطأ من الخادم عند فشل العملية (مع ok: false). */
        message?: string;
      }>("identity/users", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    setProfileActive: (dto: { userId: string; isActive: boolean }) =>
      request<{ ok: true; message: string }>("identity/set-profile-active", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Catalog & Reference Data Lookups
  catalog: {
    getProducts: () => request<{ ok: true; products: any[] }>("catalog/products"),
    getCustomers: () => request<{ ok: true; customers: any[] }>("catalog/customers"),
    getSuppliers: () => request<{ ok: true; suppliers: any[] }>("catalog/suppliers"),
    getWarehouses: () => request<{ ok: true; warehouses: any[] }>("catalog/warehouses"),
    setDocumentNumbering: (dto: {
      documentType: string;
      prefix?: string | null;
      formatTokens?: string | null;
      padding?: number | null;
      datePart?: string | null;
      separator?: string | null;
      resetPolicy?: string | null;
      nextValue?: number | null;
    }) =>
      request<{ ok: true; numbering: any }>("catalog/document-numbering", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    setMillingMode: (mode: "none" | "simplified") =>
      request<{ ok: true; mode: "none" | "simplified" }>("catalog/milling-mode", {
        method: "POST",
        body: JSON.stringify({ mode }),
      }),
  },

  // Sales Domain
  sales: {
    createSale: async (dto: {
      warehouseId: string;
      customerId?: string | null;
      /** اسم عابر على مستند الجهة النقدية — بلا حساب ولا رصيد. */
      walkInName?: string | null;
      paymentMethod: string;
      /** عملة الفاتورة (ISO 4217) وسعر الصرف المجمّد مقابل العملة الأساسية. */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      paymentCurrencyCode?: string | null;
      paymentExchangeRate?: number | null;
      paymentOriginalAmount?: number | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      paymentReference?: string | null;
      paid?: number | null;
      discount?: number | null;
      note?: string | null;
      saleDate?: string | null;
      paymentSplits?: Array<{
        method: string;
        amount: number;
        currencyCode?: string | null;
        exchangeRate?: number | null;
        originalAmount?: number | null;
        paymentMethodId?: string | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        reference?: string | null;
      }> | null;
      items: Array<{
        productId?: string | null;
        quantity: number;
        unitPrice: number;
        taxRate?: number | null;
        isService?: boolean;
        name?: string | null;
        batchId?: string | null;
        batchNumber?: string | null;
        uomId?: string | null;
      }>;
    }) =>
      request<{
        ok: true;
        invoiceId: string;
        invoiceNumber: string;
        total: number;
        paid: number;
        remaining: number;
      }>("sales", {
        method: "POST",
        body: JSON.stringify(
          await withBaseCurrency((b) => fillInvoicePaymentCurrencies(dto, b, { fillDirect: true })),
        ),
      }),

    getEditContext: (invoiceId: string) =>
      request<{
        ok: true;
        invoice: {
          id: string;
          invoice_number: string;
          customer_id: string | null;
          walk_in_name?: string | null;
          warehouse_id: string;
          status: string;
          payment_status: string;
          subtotal: string;
          discount: string;
          tax: string;
          total: string;
          paid: string;
          advance_applied: string;
          payment_method: string;
          cashbox_id: string | null;
          bank_account_id: string | null;
          payment_method_id: string | null;
          payment_reference: string | null;
          note: string | null;
          created_at: string;
          sale_date: string;
          /** عملة الفاتورة وسعرها المجمّد (بند 14.6/المرحلة 7). */
          currency_code?: string | null;
          exchange_rate?: string | null;
          revision_count: number;
          last_edited_at: string | null;
          last_edited_by: string | null;
          last_edit_reason: string | null;
        };
        items: Array<{
          id: string;
          product_id: string | null;
          quantity: string;
          entered_quantity: string | null;
          unit_price: string;
          entered_unit_price: string | null;
          discount: string;
          tax: string;
          total: string;
          description: string | null;
          line_type: string | null;
          stock_effect: string | null;
          uom_id: string | null;
          batch_id: string | null;
          batch_number: string | null;
          product_name: string | null;
          product_name_ar: string | null;
          sku: string | null;
          tax_rate: string | null;
          uom_label: string | null;
        }>;
        paymentSplits: Array<{
          id: string;
          method: string;
          payment_method_id: string | null;
          cashbox_id: string | null;
          bank_account_id: string | null;
          amount: string;
          reference_no: string | null;
          currency_code?: string | null;
          exchange_rate?: string | null;
          original_amount?: string | null;
        }>;
        canEdit: boolean;
        blockers: string[];
        /** Net debit the current version of the invoice leaves on its customer. */
        invoiceNetLedgerDebit?: number;
        linkedMillingDocument?: {
          id: string;
          documentNumber: string;
          status: string;
        } | null;
        revisions: Array<{
          id: string;
          document_type: string;
          document_id: string;
          document_number: string;
          revision_number: number;
          edit_reason: string;
          edited_by: string | null;
          edited_by_name: string | null;
          edited_at: string;
          before_snapshot: Record<string, any>;
          after_snapshot: Record<string, any>;
          reversed_journal_entry_id: string | null;
          new_journal_entry_id: string | null;
        }>;
      }>(`sales/${invoiceId}/edit-context`),

    getRevisions: (invoiceId: string) =>
      request<{
        ok: true;
        revisions: Array<{
          id: string;
          document_type: string;
          document_id: string;
          document_number: string;
          revision_number: number;
          edit_reason: string;
          edited_by: string | null;
          edited_by_name: string | null;
          edited_at: string;
          before_snapshot: Record<string, any>;
          after_snapshot: Record<string, any>;
          reversed_journal_entry_id: string | null;
          new_journal_entry_id: string | null;
        }>;
      }>(`sales/${invoiceId}/revisions`),

    updateSale: async (
      invoiceId: string,
      dto: {
        warehouseId: string;
        customerId?: string | null;
        /** اسم عابر على مستند الجهة النقدية — بلا حساب ولا رصيد. */
        walkInName?: string | null;
        paymentMethod: string;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        paymentMethodId?: string | null;
        paymentReference?: string | null;
        paid?: number | null;
        discount?: number | null;
        note?: string | null;
        saleDate?: string | null;
        paymentSplits?: Array<{
          method: string;
          amount: number;
          paymentMethodId?: string | null;
          currencyCode?: string | null;
          exchangeRate?: number | null;
          originalAmount?: number | null;
          cashboxId?: string | null;
          bankAccountId?: string | null;
          reference?: string | null;
        }> | null;
        items: Array<{
          productId?: string | null;
          quantity: number;
          unitPrice: number;
          taxRate?: number | null;
          isService?: boolean;
          name?: string | null;
          batchId?: string | null;
          batchNumber?: string | null;
          uomId?: string | null;
        }>;
        editReason: string;
        expectedRevision?: number;
      },
    ) =>
      request<{
        ok: true;
        invoiceId: string;
        invoiceNumber: string;
        revisionNumber: number;
        total: number;
        paid: number;
        remaining: number;
        reversedJournalEntryId: string | null;
        newJournalEntryId: string | null;
      }>(`sales/${invoiceId}`, {
        method: "PUT",
        body: JSON.stringify(await withBaseCurrency((b) => fillInvoicePaymentCurrencies(dto, b))),
      }),

    createSalesReturn: (dto: {
      invoiceId?: string | null;
      warehouseId: string;
      customerId?: string | null;
      refundMethod: string;
      note?: string | null;
      returnDate?: string | null;
      items: Array<{
        invoiceItemId?: string | null;
        productId: string;
        quantity: number;
        uomId?: string | null;
        unitPrice?: number | null;
      }>;
    }) =>
      request<{ ok: true; returnId: string; returnNumber: string; total: number }>(
        "sales/returns",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    adjustLoyalty: (dto: {
      customerId: string;
      points: number;
      kind: "earn" | "redeem" | "adjust";
      note?: string | null;
    }) =>
      request<{ ok: true; transactionId: string }>("sales/loyalty/adjust", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Stock Domain
  stock: {
    directStockIn: (dto: {
      productId: string;
      warehouseId: string;
      quantity: number;
      unitCost?: number | null;
      note?: string | null;
    }) =>
      request<{ ok: boolean }>("stock/direct-in", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    /* B2: تحويل مخزني بعدّ المنتجات — يستبدل RPC المحذوف convert_stock */
    convertStock: (dto: {
      warehouseId: string;
      sourceItemId: string;
      sourceQty: number;
      outputs: Array<{ itemId: string; qty: number }>;
      lossQty?: number;
      notes?: string | null;
    }) =>
      request<{ ok: boolean; ref: string }>("stock/convert", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    createTransfer: (dto: {
      fromWarehouseId: string;
      toWarehouseId: string;
      transferDate?: string | null;
      note?: string | null;
      items: Array<{
        productId: string;
        quantity: number;
        unitCost?: number | null;
        batchId?: string | null;
        note?: string | null;
      }>;
    }) =>
      request<{ ok: true; transferId: string; transferNumber: string }>("stock/transfers", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    postAdjustment: (dto: {
      warehouseId: string;
      reason: string;
      note?: string | null;
      effectiveDate?: string | null;
      idempotencyKey?: string | null;
      items: Array<{
        productId: string;
        countedQty: number;
        expectedQty: number;
        manualUnitCost?: number | null;
        note?: string | null;
      }>;
    }) =>
      request<{ ok: true; adjustmentId: string; documentNumber: string; replayed: boolean }>(
        "stock/adjustments",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    setCompanyCostingMethod: (dto: {
      method: string;
      source?: string | null;
      notes?: string | null;
    }) =>
      request<{ ok: boolean; changed: boolean }>("stock/costing-method", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    createOpeningBalance: (dto: any) =>
      request<{ documentId: string }>("stock/opening-balances", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    updateOpeningBalance: (dto: any) =>
      request<{ documentId: string }>("stock/opening-balances/update", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    postOpeningBalance: (dto: { documentId: string }) =>
      request<{ documentId: string }>("stock/opening-balances/post", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    adjustPostedOpeningBalance: (dto: {
      documentId: string;
      effectiveDate?: string | null;
      lines: Array<Record<string, unknown>>;
      notes?: string | null;
      reason: string;
    }) =>
      request<{ documentId: string; revision: number; adjustmentJournalEntryId: string | null }>(
        "stock/opening-balances/adjust",
        { method: "POST", body: JSON.stringify(dto) },
      ),

    reverseOpeningBalance: (dto: { documentId: string; reason: string }) =>
      request<{ reversalDocumentId: string }>("stock/opening-balances/reverse", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Inventory Domain
  inventory: {
    saveBatchSettings: (dto: { settings: Record<string, unknown> }) =>
      request<{ ok: true; settings: Record<string, unknown> }>("inventory/batch-settings", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    saveBatch: (dto: {
      productId: string;
      warehouseId: string;
      batchNumber: string;
      expiryDate?: string | null;
      quantity?: number;
      unitCost?: number;
      note?: string | null;
      syncInventory?: boolean;
      batchId?: string | null;
    }) =>
      request<{ ok: true; batchId: string }>("inventory/batches", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    deleteBatch: (dto: { batchId: string; syncInventory?: boolean }) =>
      request<{ ok: boolean }>("inventory/batches/delete", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    checkProductReferences: (dto: { productId: string }) =>
      request<{ ok: true; counts: Record<string, number> }>("inventory/products/check-references", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    getBatchKpis: (dto: { warningDays?: number }) =>
      request<{ ok: true; kpis: any }>("inventory/batches/kpis", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    reconcileBatches: (dto: { warehouseId?: string | null }) =>
      request<{ ok: true; diffs: any[] }>("inventory/batches/reconcile", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    receiveCustomerOwnedStock: (dto: {
      customerId: string;
      productId: string;
      warehouseId: string;
      quantity: number;
      unitCost?: number;
      note?: string | null;
    }) =>
      request<{ movementId: string }>("inventory/custody/receive", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    releaseCustomerOwnedStock: (dto: {
      customerId: string;
      productId: string;
      warehouseId: string;
      quantity: number;
      note?: string | null;
    }) =>
      request<{ movementId: string }>("inventory/custody/release", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    saveItemPolicy: (dto: any) =>
      request<{ itemId: string }>("inventory/policy/save", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    saveProductUomSettings: (dto: {
      productId: string;
      companyId?: number;
      units: Array<{
        unitId: string;
        factorToBase: number;
        conversionBasis?: string | null;
        conversionNote?: string | null;
        quantityIncrement: number;
        canSell: boolean;
        canPurchase: boolean;
        defaultSale: boolean;
        defaultPurchase: boolean;
        isBase: boolean;
        salePrice: number | null;
        purchasePrice: number | null;
      }>;
      barcodes?: Array<{ unitId: string; barcode: string; isPrimary: boolean }>;
    }) =>
      request<{ ok: true; productId: string }>("inventory/products/uom-settings", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    approveItemPolicyChange: (dto: any) =>
      request<{ auditId: string }>("inventory/policy/approve", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Purchasing Domain
  purchasing: {
    createPurchase: async (dto: {
      warehouseId: string;
      supplierId: string;
      /** اسم عابر على مستند الجهة النقدية — بلا حساب ولا رصيد. */
      walkInName?: string | null;
      paymentMethod: string;
      /** عملة الفاتورة (ISO 4217) وسعر الصرف المجمّد مقابل العملة الأساسية. */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      paymentCurrencyCode?: string | null;
      paymentExchangeRate?: number | null;
      paymentOriginalAmount?: number | null;
      /** B5: تاريخ الفاتورة — ظٹظڈظƒتب في created_at. */
      invoiceDate?: string | null;
      paid?: number | null;
      discount?: number | null;
      note?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentReference?: string | null;
      paymentMethodId?: string | null;
      /** هل ضريبة المدخلات قابلة للاسترداد؟ افتراضي true. عند false تُرسمل في التكلفة. */
      taxRecoverable?: boolean;
      inlineLandedCosts?: {
        splitMethod: "BY_VALUE" | "BY_QUANTITY" | "MANUAL";
        costItems: Array<{
          costTypeId?: string | null;
          description: string;
          supplierId?: string | null;
          amount: number;
          taxRate?: number | null;
          paymentMethod?: string | null;
          paymentMethodId?: string | null;
          cashboxId?: string | null;
          bankAccountId?: string | null;
          paymentReference?: string | null;
          sourceExpenseId?: string | null;
          currencyCode?: string | null;
          exchangeRate?: number | null;
          originalAmount?: number | null;
          targetLineIndex?: number | null;
        }>;
      } | null;
      paymentSplits?: Array<{
        method: string;
        amount: number;
        paymentMethodId?: string | null;
        currencyCode?: string | null;
        exchangeRate?: number | null;
        originalAmount?: number | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        reference?: string | null;
      }> | null;
      items: Array<{
        productId?: string | null;
        quantity: number;
        unitCost: number;
        taxRate?: number | null;
        isService?: boolean;
        batchNumber?: string | null;
        expiryDate?: string | null;
        uomId?: string | null;
      }>;
    }) =>
      request<{
        ok: true;
        invoiceId: string;
        invoiceNumber: string;
        total: number;
        paid: number;
        remaining: number;
      }>("purchasing/invoices", {
        method: "POST",
        body: JSON.stringify(await withBaseCurrency((b) => fillInvoicePaymentCurrencies(dto, b))),
      }),

    getEditContext: (invoiceId: string) =>
      request<{
        ok: true;
        invoice: {
          id: string;
          invoice_number: string;
          supplier_id: string | null;
          walk_in_name?: string | null;
          warehouse_id: string;
          status: string;
          payment_status: string;
          subtotal: string;
          discount: string;
          tax: string;
          total: string;
          paid: string;
          advance_applied: string;
          payment_method: string | null;
          cashbox_id: string | null;
          bank_account_id: string | null;
          payment_method_id: string | null;
          payment_reference: string | null;
          note: string | null;
          tax_recoverable: boolean;
          additional_costs_total: string;
          landed_cost_status: string;
          created_at: string;
          invoice_date: string;
          /** عملة الفاتورة وسعرها المجمّد (بند 14.6/المرحلة 7). */
          currency_code?: string | null;
          exchange_rate?: string | null;
          revision_count: number;
          last_edited_at: string | null;
          last_edited_by: string | null;
          last_edit_reason: string | null;
        };
        items: Array<{
          id: string;
          product_id: string | null;
          quantity: string;
          entered_quantity: string | null;
          unit_cost: string;
          entered_unit_cost: string | null;
          discount: string;
          tax: string;
          total: string;
          line_type: string | null;
          stock_effect: string | null;
          uom_id: string | null;
          batch_number: string | null;
          expiry_date: string | null;
          allocated_additional_cost: string;
          effective_unit_cost: string | null;
          product_name: string | null;
          product_name_ar: string | null;
          sku: string | null;
          tax_rate: string | null;
          tracking: string | null;
          uom_label: string | null;
        }>;
        paymentSplits: Array<{
          id: string;
          method: string;
          payment_method_id: string | null;
          cashbox_id: string | null;
          bank_account_id: string | null;
          amount: string;
          reference: string | null;
        }>;
        inlineLandedCosts: {
          voucherId: string;
          splitMethod: "BY_VALUE" | "BY_QUANTITY" | "MANUAL";
          costItems: Array<{
            costTypeId: string | null;
            description: string;
            supplierId: string | null;
            amount: number;
            taxRate: number;
            paymentMethod: string;
            paymentMethodId?: string | null;
            cashboxId: string | null;
            bankAccountId: string | null;
            paymentReference: string | null;
            sourceExpenseId: string | null;
            targetPurchaseInvoiceItemId?: string | null;
            currencyCode?: string | null;
            exchangeRate?: number | null;
            originalAmount?: number | null;
          }>;
        } | null;
        canEdit: boolean;
        blockers: string[];
        revisions: Array<{
          id: string;
          document_type: string;
          document_id: string;
          document_number: string;
          revision_number: number;
          edit_reason: string;
          edited_by: string | null;
          edited_by_name: string | null;
          edited_at: string;
          before_snapshot: Record<string, any>;
          after_snapshot: Record<string, any>;
          reversed_journal_entry_id: string | null;
          new_journal_entry_id: string | null;
        }>;
      }>(`purchasing/invoices/${invoiceId}/edit-context`),

    getRevisions: (invoiceId: string) =>
      request<{
        ok: true;
        revisions: Array<{
          id: string;
          document_type: string;
          document_id: string;
          document_number: string;
          revision_number: number;
          edit_reason: string;
          edited_by: string | null;
          edited_by_name: string | null;
          edited_at: string;
          before_snapshot: Record<string, any>;
          after_snapshot: Record<string, any>;
          reversed_journal_entry_id: string | null;
          new_journal_entry_id: string | null;
        }>;
      }>(`purchasing/invoices/${invoiceId}/revisions`),

    updatePurchase: async (
      invoiceId: string,
      dto: {
        warehouseId: string;
        supplierId: string;
        /** اسم عابر على مستند الجهة النقدية — بلا حساب ولا رصيد. */
        walkInName?: string | null;
        paymentMethod: string;
        invoiceDate?: string | null;
        paid?: number | null;
        paymentCurrencyCode?: string | null;
        paymentExchangeRate?: number | null;
        paymentOriginalAmount?: number | null;
        discount?: number | null;
        note?: string | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        paymentReference?: string | null;
        paymentMethodId?: string | null;
        taxRecoverable?: boolean;
        inlineLandedCosts?: {
          splitMethod: "BY_VALUE" | "BY_QUANTITY" | "MANUAL";
          costItems: Array<{
            costTypeId?: string | null;
            description: string;
            supplierId?: string | null;
            amount: number;
            taxRate?: number | null;
            paymentMethod?: string | null;
            paymentMethodId?: string | null;
            cashboxId?: string | null;
            bankAccountId?: string | null;
            paymentReference?: string | null;
            sourceExpenseId?: string | null;
            currencyCode?: string | null;
            exchangeRate?: number | null;
            originalAmount?: number | null;
            targetLineIndex?: number | null;
          }>;
        } | null;
        paymentSplits?: Array<{
          method: string;
          amount: number;
          paymentMethodId?: string | null;
          currencyCode?: string | null;
          exchangeRate?: number | null;
          originalAmount?: number | null;
          cashboxId?: string | null;
          bankAccountId?: string | null;
          reference?: string | null;
        }> | null;
        items: Array<{
          productId?: string | null;
          quantity: number;
          unitCost: number;
          taxRate?: number | null;
          isService?: boolean;
          batchNumber?: string | null;
          expiryDate?: string | null;
          uomId?: string | null;
        }>;
        editReason: string;
        expectedRevision?: number;
      },
    ) =>
      request<{
        ok: true;
        invoiceId: string;
        invoiceNumber: string;
        revisionNumber: number;
        total: number;
        paid: number;
        remaining: number;
        reversedJournalEntryId: string | null;
        newJournalEntryId: string | null;
      }>(`purchasing/invoices/${invoiceId}`, {
        method: "PUT",
        body: JSON.stringify(await withBaseCurrency((b) => fillInvoicePaymentCurrencies(dto, b))),
      }),

    createPurchaseReturn: (dto: {
      invoiceId?: string | null;
      warehouseId: string;
      supplierId: string;
      refundMethod: string;
      note?: string | null;
      returnDate?: string | null;
      items: Array<{
        invoiceItemId?: string | null;
        productId: string;
        quantity: number;
        uomId?: string | null;
        unitPrice?: number | null;
      }>;
    }) =>
      request<{ ok: true; returnId: string; returnNumber: string; total: number }>(
        "purchasing/returns",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),
  },

  // Cashier Sessions (E8 فوق M7)
  /** جلسات الكاشير: فتح بعهدة لكل عملة، إغلاق بعدّ لكل عملة، اعتماد المدير. */
  cashier: {
    openSession: (dto: {
      cashboxId: string;
      floats: Array<{ currencyCode: string; amount: number }>;
      note?: string | null;
    }) =>
      request<{ ok: true; sessionId: string; sessionNumber: string }>("cashier/sessions/open", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    closeSession: (dto: {
      sessionId: string;
      counts: Array<{ currencyCode: string; countedQty: number }>;
      note?: string | null;
    }) =>
      request<{
        ok: true;
        sessionId: string;
        sessionNumber: string;
        status: "CLOSED";
        variances: Array<{
          currencyCode: string;
          expected: number;
          counted: number;
          variance: number;
        }>;
      }>("cashier/sessions/close", { method: "POST", body: JSON.stringify(dto) }),
    approveSession: (dto: { sessionId: string }) =>
      request<{ ok: true; sessionId: string; status: "APPROVED" }>("cashier/sessions/approve", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Treasury Domain
  /** مسحوبات المالك: تخفيض حقوق الملكية (مدين 32xx / دائن صندوق أو بنك). */
  ownerDrawings: {
    create: (dto: {
      drawingDate?: string | null;
      amount: number;
      purpose: string;
      ownerAccountId: string;
      description: string;
      beneficiaryName?: string | null;
      referenceNo?: string | null;
      notes?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      paymentMethod?: string | null;
      requestKey?: string | null;
    }) =>
      request<{
        ok: true;
        drawingId: string;
        drawingNumber: string;
        journalEntryNumber: string | null;
        duplicate: boolean;
        /** رصيد الوعاء قبل السحب (بالعملة الأساسية). */
        balanceBefore?: number | null;
        /** ما تجاوز به السحب رصيد الوعاء (سحب بالسالب). */
        overdraftAmount?: number;
        balanceAfter?: number | null;
      }>("treasury/owner-drawings", { method: "POST", body: JSON.stringify(dto) }),

    reverse: (dto: { drawingId: string; reason: string; reversalDate?: string | null }) =>
      request<{ ok: true; drawingId: string; drawingNumber: string; reversalEntryNumber: string }>(
        "treasury/owner-drawings/reverse",
        { method: "POST", body: JSON.stringify(dto) },
      ),
  },

  /** دفتر شخصي مستقل لصاحب المنشأة؛ لا يكتب في حسابات المنشأة أو خزائنها. */
  personalLedger: {
    listParties: () =>
      request<{ ok: true; parties: import("@/lib/personal-ledger/types").PersonalLedgerParty[] }>(
        "personal-ledger/parties/list",
        { method: "POST", body: JSON.stringify({}) },
      ),
    createParty: (dto: {
      name: string;
      phone?: string | null;
      notes?: string | null;
      requestKey: string;
      openingBalance?: {
        amount: number;
        currencyCode: string;
        side: "RECEIVABLE" | "PAYABLE";
        date: string;
      } | null;
    }) =>
      request<{
        ok: true;
        partyId: string;
        openingVoucherNumber: string | null;
        duplicate: boolean;
      }>("personal-ledger/parties/create", { method: "POST", body: JSON.stringify(dto) }),
    updateParty: (dto: {
      partyId: string;
      name: string;
      phone?: string | null;
      notes?: string | null;
      isActive: boolean;
      openingBalance?: {
        amount: number;
        currencyCode: string;
        side: "RECEIVABLE" | "PAYABLE";
        date: string;
      } | null;
      openingRequestKey?: string | null;
    }) =>
      request<{
        ok: true;
        partyId: string;
        openingVoucherNumber?: string | null;
        openingUpdated?: boolean;
        duplicate?: boolean;
      }>("personal-ledger/parties/update", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    listVouchers: (
      filters: import("@/lib/personal-ledger/types").PersonalVoucherListFilters = {},
    ) =>
      request<{
        ok: true;
        vouchers: import("@/lib/personal-ledger/types").PersonalLedgerVoucher[];
      }>("personal-ledger/vouchers/list", { method: "POST", body: JSON.stringify(filters) }),
    createVoucher: (dto: {
      partyId: string;
      voucherType: "RECEIPT" | "PAYMENT";
      voucherDate: string;
      amount: number;
      currencyCode: string;
      /** معرّف من كتالوج طرق الدفع الموحّد؛ لا يحدد صندوقًا أو حسابًا للمنشأة. */
      paymentMethodId: string;
      referenceNo?: string | null;
      description?: string;
      notes?: string | null;
      requestKey: string;
    }) =>
      request<{ ok: true; voucherId: string; voucherNumber: string; duplicate: boolean }>(
        "personal-ledger/vouchers/create",
        { method: "POST", body: JSON.stringify(dto) },
      ),
    reverseVoucher: (dto: { voucherId: string; reason: string }) =>
      request<{ ok: true; voucherId: string; voucherNumber: string }>(
        "personal-ledger/vouchers/reverse",
        { method: "POST", body: JSON.stringify(dto) },
      ),
  },

  treasury: {
    recordCustomerPayment: async (dto: {
      customerId: string;
      /** عملة السند وسعره المجمّد (اختياريان — الافتراضي العملة الأساسية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      invoiceId?: string | null;
      amount: number;
      method: string;
      paymentDate?: string | null;
      note?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      paymentReference?: string | null;
      chequeNumber?: string | null;
      chequeBank?: string | null;
      chequeDueDate?: string | null;
      chequeDrawer?: string | null;
    }) =>
      request<{ ok: true; paymentId: string; receiptNumber: string; newBalance: number }>(
        "treasury/customer-payments",
        {
          method: "POST",
          body: JSON.stringify(await withBaseCurrency((b) => fillCurrencyField(dto, b))),
        },
      ),

    recordTreasuryTransfer: async (dto: TreasuryTransferInput) =>
      request<{ ok: true; transferId: string; transferNumber: string; journalEntryId: string }>(
        "treasury/transfers",
        {
          method: "POST",
          body: JSON.stringify(await withBaseCurrency((b) => fillTransferCurrencies(dto, b))),
        },
      ),

    recordSupplierPayment: async (dto: {
      supplierId: string;
      /** عملة السند وسعره المجمّد (اختياريان — الافتراضي العملة الأساسية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      invoiceId?: string | null;
      amount: number;
      paymentMethod?: string | null;
      accountCode?: string | null;
      paymentDate?: string | null;
      notes?: string | null;
      dueDate?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
    }) =>
      request<{
        ok: true;
        paymentId: string;
        voucherNumber: string;
        journalEntryId: string;
        newBalance: number;
      }>("treasury/supplier-payments", {
        method: "POST",
        body: JSON.stringify(await withBaseCurrency((b) => fillCurrencyField(dto, b))),
      }),

    clearCheque: (dto: {
      chequeId: string;
      clearingBankAccountId: string;
      clearedDate?: string | null;
      notes?: string | null;
    }) =>
      request<{ ok: boolean }>("treasury/cheques/clear", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    bounceCheque: (dto: { chequeId: string; reason?: string | null }) =>
      request<{ ok: boolean }>("treasury/cheques/bounce", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    recalcCustomerBalance: (dto: { customerId: string; reason?: string }) =>
      request<{ ok: boolean; customerId: string; balance: number }>(
        "treasury/recalculate-customer-balance",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    refundCustomerCredit: async (dto: {
      customerId: string;
      amount: number;
      currencyCode?: string | null;
      exchangeRate?: number | null;
      paymentMethod?: string | null;
      paymentMethodId?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentDate?: string | null;
      reference?: string | null;
      notes?: string | null;
    }) =>
      request<{ ok: boolean; paymentId: string; voucherNumber?: string; newBalance?: number }>(
        "treasury/customer-refunds",
        {
          method: "POST",
          body: JSON.stringify(await withBaseCurrency((b) => fillCurrencyField(dto, b))),
        },
      ),

    refundSupplierAdvance: async (dto: {
      supplierId: string;
      amount: number;
      /** عملة السند وسعره (الفارغ يُرسل بالعملة الأساسية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      paymentMethod?: string | null;
      paymentMethodId?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      refundDate?: string | null;
      reference?: string | null;
      notes?: string | null;
    }) =>
      request<{
        ok: boolean;
        refundId: string;
        voucherNumber: string;
        journalEntryId: string;
        newBalance: number;
      }>("treasury/supplier-refunds", {
        method: "POST",
        body: JSON.stringify(await withBaseCurrency((b) => fillCurrencyField(dto, b))),
      }),

    recordCustomerAdvancePayment: async (dto: {
      customerId: string;
      amount: number;
      currencyCode?: string | null;
      exchangeRate?: number | null;
      method: string;
      paymentMethodId?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentReference?: string | null;
      paymentDate?: string | null;
      note?: string | null;
    }) =>
      request<{ ok: boolean; paymentId: string }>("treasury/customer-advance-payments", {
        method: "POST",
        body: JSON.stringify(await withBaseCurrency((b) => fillCurrencyField(dto, b))),
      }),

    /* â”€â”€â”€â”€â”€ تعديل السندات المعتمدة (ط¹ظƒس القيد وإعادة الترحيل) â”€â”€â”€â”€â”€ */
    getVoucherEditContext: (dto: { documentType: VoucherDocumentType; documentId: string }) =>
      request<{ ok: true; context: VoucherEditContext }>("treasury/voucher-edits/context", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    listVoucherRevisions: (dto: { documentType: VoucherDocumentType; documentId: string }) =>
      request<{ ok: true; revisions: VoucherRevision[] }>("treasury/voucher-edits/revisions", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    editCustomerPayment: (dto: EditCustomerPaymentInput) =>
      request<{ ok: true } & VoucherEditResult & { paymentId: string; receiptNumber: string }>(
        "treasury/customer-payments/edit",
        { method: "POST", body: JSON.stringify(dto) },
      ),

    editSupplierPayment: (dto: EditSupplierPaymentInput) =>
      request<{ ok: true } & VoucherEditResult & { paymentId: string; voucherNumber: string }>(
        "treasury/supplier-payments/edit",
        { method: "POST", body: JSON.stringify(dto) },
      ),

    editPostedTreasuryVoucher: (dto: EditPostedTreasuryVoucherInput) =>
      request<{ ok: true } & VoucherEditResult & { voucherId: string; voucherNumber: string }>(
        "treasury/vouchers/edit-posted",
        { method: "POST", body: JSON.stringify(dto) },
      ),

    recordCustomerPaymentSplits: async (dto: {
      customerId: string;
      invoiceId?: string | null;
      amount: number;
      paymentDate?: string | null;
      note?: string | null;
      splits: Array<{
        methodId?: string | null;
        method?: string | null;
        amount: number;
        currencyCode?: string | null;
        exchangeRate?: number | null;
        reference?: string | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        paymentMethodId?: string | null;
      }>;
    }) =>
      request<{ ok: true; paymentId: string; receiptNumber: string }>(
        "treasury/customer-payment-splits",
        {
          method: "POST",
          body: JSON.stringify(
            await withBaseCurrency((b) => ({
              ...dto,
              splits: fillTenderCurrencies(dto.splits, b) ?? dto.splits,
            })),
          ),
        },
      ),

    // Payment Methods Management
    paymentMethodLinkage: () =>
      request<{ ok: true; linkage: unknown[] }>("treasury/payment-method-linkage"),

    createPaymentMethod: (dto: {
      nameAr: string;
      nameEn?: string | null;
      iconKey?: string | null;
      legacyId: string;
      contexts?: string[] | null;
      requiresReference?: boolean | null;
    }) =>
      request<{ ok: true; id: string }>("treasury/payment-methods", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    updatePaymentMethodIdentity: (dto: {
      id: string;
      nameAr?: string | null;
      nameEn?: string | null;
      iconKey?: string | null;
    }) =>
      request<{ ok: true; res: unknown }>("treasury/payment-methods/identity", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    removePaymentMethod: (id: string) =>
      request<{ ok: true }>("treasury/payment-methods/remove", {
        method: "POST",
        body: JSON.stringify({ id }),
      }),

    setPaymentMethodDefaultAccount: (dto: { methodId: string; accountId: string | null }) =>
      request<{ ok: true; res: unknown }>("treasury/payment-methods/default-account", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    getCashboxes: () => request<{ ok: true; cashboxes: any[] }>("treasury/cashboxes"),
    getCompanyBankAccounts: () => request<{ ok: true; accounts: any[] }>("treasury/bank-accounts"),
    getPostableAssetAccounts: () =>
      request<{ ok: true; accounts: any[] }>("treasury/postable-asset-accounts"),
  },

  /**
   * Y10/Y11 — إدارة الأوعية المالية وأرصدتها من الأستاذ (عقد يونس، بند E4/E2-ب/E9).
   * كل كتابة على cashboxes / company_bank_accounts تمر من هنا بدل المتصفح (ADR-002).
   */
  treasuryVessels: {
    listCashboxes: (dto: { includeInactive?: boolean; branchId?: string | null } = {}) =>
      request<{ ok: true; cashboxes: TreasuryVesselCashboxRow[] }>(
        "treasury/vessels/cashboxes/list",
        { method: "POST", body: JSON.stringify(dto) },
      ),
    listBankAccounts: (dto: { includeInactive?: boolean; branchId?: string | null } = {}) =>
      request<{ ok: true; accounts: TreasuryVesselBankRow[] }>(
        "treasury/vessels/bank-accounts/list",
        { method: "POST", body: JSON.stringify(dto) },
      ),
    createCashbox: (dto: CreateVesselCashboxInput) =>
      request<{ ok: true; id: string; accountId: string }>("treasury/vessels/cashboxes", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    updateCashbox: (dto: UpdateVesselCashboxInput) =>
      request<{ ok: true; id: string }>("treasury/vessels/cashboxes/update", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    createBankAccount: (dto: CreateVesselBankAccountInput) =>
      request<{ ok: true; id: string; accountId: string; currencyCode: string }>(
        "treasury/vessels/bank-accounts",
        { method: "POST", body: JSON.stringify(dto) },
      ),
    updateBankAccount: (dto: UpdateVesselBankAccountInput) =>
      request<{ ok: true; id: string }>("treasury/vessels/bank-accounts/update", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    setDefault: (dto: TreasuryVesselRef) =>
      request<{ ok: true; id: string; isDefault: true }>("treasury/vessels/set-default", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    setActive: (dto: TreasuryVesselRef & { isActive: boolean }) =>
      request<{ ok: true; id: string; isActive: boolean }>("treasury/vessels/set-active", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    balances: (dto: VesselBalancesQuery = {}) =>
      request<{ ok: true } & VesselBalancesResponse>("treasury/vessels/balances", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Accounting Domain
  accounting: {
    createJournalEntry: (dto: {
      memo: string;
      entryDate?: string | null;
      sourceType?: string | null;
      sourceId?: string | null;
      lines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        partner_type?: string | null;
        partner_id?: string | null;
        memo?: string | null;
      }>;
    }) =>
      request<{ ok: true; entryId: string; entryNumber: string }>("accounting/journal-entries", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    reverseJournalEntry: (dto: { entryId: string; reason: string; reversalDate?: string | null }) =>
      request<{ ok: true; reversalId: string; reversalNumber: string }>(
        "accounting/journal-entries/reverse",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    setPeriodStatus: (dto: { periodId: string; status: "OPEN" | "CLOSED" }) =>
      request<{ ok: true; message: string }>("accounting/fiscal-periods/status", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    // ─── السنوات المالية والإقفال السنوي ───
    getFiscalYears: () =>
      request<{ years: FiscalYearSummary[]; today: string }>("accounting/fiscal-years"),
    getFiscalYearEvents: (year?: number | null) =>
      request<FiscalYearEvent[]>(
        `accounting/fiscal-years/events${year ? `?year=${encodeURIComponent(String(year))}` : ""}`,
      ),
    previewFiscalYearClose: (year: number, drawingsTarget: DrawingsTarget = "NONE") =>
      request<FiscalClosePreview>(
        `accounting/fiscal-years/${encodeURIComponent(String(year))}/preview?drawingsTarget=${drawingsTarget}`,
      ),
    openFiscalYear: (dto: { year: number }) =>
      request<{ ok: true; year: number; periodsCreated: number }>("accounting/fiscal-years/open", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    closeFiscalYear: (dto: {
      year: number;
      confirmYear: number;
      drawingsTarget?: DrawingsTarget;
      acknowledgeWarnings?: boolean;
      notes?: string | null;
    }) =>
      request<{
        ok: true;
        year: number;
        entryId: string | null;
        entryNumber: string | null;
        revenue: number;
        expense: number;
        net: number;
        nextYearOpened: boolean;
      }>("accounting/fiscal-years/close", { method: "POST", body: JSON.stringify(dto) }),
    reopenFiscalYear: (dto: { year: number; reason: string }) =>
      request<{ ok: true; year: number; reversalEntryNumber: string | null }>(
        "accounting/fiscal-years/reopen",
        { method: "POST", body: JSON.stringify(dto) },
      ),

    activatePrepaidContract: (dto: { contractId: string }) =>
      request<{ ok: boolean }>("accounting/prepaid-contracts/activate", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Expenses Domain
  expenses: {
    createExpense: (dto: {
      lines: Array<{
        description?: string | null;
        category_id?: string | null;
        quantity?: number;
        unit_price?: number;
        tax_rate?: number;
        cost_center_id?: string | null;
        project_id?: string | null;
        note?: string | null;
      }>;
      expenseDate?: string | null;
      dueDate?: string | null;
      entryType?: string | null;
      payeeType?: string | null;
      payeeName?: string | null;
      supplierId?: string | null;
      employeeId?: string | null;
      warehouseId?: string | null;
      costCenterId?: string | null;
      projectId?: string | null;
      description?: string | null;
      note?: string | null;
      submit?: boolean;
      idempotencyKey?: string | null;
      /** عملة المستند وسعرها (الفارغ = الأساسية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
    }) =>
      request<{
        ok: true;
        entryId: string;
        entryNumber: string;
        totalAmount: number;
        status: string;
        version: number;
      }>("expenses", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    /** صرف مباشر ذري: إنشاء + اعتماد + ترحيل + سداد في معاملة واحدة على الخادم. */
    createAndPostExpense: async (dto: {
      lines: Array<{
        description?: string | null;
        category_id?: string | null;
        quantity?: number;
        unit_price?: number;
        tax_rate?: number;
        cost_center_id?: string | null;
        project_id?: string | null;
        note?: string | null;
      }>;
      expenseDate?: string | null;
      dueDate?: string | null;
      entryType?: string | null;
      payeeType?: string | null;
      payeeName?: string | null;
      supplierId?: string | null;
      employeeId?: string | null;
      warehouseId?: string | null;
      costCenterId?: string | null;
      projectId?: string | null;
      description?: string | null;
      note?: string | null;
      idempotencyKey?: string | null;
      approvalReason?: string | null;
      /** عملة المستند وسعرها (الفارغ = الأساسية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      payment: {
        payNow?: boolean;
        paymentMethod?: string | null;
        paymentDate?: string | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        paymentMethodId?: string | null;
        /** عملة السداد وسعره (الفارغ يُرسل بالعملة الأساسية). */
        currencyCode?: string | null;
        exchangeRate?: number | null;
        referenceNo?: string | null;
      };
    }) =>
      request<{
        ok: true;
        entryId: string;
        entryNumber: string;
        totalAmount: number;
        status: "POSTED";
        journalEntryId: string | null;
      }>("expenses/direct", {
        method: "POST",
        body: JSON.stringify(
          await withBaseCurrency((b) =>
            dto.payment && dto.payment.payNow !== false
              ? { ...dto, payment: fillExpensePaymentCurrency(dto.payment, b) }
              : dto,
          ),
        ),
      }),

    submitExpense: (entryId: string) =>
      request<{ ok: boolean }>("expenses/submit", {
        method: "POST",
        body: JSON.stringify({ entryId }),
      }),

    decideExpense: (dto: { entryId: string; approve: boolean; reason?: string | null }) =>
      request<{ ok: boolean; entryId: string; status: string; version: number }>(
        "expenses/decide",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    postExpense: async (dto: {
      entryId: string;
      payNow?: boolean;
      paymentMethod?: string | null;
      paymentDate?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      accountLabel?: string | null;
      /** عملة السداد وسعره (الفارغ يُرسل بالعملة الأساسية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      referenceNo?: string | null;
      idempotencyKey?: string | null;
    }) =>
      request<{ ok: boolean; journalEntryId: string }>("expenses/post", {
        method: "POST",
        body: JSON.stringify(
          await withBaseCurrency((b) => (dto.payNow ? fillExpensePaymentCurrency(dto, b) : dto)),
        ),
      }),

    recordExpensePayment: async (dto: {
      entryId: string;
      amount: number;
      paymentMethod: string;
      paymentDate?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      accountLabel?: string | null;
      /** عملة السداد وسعره (الفارغ يُرسل بالعملة الأساسية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      referenceNo?: string | null;
      note?: string | null;
      idempotencyKey?: string | null;
    }) =>
      request<{ ok: boolean; paymentId: string }>("expenses/payments", {
        method: "POST",
        body: JSON.stringify(await withBaseCurrency((b) => fillExpensePaymentCurrency(dto, b))),
      }),

    reverseExpensePayment: (dto: { paymentId: string; reason?: string | null }) =>
      request<{ ok: boolean }>("expenses/payments/reverse", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    updateExpense: (dto: any) =>
      request<{ ok: boolean; entryId: string; totalAmount: number; version: number }>(
        "expenses/update",
        { method: "POST", body: JSON.stringify(dto) },
      ),

    closeExpense: (dto: { entryId: string }) =>
      request<{ ok: boolean; entryId: string; status: string }>("expenses/close", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    cancelExpense: (dto: { entryId: string; reason: string; expectedVersion?: number | null }) =>
      request<{ ok: boolean; entryId: string; status: string; version: number }>(
        "expenses/cancel",
        { method: "POST", body: JSON.stringify(dto) },
      ),

    reverseExpense: (dto: { entryId: string; reason?: string | null }) =>
      request<{ ok: boolean; entryId: string; status: string }>("expenses/reverse", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Production Domain
  production: {
    createAndPostOrder: (dto: {
      warehouseId: string;
      costCenterId?: string | null;
      productionDate?: string | null;
      notes?: string | null;
      materials: Array<{
        product_id: string;
        quantity: number;
        uom_id?: string | null;
        batch_id?: string | null;
        allocation_target_product_ids?: string[] | null;
      }>;
      outputs: Array<{
        product_id: string;
        quantity: number;
        uom_id?: string | null;
        allocation_value_per_base?: number | null;
        batch_number?: string | null;
        expiry_date?: string | null;
      }>;
      expenses?: Array<{
        expense_line_id: string;
        amount: number;
        basis: string;
        note?: string | null;
      }>;
      directCosts?: Array<{
        category_id: string;
        amount: number;
        description?: string | null;
        basis?: string | null;
        payment_method?: string | null;
        payment_method_id?: string | null;
        cashbox_id?: string | null;
        bank_account_id?: string | null;
        account_id?: string | null;
        note?: string | null;
      }>;
      losses?: Array<{
        loss_type: "NORMAL" | "ABNORMAL";
        quantity: number;
        uom_id?: string | null;
        reason: string;
        product_id?: string | null;
        mass_kg?: number | null;
      }>;
      recoveries?: Array<{
        product_id: string;
        quantity: number;
        uom_id?: string | null;
        unit_value: number;
      }>;
    }) =>
      request<{ ok: true; orderId: string; orderNumber: string; totalCost: number }>(
        "production/orders",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    getCostSources: () =>
      request<
        Array<{
          expense_line_id: string;
          expense_entry_id: string;
          reference: string;
          expense_date: string;
          description: string;
          category_name: string;
          cost_center_id: string | null;
          account_code: string;
          net_amount: number;
          allocated_amount: number;
          available_amount: number;
        }>
      >("production/cost-sources"),

    getOrderCostDetail: (orderId: string) =>
      request<Record<string, unknown>>(`production/orders/${orderId}/cost-detail`),

    getEditContext: (orderId: string) =>
      request<{
        order: {
          id: string;
          order_number: string;
          status: string;
          warehouse_id: string;
          cost_center_id: string | null;
          production_date: string;
          material_cost: string;
          conversion_cost: string;
          total_cost: string;
          output_cost: string;
          abnormal_loss_cost: string;
          notes: string | null;
          completed_at: string | null;
          created_at: string | null;
          revision_count: number;
          last_edited_at: string | null;
          last_edited_by: string | null;
          last_edit_reason: string | null;
        };
        materials: Array<{
          id: string;
          product_id: string;
          product_name: string | null;
          entered_quantity: string;
          uom_id: string | null;
          base_uom_id: string | null;
          uom_conversion_factor: string;
          base_quantity: string;
          mass_kg: string | null;
          unit_cost: string;
          total_cost: string;
          inventory_account_code: string;
          stock_movement_id: string | null;
          allocation_target_product_ids?: string[] | null;
          batches: Array<{
            batch_id: string;
            batch_number: string;
            expiry_date: string | null;
            current_quantity: number;
            base_quantity: number;
          }>;
        }>;
        outputs: Array<{
          id: string;
          product_id: string;
          product_name: string | null;
          item_class: string | null;
          entered_quantity: string;
          uom_id: string | null;
          base_uom_id: string | null;
          uom_conversion_factor: string;
          base_quantity: string;
          mass_kg: string | null;
          allocation_value_per_base: string;
          allocated_cost: string;
          actual_stock_cost: string;
          unit_cost: string;
          inventory_account_code: string;
          batch_id: string | null;
          batch_number: string | null;
          expiry_date: string | null;
          stock_movement_id: string | null;
          output_role?: "PRODUCT" | "RECOVERY";
          recovery_source_product_id?: string | null;
        }>;
        allocations: Array<{
          id: string;
          expense_line_id: string;
          expense_entry_id: string;
          category_id: string | null;
          category_name: string | null;
          reference: string | null;
          expense_date: string | null;
          account_code: string;
          account_name_ar: string | null;
          description: string | null;
          net_amount: string;
          available_amount: string;
          amount: string;
          allocation_basis: string;
          note: string | null;
          journal_entry_id: string | null;
          is_direct_cost: boolean;
          vessel_account_code: string | null;
          cashbox_id: string | null;
          bank_account_id: string | null;
          payment_method_id: string | null;
          payment_method: string | null;
        }>;
        losses: Array<{
          id: string;
          loss_type: "NORMAL" | "ABNORMAL";
          quantity: string;
          uom_id: string | null;
          uom: string | null;
          mass_kg: string;
          reason: string;
        }>;
        canEdit: boolean;
        blockers: string[];
        revisions: Array<Record<string, unknown>>;
      }>(`production/orders/${orderId}/edit-context`),

    getRevisions: (orderId: string) =>
      request<Array<Record<string, unknown>>>(`production/orders/${orderId}/revisions`),

    updateOrder: (
      orderId: string,
      dto: {
        warehouseId: string;
        costCenterId?: string | null;
        productionDate?: string | null;
        notes?: string | null;
        editReason: string;
        expectedRevision?: number;
        materials: Array<{
          product_id: string;
          quantity: number;
          uom_id?: string | null;
          batch_id?: string | null;
          allocation_target_product_ids?: string[] | null;
        }>;
        outputs: Array<{
          product_id: string;
          quantity: number;
          uom_id?: string | null;
          allocation_value_per_base?: number | null;
          batch_number?: string | null;
          expiry_date?: string | null;
        }>;
        expenses?: Array<{
          expense_line_id: string;
          amount: number;
          basis: string;
          note?: string | null;
        }>;
        directCosts?: Array<{
          category_id: string;
          amount: number;
          description?: string | null;
          basis?: string | null;
          payment_method?: string | null;
          payment_method_id?: string | null;
          cashbox_id?: string | null;
          bank_account_id?: string | null;
          account_id?: string | null;
          note?: string | null;
        }>;
        losses?: Array<{
          loss_type: "NORMAL" | "ABNORMAL";
          quantity: number;
          uom_id?: string | null;
          reason: string;
          product_id?: string | null;
          mass_kg?: number | null;
        }>;
        recoveries?: Array<{
          product_id: string;
          quantity: number;
          uom_id?: string | null;
          unit_value: number;
        }>;
      },
    ) =>
      request<{
        ok: true;
        orderId: string;
        orderNumber: string;
        revisionNumber: number;
        totalCost: number;
        materialCost: number;
        conversionCost: number;
        outputCost: number;
        reversedJournalEntryId: string | null;
        newJournalEntryId: string | null;
        reversedJournalEntryIds: string[];
        newJournalEntryIds: string[];
      }>(`production/orders/${orderId}`, {
        method: "PUT",
        body: JSON.stringify(dto),
      }),

    /* B2: التصنيع الذكي — يستبدل RPC المحذوف smart_manufacture */
    smartManufacture: (dto: {
      warehouseId: string;
      grainItemId: string;
      grainQty: number;
      grainUomId?: string | null;
      outputs: Array<{ item_id: string; qty: number; uom_id?: string | null }>;
      notes?: string | null;
    }) =>
      request<{ ok: boolean; ref: string }>("production/smart-manufacture", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Milling Domain
  milling: {
    custodyIntake: (dto: {
      customerId: string;
      warehouseId: string;
      itemId: string;
      bags?: number;
      kg: number;
      notes?: string | null;
    }) =>
      request<{ ok: true; entryId: string; receiptNumber: string }>("milling/custody/intake", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    custodyMilling: (dto: {
      customerId: string;
      warehouseId: string;
      grainItemId: string;
      outputItemId: string;
      bagsIn?: number;
      kgIn: number;
      bagsOut?: number;
      kgOut: number;
      dieselProductId?: string | null;
      dieselQuantity?: number;
      directLaborCost?: number;
      notes?: string | null;
      requestId?: string;
    }) =>
      request<{ ok: boolean; referenceNumber: string; dieselCost: number; laborCost: number }>(
        "milling/custody/process",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    custodyDelivery: (dto: {
      customerId: string;
      warehouseId: string;
      itemId: string;
      bags?: number;
      kg: number;
      notes?: string | null;
    }) =>
      request<{ ok: true; entryId: string; deliveryNumber: string }>("milling/custody/delivery", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    custodyDeliveryBatch: (dto: {
      customerId: string;
      warehouseId: string;
      lines: Array<{ itemId: string; bags: number; kg: number }>;
      notes?: string | null;
      documentDate?: string | null;
    }) =>
      request<{ ok: true; deliveryNumber: string }>("milling/custody/delivery-multi", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    /* â”€â”€ B1: نقاط النهاية الجديدة للعمليات متعددة الأصناف والمستندات ── */

    custodyIntakeMulti: (dto: {
      customerId: string;
      warehouseId: string;
      lines: Array<{ itemId: string; bags: number; kg: number }>;
      notes?: string | null;
    }) =>
      request<{ ok: true; receiptNumber: string; entryIds: string[] }>(
        "milling/custody/intake-multi",
        { method: "POST", body: JSON.stringify(dto) },
      ),

    custodyMillingMulti: (dto: {
      customerId: string;
      warehouseId: string;
      grains: Array<{ itemId: string; bags: number; kg: number }>;
      outputs: Array<{ itemId: string; bags: number; kg: number }>;
      dieselProductId?: string | null;
      dieselQuantity?: number;
      directLaborCost?: number;
      requestId?: string;
      notes?: string | null;
      documentDate?: string | null;
      packaging?: Array<{
        productId: string;
        quantity: number;
        billing: "BILLED" | "INCLUDED";
        unitPrice: number;
      }>;
      bagExchange?: { productId: string; quantity: number; unitValue: number } | null;
      fee?: {
        serviceItemId: string;
        billingBasis: "PER_BAG" | "PER_KG";
        feePerUnit: number;
        discount?: number;
        paymentMethod: string;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        paymentMethodId?: string | null;
        paymentReference?: string | null;
        paid?: number;
        paymentSplits?: Array<Record<string, unknown>> | null;
      } | null;
    }) =>
      request<{
        ok: boolean;
        referenceNumber: string;
        dieselCost: number;
        laborCost: number;
        invoiceId?: string | null;
        invoiceNumber?: string | null;
        feeQuantity?: number;
        prepaidApplied?: number;
        total?: number;
        paid?: number;
        advanceApplied?: number;
        remaining?: number;
      }>("milling/custody/milling-multi", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    documentDelivery: (dto: {
      documentId: string;
      lines: Array<{ itemId: string; bags: number; kg: number }>;
      notes?: string | null;
    }) =>
      request<{ ok: boolean; deliveryNumber: string }>("milling/documents/delivery", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    custodyAdjustment: (dto: {
      customerId: string;
      warehouseId: string;
      itemId: string;
      bagsDelta: number;
      kgDelta: number;
      reason: string;
    }) =>
      request<{ ok: boolean; entryId: string }>("milling/custody/adjustment", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    linkDocumentInvoice: (dto: { documentId: string; invoiceId: string }) =>
      request<{ ok: boolean }>("milling/documents/link-invoice", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    documentProcess: (dto: {
      documentId: string;
      grainItemId: string;
      bagsOut?: number;
      kgOut?: number;
      outputs: Array<{ itemId: string; bags: number; kg: number }>;
      dieselProductId?: string | null;
      dieselQuantity?: number;
      directLaborCost?: number;
      notes?: string | null;
      requestId?: string;
    }) =>
      request<{ ok: boolean; referenceNumber: string; dieselCost: number; laborCost: number }>(
        "milling/documents/process",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),

    createServiceDocument: (dto: {
      customerId: string;
      warehouseId: string;
      grains: Array<{ itemId: string; bags: number; kg: number }>;
      serviceItemId: string | null;
      serviceTotal: number;
      discount?: number;
      paymentMethod: string;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentMethodId?: string | null;
      paymentReference?: string | null;
      paid: number;
      paymentSplits?: Array<{
        method: string;
        amount: number;
        payment_method_id?: string | null;
        paymentMethodId?: string | null;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        reference?: string | null;
      }> | null;
      notes?: string | null;
      billingBasis: "PER_BAG" | "PER_KG";
      feeQuantity: number;
      documentDate?: string | null;
    }) =>
      request<{
        ok: true;
        documentId: string;
        documentNumber: string;
        invoiceId: string | null;
        invoiceNumber: string | null;
        total?: number;
        paid?: number;
        advanceApplied?: number;
        remaining?: number;
      }>("milling/documents/service", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    getIntakeEditContext: (id: string) =>
      request<{
        document: {
          id: string;
          document_number: string;
          customer_id: string;
          warehouse_id: string;
          sales_invoice_id: string;
          status: string;
          received_at: string;
          created_at: string;
          billing_basis: string | null;
          fee_per_unit: string | null;
          fee_quantity: string | null;
          revision_count: number;
          last_edited_at: string | null;
          last_edited_by: string | null;
          last_edit_reason: string | null;
          customer_name: string | null;
          customer_phone: string | null;
          warehouse_name: string | null;
        };
        invoice: Record<string, any> | null;
        grains: Array<{
          id: string;
          item_id: string;
          doc_number: string | null;
          bags_in: string;
          kg_in: string;
          notes: string | null;
          created_at: string;
          item_name: string | null;
          sku: string | null;
          package_weight_kg: string | null;
        }>;
        invoiceItems: Array<Record<string, any>>;
        paymentSplits: Array<Record<string, any>>;
        editMode: "full" | "fee_only" | "blocked";
        blockers: string[];
        custodyLockedReasons: string[];
        invoiceNetLedgerDebit: number;
        revisions: Array<Record<string, any>>;
      }>(`milling/documents/service/${encodeURIComponent(id)}/edit-context`),

    getIntakeRevisions: (id: string) =>
      request<Array<Record<string, any>>>(
        `milling/documents/service/${encodeURIComponent(id)}/revisions`,
      ),

    updateIntake: (
      id: string,
      dto: {
        customerId: string;
        warehouseId: string;
        grains: Array<{ itemId: string; bags: number; kg: number }>;
        serviceItemId: string | null;
        serviceTotal: number;
        discount?: number;
        paymentMethod: string;
        cashboxId?: string | null;
        bankAccountId?: string | null;
        paymentMethodId?: string | null;
        paymentReference?: string | null;
        paid: number;
        paymentSplits?: Array<{
          method: string;
          amount: number;
          payment_method_id?: string | null;
          paymentMethodId?: string | null;
          cashboxId?: string | null;
          bankAccountId?: string | null;
          reference?: string | null;
        }> | null;
        notes?: string | null;
        billingBasis: "PER_BAG" | "PER_KG";
        feeQuantity: number;
        documentDate?: string | null;
        editReason: string;
        expectedRevision?: number;
      },
    ) =>
      request<{
        ok: true;
        documentId: string;
        documentNumber: string;
        invoiceId: string;
        invoiceNumber: string;
        revisionNumber: number;
        total: number;
        paid: number;
        advanceApplied: number;
        remaining: number;
        reversedJournalEntryId: string | null;
        newJournalEntryId: string | null;
      }>(`milling/documents/service/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(dto),
      }),

    getDeliveryEditContext: (idOrDocNumber: string) =>
      request<{
        voucher: {
          id: string;
          document_number: string;
          customer_id: string;
          customer_name: string | null;
          warehouse_id: string;
          warehouse_name: string | null;
          milling_document_id: string | null;
          created_at: string;
          notes: string | null;
          revision_count: number;
          last_edited_at: string | null;
          last_edit_reason: string | null;
        };
        lines: Array<{
          id: string;
          item_id: string;
          item_name: string | null;
          item_sku: string | null;
          item_class: string | null;
          bags: number;
          kg: number;
          notes: string | null;
        }>;
        blockers: string[];
        revisions: Array<Record<string, any>>;
      }>(`milling/custody/delivery/${encodeURIComponent(idOrDocNumber)}/edit-context`),

    getDeliveryRevisions: (idOrDocNumber: string) =>
      request<Array<Record<string, any>>>(
        `milling/custody/delivery/${encodeURIComponent(idOrDocNumber)}/revisions`,
      ),

    updateDelivery: (
      idOrDocNumber: string,
      dto: {
        customerId: string;
        warehouseId: string;
        lines: Array<{ itemId: string; bags: number; kg: number }>;
        notes?: string | null;
        documentDate?: string | null;
        editReason: string;
        expectedRevision?: number;
      },
    ) =>
      request<{
        ok: true;
        documentId: string;
        deliveryNumber: string;
        revisionNumber: number;
        totalBags: number;
        totalKg: number;
      }>(`milling/custody/delivery/${encodeURIComponent(idOrDocNumber)}`, {
        method: "PATCH",
        body: JSON.stringify(dto),
      }),

    getOperationEditContext: (operationNumber: string) =>
      request<{
        operationId: string;
        operationNumber: string;
        customerId: string | null;
        warehouseId: string;
        millingDocumentId: string | null;
        dieselProductId: string | null;
        dieselQuantity: number;
        dieselTotalCost: number;
        directLaborCost: number;
        packaging?: Array<{
          productId: string;
          productName: string;
          direction: "ISSUED" | "RECEIVED";
          billing: "BILLED" | "INCLUDED" | "EXCHANGE";
          quantity: number;
          unitCost: number;
          totalCost: number;
          unitPrice: number;
          lineTotal: number;
        }>;
        notes: string | null;
        createdAt: string;
        revisionCount: number;
        reversedAt: string | null;
        grains: Array<{ id: string; itemId: string; itemName: string; bags: number; kg: number }>;
        outputs: Array<{ id: string; itemId: string; itemName: string; bags: number; kg: number }>;
        blockers: string[];
        /** فاتورة أجور العملية — تُعدَّل في مكانها بالكمية الجديدة عند حفظ التعديل. */
        feeInvoice?: {
          invoiceId: string | null;
          invoiceNumber: string | null;
          billingBasis: string;
          feePerUnit: number;
          feeQuantity: number;
          discount: number;
          total: number;
        } | null;
      }>(`milling/operations/${encodeURIComponent(operationNumber)}/edit-context`),

    getOperationRevisions: (operationNumber: string) =>
      request<Array<Record<string, any>>>(
        `milling/operations/${encodeURIComponent(operationNumber)}/revisions`,
      ),

    updateOperation: (
      operationNumber: string,
      dto: {
        grains: Array<{ itemId: string; bags: number; kg: number }>;
        outputs: Array<{ itemId: string; bags: number; kg: number }>;
        dieselProductId: string;
        dieselQuantity: number;
        directLaborCost?: number;
        packaging?: Array<{
          productId: string;
          quantity: number;
          billing: "BILLED" | "INCLUDED";
          unitPrice: number;
        }>;
        notes?: string | null;
        editReason: string;
        expectedRevision?: number;
      },
    ) =>
      request<{
        ok: true;
        operationNumber: string;
        revisionNumber: number;
        dieselCost: number;
        laborCost: number;
      }>(`milling/operations/${encodeURIComponent(operationNumber)}`, {
        method: "PATCH",
        body: JSON.stringify(dto),
      }),

    reverseOperation: (dto: { operationNumber: string; reason: string }) =>
      request<{
        ok: boolean;
        operationNumber: string;
        fuelRestocked: number;
        laborReversed: number;
        grainsReturnedKg: number;
        outputsWithdrawnKg: number;
      }>("milling/operations/reverse", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },

  // Reports Domain
  reports: {
    getChartOfAccountsTree: () =>
      request<{ ok: true; tree: unknown[] }>("reports/chart-of-accounts-tree"),

    getSupplierStatement: (dto: {
      supplierId: string;
      startDate?: string | null;
      endDate?: string | null;
    }) =>
      request<{ ok: true; statement: unknown[] }>("reports/supplier-statement", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    getBackupStatus: () => request<{ ok: true; status: any }>("reports/backup-status"),

    getFxGainLoss: (query?: { from?: string | null; to?: string | null }) => {
      const qs = new URLSearchParams();
      if (query?.from) qs.set("from", query.from);
      if (query?.to) qs.set("to", query.to);
      const q = qs.toString();
      return request<{
        ok: true;
        lines: Array<{
          entryId: string;
          entryNumber: string;
          entryDate: string;
          accountCode: string;
          accountNameAr: string;
          debit: number;
          credit: number;
          memo: string | null;
          sourceType: string | null;
          partnerType: string | null;
          partnerId: string | null;
        }>;
        totals: { totalGain: number; totalLoss: number; net: number };
      }>(`reports/fx-gain-loss${q ? `?${q}` : ""}`);
    },

    getFinancialReconciliation: () =>
      request<{
        ok: true;
        reconciliation: {
          generatedAt: string;
          overallStatus: "matched" | "attention_required";
          mismatchCount: number;
          parties: {
            receivables: {
              accountCode: string;
              subledgerTableBalance: number;
              ledgerEntriesBalance: number;
              glBalance: number;
              deltaSubledgerVsGl: number;
              deltaLedgerVsGl: number;
              deltaSubledgerVsLedger: number;
              status: "matched" | "mismatch";
            };
            payables: {
              accountCode: string;
              subledgerTableBalance: number;
              ledgerEntriesBalance: number;
              glBalance: number;
              deltaSubledgerVsGl: number;
              deltaLedgerVsGl: number;
              deltaSubledgerVsLedger: number;
              status: "matched" | "mismatch";
            };
          };
          inventory: {
            totalLayersValue: number;
            totalGlValue: number;
            totalDelta: number;
            status: "matched" | "mismatch";
            accounts: Array<{
              accountCode: string;
              accountNameAr: string;
              layersValue: number;
              glBalance: number;
              delta: number;
              status: "matched" | "mismatch";
            }>;
          };
          treasury: {
            status: "healthy" | "warning";
            vessels: Array<{
              kind: "cashbox" | "bank";
              id: string;
              code: string;
              nameAr: string;
              isActive: boolean;
              isDefault: boolean;
              accountId: string | null;
              accountCode: string | null;
              accountNameAr: string | null;
              accountActive: boolean;
              accountPostable: boolean;
              sharedByCount: number;
              glBalance: number;
              issueFlags: string[];
              status: "healthy" | "warning";
            }>;
          };
        };
      }>("reports/financial-reconciliation"),
  },

  // HR Domain — الموارد البشرية
  hr: {
    listDepartments: () => request<{ ok: true; departments: HrDepartment[] }>("hr/departments"),
    saveDepartment: (dto: Partial<HrDepartment> & { name_ar: string }) =>
      request<{ ok: true; id: string }>("hr/departments", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteDepartment: (id: string) =>
      request<{ ok: true }>(`hr/departments/${id}`, { method: "DELETE" }),

    listPositions: () => request<{ ok: true; positions: HrPosition[] }>("hr/positions"),
    savePosition: (dto: Partial<HrPosition> & { title_ar: string }) =>
      request<{ ok: true; id: string }>("hr/positions", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deletePosition: (id: string) =>
      request<{ ok: true }>(`hr/positions/${id}`, { method: "DELETE" }),

    getSettings: () => request<{ ok: true; settings: HrSettings }>("hr/settings"),
    updateSettings: (dto: Partial<HrSettings>) =>
      request<{ ok: true; settings: HrSettings }>("hr/settings", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    listGrants: () => request<{ ok: true; grants: HrGrant[] }>("hr/grants"),
    grantCapability: (dto: { user_id: string; capability: HrCapability }) =>
      request<{ ok: true }>("hr/grants", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    revokeCapability: (dto: { user_id: string; capability: HrCapability }) =>
      request<{ ok: true }>("hr/grants/revoke", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    /* ---------------------------- الموظفون ---------------------------- */
    listEmployees: (filters: HrEmployeeListFilters = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; employees: HrEmployee[]; canViewSalary: boolean }>(
        `hr/employees${suffix}`,
      );
    },
    getEmployee: (id: string) =>
      request<{
        ok: true;
        employee: HrEmployee;
        contracts: HrContract[];
        components: HrEmployeeComponent[];
        canViewSalary: boolean;
      }>(`hr/employees/${id}`),
    saveEmployee: (dto: Partial<HrEmployee> & { full_name_ar: string; hire_date: string }) =>
      request<{ ok: true; id: string }>("hr/employees", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    listContracts: (employeeId: string) =>
      request<{ ok: true; contracts: HrContract[]; canViewSalary: boolean }>(
        `hr/employees/${employeeId}/contracts`,
      ),
    saveContract: (dto: Partial<HrContract> & { employee_id: string; start_date: string }) =>
      request<{ ok: true; id: string }>("hr/contracts", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    listComponents: () => request<{ ok: true; components: HrSalaryComponent[] }>("hr/components"),
    saveComponent: (dto: Partial<HrSalaryComponent> & { code: string; name_ar: string }) =>
      request<{ ok: true; id: string }>("hr/components", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteComponent: (id: string) =>
      request<{ ok: true }>(`hr/components/${id}`, { method: "DELETE" }),

    listEmployeeComponents: (employeeId: string) =>
      request<{ ok: true; components: HrEmployeeComponent[]; canViewSalary: boolean }>(
        `hr/employees/${employeeId}/components`,
      ),
    assignComponent: (dto: {
      employee_id: string;
      component_id: string;
      amount?: number | null;
      rate?: number | null;
      effective_from: string;
      effective_to?: string | null;
      notes?: string | null;
    }) =>
      request<{ ok: true; id: string }>("hr/employee-components", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    removeEmployeeComponent: (id: string) =>
      request<{ ok: true }>(`hr/employee-components/${id}`, { method: "DELETE" }),

    /* ------------------------ الورديات والعطلات ------------------------ */
    listShifts: () => request<{ ok: true; shifts: HrShift[] }>("hr/shifts"),
    saveShift: (dto: Partial<HrShift> & { code: string; name_ar: string }) =>
      request<{ ok: true; id: string }>("hr/shifts", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteShift: (id: string) => request<{ ok: true }>(`hr/shifts/${id}`, { method: "DELETE" }),

    listShiftAssignments: (
      filters: { employee_id?: string; shift_id?: string; active_on?: string } = {},
    ) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; assignments: HrShiftAssignment[] }>(
        `hr/shift-assignments${suffix}`,
      );
    },
    assignShift: (dto: {
      employee_id: string;
      shift_id: string;
      effective_from: string;
      effective_to?: string | null;
      notes?: string | null;
    }) =>
      request<{ ok: true; id: string }>("hr/shift-assignments", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteShiftAssignment: (id: string) =>
      request<{ ok: true }>(`hr/shift-assignments/${id}`, { method: "DELETE" }),

    listHolidays: (year?: number) =>
      request<{ ok: true; holidays: HrHoliday[] }>(`hr/holidays${year ? `?year=${year}` : ""}`),
    saveHoliday: (dto: Partial<HrHoliday> & { holiday_date: string; name_ar: string }) =>
      request<{ ok: true; id: string }>("hr/holidays", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteHoliday: (id: string) => request<{ ok: true }>(`hr/holidays/${id}`, { method: "DELETE" }),

    /* ------------------------------ الحضور ------------------------------ */
    listAttendance: (filters: HrAttendanceFilters) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      return request<{ ok: true; days: HrAttendanceDay[] }>(`hr/attendance?${qs.toString()}`);
    },
    saveAttendance: (rows: HrAttendanceInput[]) =>
      request<{ ok: true; affected: number }>("hr/attendance", {
        method: "POST",
        body: JSON.stringify({ rows }),
      }),
    importAttendance: (rows: HrAttendanceImportRow[]) =>
      request<{
        ok: true;
        total: number;
        imported: number;
        failed: number;
        errors: Array<{
          row: number;
          employee_code: string;
          work_date: string;
          reason: string;
        }>;
      }>("hr/attendance/import", {
        method: "POST",
        body: JSON.stringify({ rows }),
      }),

    /* --------------------------- الوقت الإضافي --------------------------- */
    listOvertime: (filters: { from?: string; to?: string; status?: string } = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; requests: HrOvertimeRequest[] }>(`hr/overtime${suffix}`);
    },
    saveOvertime: (dto: {
      id?: string;
      employee_id: string;
      work_date: string;
      minutes: number;
      multiplier: number;
      reason?: string | null;
      submit?: boolean;
    }) =>
      request<{ ok: true; id: string }>("hr/overtime", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    decideOvertime: (dto: { id: string; approve: boolean; reason?: string | null }) =>
      request<{ ok: true }>("hr/overtime/decide", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteOvertime: (id: string) =>
      request<{ ok: true }>(`hr/overtime/${id}`, { method: "DELETE" }),

    /* ------------------------------ الإجازات ------------------------------ */
    listLeaveTypes: () => request<{ ok: true; types: HrLeaveType[] }>("hr/leave-types"),
    saveLeaveType: (dto: Partial<HrLeaveType> & { code: string; name_ar: string }) =>
      request<{ ok: true; id: string }>("hr/leave-types", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteLeaveType: (id: string) =>
      request<{ ok: true }>(`hr/leave-types/${id}`, { method: "DELETE" }),

    listLeaveBalances: (
      filters: { year?: number; employee_id?: string; leave_type_id?: string } = {},
    ) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; balances: HrLeaveBalance[] }>(`hr/leaves/balances${suffix}`);
    },
    saveLeaveBalance: (dto: {
      employee_id: string;
      leave_type_id: string;
      year: number;
      entitled_days: number;
      carried_forward: number;
      notes?: string | null;
    }) =>
      request<{ ok: true; id: string }>("hr/leaves/balances", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    runLeaveAccrual: (dto: { period: string; employee_id?: string }) =>
      request<{ ok: true; inserted: number }>("hr/leaves/accrual", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    listLeaves: (filters: HrLeaveRequestFilters = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; requests: HrLeaveRequest[] }>(`hr/leaves${suffix}`);
    },
    saveLeave: (dto: {
      id?: string;
      employee_id: string;
      leave_type_id: string;
      start_date: string;
      end_date: string;
      days?: number;
      reason?: string | null;
      submit?: boolean;
    }) =>
      request<{ ok: true; id: string; days: number }>("hr/leaves", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    decideLeave: (dto: { id: string; approve: boolean; reason?: string | null }) =>
      request<{ ok: true }>("hr/leaves/decide", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    cancelLeave: (dto: { id: string; reason?: string | null }) =>
      request<{ ok: true }>("hr/leaves/cancel", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteLeave: (id: string) => request<{ ok: true }>(`hr/leaves/${id}`, { method: "DELETE" }),

    /* ------------------------------ الرواتب ------------------------------ */
    listPayrollPeriods: () =>
      request<{ ok: true; periods: HrPayrollPeriod[] }>("hr/payroll/periods"),
    savePayrollPeriod: (dto: {
      id?: string;
      year: number;
      month: number;
      start_date: string;
      end_date: string;
      pay_date?: string | null;
      notes?: string | null;
    }) =>
      request<{ ok: true; id: string }>("hr/payroll/periods", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    setPayrollPeriodStatus: (dto: { id: string; status: "OPEN" | "CLOSED" }) =>
      request<{ ok: true }>("hr/payroll/periods/status", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    listPayrollRuns: (filters: { status?: string; period_id?: string } = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; runs: HrPayrollRun[] }>(`hr/payroll/runs${suffix}`);
    },
    getPayrollRun: (id: string) =>
      request<{ ok: true; run: HrPayrollRun; lines: HrPayrollLine[] }>(`hr/payroll/runs/${id}`),
    getPayrollLine: (lineId: string) =>
      request<{ ok: true; components: HrPayrollLineComponent[] }>(`hr/payroll/lines/${lineId}`),
    getPayrollPayslips: (runId: string) =>
      request<{ ok: true; run: HrPayrollRun; payslips: HrPayslip[] }>(
        `hr/payroll/runs/${runId}/payslips`,
      ),
    createPayrollRun: (dto: {
      period_id: string;
      notes?: string | null;
      /** H-6: عملة التشغيلة (اختياري) — فارغة = العملة الأساسية. */
      currency_code?: string | null;
    }) =>
      request<{ ok: true; id: string; runNumber: string; workingDays: number }>("hr/payroll/runs", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    calculatePayrollRun: (id: string) =>
      request<{
        ok: true;
        totals: {
          employeeCount: number;
          totalEarnings: number;
          totalDeductions: number;
          totalEmployerContributions: number;
          totalNet: number;
        };
        exceptions: HrPayrollException[];
      }>(`hr/payroll/runs/${id}/calculate`, { method: "POST" }),
    reviewPayrollRun: (id: string) =>
      request<{ ok: true }>(`hr/payroll/runs/${id}/review`, { method: "POST" }),
    approvePayrollRun: (id: string) =>
      request<{ ok: true }>(`hr/payroll/runs/${id}/approve`, { method: "POST" }),
    cancelPayrollRun: (id: string, reason: string) =>
      request<{ ok: true }>(`hr/payroll/runs/${id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),

    listPayrollAdjustments: () =>
      request<{ ok: true; adjustments: HrPayrollAdjustment[] }>("hr/payroll/adjustments"),
    savePayrollAdjustment: (dto: {
      id?: string;
      employee_id: string;
      component_id?: string;
      kind?: "BONUS" | "DEDUCTION";
      run_id?: string | null;
      amount: number;
      reason: string;
      entry_date?: string;
    }) =>
      request<{ ok: true; id: string; adjustmentNumber?: string | null }>(
        "hr/payroll/adjustments",
        {
          method: "POST",
          body: JSON.stringify(dto),
        },
      ),
    deletePayrollAdjustment: (id: string) =>
      request<{ ok: true }>(`hr/payroll/adjustments/${id}`, { method: "DELETE" }),

    /* ------------------------ محاسبة الرواتب (المرحلة 6) ------------------------ */

    getPayrollJournal: (runId: string) =>
      request<{ ok: true } & HrPayrollJournalResponse>(`hr/payroll/runs/${runId}/journal`),
    postPayrollRun: (id: string, dto: { entry_date?: string | null } = {}) =>
      request<HrPostPayrollRunResult>(`hr/payroll/runs/${id}/post`, {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    reversePayrollRun: (id: string, dto: { reason: string; reversal_date?: string | null }) =>
      request<HrReversePayrollRunResult>(`hr/payroll/runs/${id}/reverse`, {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    listLedgerMappings: () =>
      request<{ ok: true; mappings: HrLedgerMapping[]; accounts: HrPostableAccount[] }>(
        "hr/ledger-mappings",
      ),
    saveLedgerMapping: (dto: { role: string; account_code: string }) =>
      request<{ ok: true }>("hr/ledger-mappings", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    /* ------------------------ المرحلة 7: القروض ------------------------ */
    listLoans: (filters: { status?: string; employee_id?: string } = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; loans: HrLoan[] }>(`hr/loans${suffix}`);
    },
    getLoan: (id: string) =>
      request<{ ok: true; loan: HrLoan; installments: HrLoanInstallment[] }>(`hr/loans/${id}`),
    createLoan: (dto: {
      employee_id: string;
      kind: string;
      principal: number;
      installments_count: number;
      installment_amount: number;
      start_period_id?: string | null;
      reason?: string | null;
      notes?: string | null;
      /** نوع سند الترقيم: سحب من الراتب أو صرف راتب (ترقيم شهري مستقل). */
      voucher_kind?: "advance" | "salary_payment";
      /** تاريخ السند — يحدد شهر/سنة الرقم. */
      document_date?: string | null;
    }) =>
      request<{ ok: true; id: string; loanNumber: string }>("hr/loans", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    disburseLoan: (dto: {
      id: string;
      payment_account_code: string;
      entry_date?: string | null;
      reference?: string | null;
    }) =>
      request<{ ok: true; journalEntryId: string; entryNumber?: string }>("hr/loans/disburse", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    cancelLoan: (id: string, reason?: string) =>
      request<{ ok: true }>("hr/loans/cancel", {
        method: "POST",
        body: JSON.stringify({ id, reason }),
      }),

    /* ------------------------ المرحلة 7: الدفع (P-02) ------------------------ */
    getPaymentsSummary: (runId: string) =>
      request<{ ok: true } & HrPaymentsSummary>(`hr/payroll/runs/${runId}/payments`),
    payRun: (dto: {
      run_id: string;
      employee_ids?: string[];
      amount?: number;
      payment_method: string;
      payment_date?: string;
      cashbox_id?: string | null;
      bank_account_id?: string | null;
      payment_method_id?: string | null;
      reference?: string | null;
      notes?: string | null;
      idempotency_key?: string;
    }) =>
      request<{
        ok: true;
        paymentId: string;
        paymentNumber?: string;
        journalEntryId?: string;
        entryNumber?: string;
        total?: number;
        paidTotal?: number;
        outstanding?: number;
        fullyPaid?: boolean;
      }>("hr/payroll/pay", { method: "POST", body: JSON.stringify(dto) }),

    /* ------------------------ المرحلة 7: الإنهاء ------------------------ */
    listTerminations: (filters: { status?: string; employee_id?: string } = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; terminations: HrTermination[] }>(`hr/terminations${suffix}`);
    },
    getTermination: (id: string) =>
      request<{ ok: true; termination: HrTermination }>(`hr/terminations/${id}`),
    previewTermination: (employeeId: string, lastWorkingDay: string) =>
      request<{ ok: true } & HrTerminationPreview>(
        `hr/terminations/preview?employee_id=${encodeURIComponent(employeeId)}&last_working_day=${encodeURIComponent(lastWorkingDay)}`,
      ),
    createTermination: (dto: {
      employee_id: string;
      termination_type: string;
      last_working_day: string;
      reason?: string | null;
      other_amount?: number;
      notes?: string | null;
    }) =>
      request<{ ok: true; id: string; terminationNumber: string }>("hr/terminations", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    approveTermination: (id: string) =>
      request<{ ok: true }>("hr/terminations/approve", {
        method: "POST",
        body: JSON.stringify({ id }),
      }),
    settleTermination: (dto: {
      id: string;
      paid_amount?: number;
      payment_account_code?: string;
      entry_date?: string | null;
    }) =>
      request<{ ok: true; settlementEntryId: string; paymentEntryId?: string }>(
        "hr/terminations/settle",
        { method: "POST", body: JSON.stringify(dto) },
      ),
    cancelTermination: (id: string, reason?: string) =>
      request<{ ok: true }>("hr/terminations/cancel", {
        method: "POST",
        body: JSON.stringify({ id, reason }),
      }),

    /* ------------------------ المرحلة 7: المستندات ------------------------ */
    listDocumentTypes: () => request<{ ok: true; types: HrDocumentType[] }>("hr/document-types"),
    saveDocumentType: (dto: {
      id?: string;
      code: string;
      name_ar: string;
      name_en?: string | null;
      requires_expiry: boolean;
      is_active: boolean;
      sort_order: number;
    }) =>
      request<{ ok: true; id: string }>("hr/document-types", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    listDocuments: (
      filters: {
        employee_id?: string;
        document_type_id?: string;
        expiring_within_days?: number;
      } = {},
    ) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; documents: HrEmployeeDocument[] }>(`hr/documents${suffix}`);
    },
    saveDocument: (dto: {
      id?: string;
      employee_id: string;
      document_type_id: string;
      document_number?: string | null;
      issued_date?: string | null;
      expiry_date?: string | null;
      file_path?: string | null;
      notes?: string | null;
    }) =>
      request<{ ok: true; id: string }>("hr/documents", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    deleteDocument: (id: string) =>
      request<{ ok: true }>(`hr/documents/${id}`, { method: "DELETE" }),

    /* ------------------------ المرحلة 7: العهد ------------------------ */
    listAssets: (filters: { employee_id?: string; status?: string } = {}) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return request<{ ok: true; assets: HrEmployeeAsset[] }>(`hr/assets${suffix}`);
    },
    saveAsset: (dto: {
      id?: string;
      employee_id: string;
      fixed_asset_id?: string | null;
      asset_name: string;
      asset_code?: string | null;
      assigned_date: string;
      value?: number | null;
      notes?: string | null;
    }) =>
      request<{ ok: true; id: string }>("hr/assets", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
    returnAsset: (dto: {
      id: string;
      returned_date: string;
      status: string;
      notes?: string | null;
    }) =>
      request<{ ok: true }>("hr/assets/return", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    /* ------------------------ المرحلة 7: التقارير ------------------------ */
    getHrDashboard: () => request<{ ok: true; dashboard: HrDashboard }>("hr/dashboard"),
  },
};

/* ───── أنواع تعديل السندات ───── */
export type VoucherDocumentType = "customer_payment" | "supplier_payment" | "treasury_voucher";

export interface VoucherEditContext {
  documentType: VoucherDocumentType;
  documentId: string;
  documentNumber: string;
  revision: number;
  canEdit: boolean;
  canEditFinancial: boolean;
  financialBlockers: string[];
  snapshot: Record<string, any>;
}

export interface VoucherRevision {
  id: string;
  revision_number: number;
  edit_kind: "descriptive" | "financial";
  edit_reason: string;
  edited_at: string;
  edited_by: string | null;
  edited_by_name: string | null;
  before_snapshot: Record<string, any>;
  after_snapshot: Record<string, any>;
  reversed_journal_entry_id: string | null;
  new_journal_entry_id: string | null;
}

export interface VoucherEditResult {
  revision: number;
  editKind: "descriptive" | "financial";
  newJournalEntryId: string | null;
}

export interface EditCustomerPaymentInput {
  paymentId: string;
  expectedRevision?: number | null;
  editReason: string;
  customerId?: string;
  invoiceId?: string | null;
  amount?: number;
  paymentDate?: string;
  method?: string;
  paymentMethodId?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
  note?: string | null;
  chequeNumber?: string | null;
  chequeBank?: string | null;
  chequeDueDate?: string | null;
  chequeDrawer?: string | null;
}

export interface EditSupplierPaymentInput {
  paymentId: string;
  expectedRevision?: number | null;
  editReason: string;
  supplierId?: string;
  /** الفاتورة التي يُخصَّص لها السند (الحقل الاختياري الوحيد المفقود) */
  invoiceId?: string | null;
  amount?: number;
  paymentDate?: string;
  paymentMethod?: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  notes?: string | null;
}

export interface EditPostedTreasuryVoucherInput {
  voucherId: string;
  expectedRevision?: number | null;
  editReason: string;
  voucherDate?: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethod?: string | null;
  paymentReference?: string | null;
  counterAccountId?: string;
  counterAccountCode?: string | null;
  partyName?: string;
  amount?: number;
  description?: string;
  attachmentUrl?: string | null;
  notes?: string | null;
}

/** تحويل مالي بين وعاءين (صندوق / حساب بنكي / محفظة). */
export interface TreasuryTransferInput {
  amount: number;
  /** العملة الفعلية للمبلغ الخارج والداخل؛ الصندوق النقدي قد يختار عملة لكل حركة. */
  fromCurrencyCode?: string | null;
  toCurrencyCode?: string | null;
  /** حقول تحويل الصرافة (عند اختلاف عملة المصدر والوجهة): المبلغ والسعر. */
  fromAmount?: number | null;
  toAmount?: number | null;
  exchangeRate?: number | null;
  fromCashboxId?: string | null;
  fromBankAccountId?: string | null;
  toCashboxId?: string | null;
  toBankAccountId?: string | null;
  transferDate?: string | null;
  reference?: string | null;
  notes?: string | null;
  /** Y9: عمولة التحويل بالمبلغ الأصلي لعملتها (اختيارية). */
  feeAmount?: number | null;
  /** عملة العمولة؛ الافتراضي عملة طرف من يتحملها. */
  feeCurrencyCode?: string | null;
  /** المرسل (تُخصم من المصدر) / المستلم (من الوجهة) / طرف ثالث (بلا أثر محاسبي). */
  feeBorneBy?: TransferFeeBorneBy | null;
  /** حساب مصروف العمولة (الافتراضي 5411 في الخادم). */
  feeAccountCode?: string | null;
}

export type TransferFeeBorneBy = "sender" | "receiver" | "third_party";

/* ───── Y10/Y11: عقد الأوعية المالية ───── */

export type TreasuryVesselType = "cashbox" | "bank_account";

export interface TreasuryVesselRef {
  type: TreasuryVesselType;
  id: string;
}

export interface TreasuryVesselCashboxRow {
  id: string;
  name_ar: string;
  name_en: string | null;
  code: string;
  currency_code: string | null;
  account_id: string;
  warehouse_id: string | null;
  branch_id: string | null;
  is_default: boolean;
  is_active: boolean;
  notes: string | null;
  account: { id: string; code: string; name_ar: string } | null;
}

export interface TreasuryVesselBankRow {
  id: string;
  name_ar: string;
  name_en: string | null;
  kind: "BANK" | "WALLET" | "POS_TERMINAL";
  bank_name: string;
  account_number: string | null;
  iban: string | null;
  currency_code: string | null;
  brand_key: string | null;
  account_id: string;
  branch_id: string | null;
  is_default: boolean;
  is_active: boolean;
  notes: string | null;
  account: { id: string; code: string; name_ar: string } | null;
}

export interface CreateVesselCashboxInput {
  nameAr: string;
  nameEn?: string | null;
  code: string;
  currencyCode?: string | null;
  warehouseId?: string | null;
  branchId?: string | null;
  /** إن غاب يُنشئ الخادم حساباً فرعياً مستقلاً تحت 1101. */
  accountId?: string | null;
  isDefault?: boolean;
  notes?: string | null;
}

export interface UpdateVesselCashboxInput {
  id: string;
  nameAr?: string;
  nameEn?: string | null;
  code?: string;
  currencyCode?: string | null;
  warehouseId?: string | null;
  branchId?: string | null;
  /** يُرفض لصندوق له حركات. */
  accountId?: string;
  notes?: string | null;
}

export interface CreateVesselBankAccountInput {
  nameAr: string;
  nameEn?: string | null;
  kind?: "BANK" | "WALLET" | "POS_TERMINAL";
  bankName: string;
  accountNumber?: string | null;
  iban?: string | null;
  /** عملة ثابتة إلزامية (Y8). */
  currencyCode: string;
  brandKey?: string | null;
  branchId?: string | null;
  accountId?: string | null;
  isDefault?: boolean;
  notes?: string | null;
}

export interface UpdateVesselBankAccountInput {
  id: string;
  nameAr?: string;
  nameEn?: string | null;
  bankName?: string;
  accountNumber?: string | null;
  iban?: string | null;
  /** يُرفض لحساب له حركات. */
  currencyCode?: string;
  brandKey?: string | null;
  branchId?: string | null;
  /** يُرفض لحساب له حركات. */
  accountId?: string;
  notes?: string | null;
}

export interface VesselBalancesQuery {
  asOf?: string | null;
  type?: TreasuryVesselType | null;
  vesselId?: string | null;
  branchId?: string | null;
  includeInactive?: boolean;
}

/** رصيد (وعاء، عملة) من دفتر الأستاذ — Y11. */
export interface VesselCurrencyBalance {
  vesselType: TreasuryVesselType;
  vesselId: string;
  vesselName: string;
  kind: string;
  branchId: string | null;
  isActive: boolean;
  isDefault: boolean;
  accountCode: string;
  accountName: string | null;
  /** الحساب مشترك بين أكثر من وعاء: الرصيد للحساب كله لا للوعاء وحده. */
  sharedAccount: boolean;
  currencyCode: string;
  /** الرصيد بالعملة الأصلية. */
  originalBalance: number;
  /** القيمة الدفترية بالعملة الأساسية. */
  bookValueBase: number;
  currentRate: number | null;
  currentValueBase: number | null;
  unrealizedFx: number | null;
}

export interface VesselCurrencyTotal {
  currencyCode: string;
  originalBalance: number;
  bookValueBase: number;
  currentValueBase: number | null;
}

export interface VesselBalancesResponse {
  asOf: string;
  baseCurrency: string;
  balances: VesselCurrencyBalance[];
  totalsByCurrency: VesselCurrencyTotal[];
  totalBookValueBase: number;
  totalCurrentValueBase: number | null;
}
