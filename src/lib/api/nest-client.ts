/**
 * Vortex ERP — Standalone NestJS Fastify API Client
 *
 * عميل موحد للاتصال بخادم NestJS المستقل، يتولى:
 *  1. حقن رمز المصادقة (Supabase JWT Bearer token) تلقائياً في كل طلب.
 *  2. توفير واجهات برمجية مطابقة للأنواع (Strongly-typed) لكافة النطاقات.
 *  3. التعامل الموحد مع الأخطاء والرسائل المترجمة الصادرة من GlobalExceptionFilter.
 */
import { supabase } from "@/integrations/supabase/client";

export const API_BASE_URL =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_API_URL) ||
  (typeof process !== "undefined" && process.env?.VITE_BACKEND_API_URL) ||
  "http://localhost:3001/api";

export interface ApiResponse<T> {
  ok: boolean;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  data?: T;
}

export class ApiError extends Error {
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

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const sessionRes = await supabase.auth.getSession();
  const token = sessionRes.data?.session?.access_token;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const url = `${API_BASE_URL.replace(/\/$/, "")}/${endpoint.replace(/^\//, "")}`;
  const response = await fetch(url, {
    ...options,
    headers,
  });

  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorInfo = body?.error || {};
    throw new ApiError(
      errorInfo.code || `HTTP_${response.status}`,
      errorInfo.message || response.statusText || "فشل الاتصال بالخادم",
      response.status,
      errorInfo.details,
    );
  }

  return body as T;
}

export const nestApi = {
  // System Health
  system: {
    getHealth: () => request<{ status: string; database: { connected: boolean; latencyMs: number } }>("health"),
  },

  // Catalog & Reference Data Lookups
  catalog: {
    getProducts: () => request<{ ok: true; products: any[] }>("catalog/products"),
    getCustomers: () => request<{ ok: true; customers: any[] }>("catalog/customers"),
    getSuppliers: () => request<{ ok: true; suppliers: any[] }>("catalog/suppliers"),
    getWarehouses: () => request<{ ok: true; warehouses: any[] }>("catalog/warehouses"),
  },

  // Sales Domain
  sales: {
    createSale: (dto: {
      warehouseId: string;
      customerId?: string | null;
      paymentMethod: string;
      paid?: number | null;
      discount?: number | null;
      note?: string | null;
      saleDate?: string | null;
      paymentSplits?: Array<{
        method: string;
        amount: number;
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
        batchId?: string | null;
        batchNumber?: string | null;
        uomId?: string | null;
      }>;
    }) => request<{ ok: true; invoiceId: string; invoiceNumber: string; total: number; paid: number; remaining: number }>("sales", {
      method: "POST",
      body: JSON.stringify(dto),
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
    }) => request<{ ok: true; returnId: string; returnNumber: string; total: number }>("sales/returns", {
      method: "POST",
      body: JSON.stringify(dto),
    }),

    adjustLoyalty: (dto: {
      customerId: string;
      points: number;
      kind: "earn" | "redeem" | "adjust";
      note?: string | null;
    }) => request<{ ok: true; transactionId: string }>("sales/loyalty/adjust", {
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
    }) => request<{ ok: boolean }>("stock/direct-in", {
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
    }) => request<{ ok: true; transferId: string; transferNumber: string }>("stock/transfers", {
      method: "POST",
      body: JSON.stringify(dto),
    }),

    postAdjustment: (dto: {
      warehouseId: string;
      reason: string;
      note?: string | null;
      effectiveDate?: string | null;
      items: Array<{
        productId: string;
        quantity: number;
        unitCost?: number;
        note?: string | null;
      }>;
    }) => request<{ ok: true; adjustmentId: string }>("stock/adjustments", {
      method: "POST",
      body: JSON.stringify(dto),
    }),
  },

  // Purchasing Domain
  purchasing: {
    createPurchase: (dto: {
      warehouseId: string;
      supplierId: string;
      paymentMethod: string;
      paid?: number | null;
      discount?: number | null;
      note?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentReference?: string | null;
      paymentMethodId?: string | null;
      paymentSplits?: Array<{
        method: string;
        amount: number;
        paymentMethodId?: string | null;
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
    }) => request<{ ok: true; invoiceId: string; invoiceNumber: string; total: number; paid: number; remaining: number }>("purchasing/invoices", {
      method: "POST",
      body: JSON.stringify(dto),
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
    }) => request<{ ok: true; returnId: string; returnNumber: string; total: number }>("purchasing/returns", {
      method: "POST",
      body: JSON.stringify(dto),
    }),
  },

  // Treasury Domain
  treasury: {
    recordCustomerPayment: (dto: {
      customerId: string;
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
    }) => request<{ ok: true; paymentId: string; receiptNumber: string }>("treasury/customer-payments", {
      method: "POST",
      body: JSON.stringify(dto),
    }),

    recordSupplierPayment: (dto: {
      supplierId: string;
      amount: number;
      paymentMethod?: string | null;
      accountCode?: string | null;
      paymentDate?: string | null;
      notes?: string | null;
      dueDate?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
    }) => request<{ ok: true; paymentId: string; voucherNumber: string; journalEntryId: string; newBalance: number }>("treasury/supplier-payments", {
      method: "POST",
      body: JSON.stringify(dto),
    }),

    clearCheque: (dto: {
      chequeId: string;
      clearingBankAccountId: string;
      clearedDate?: string | null;
      notes?: string | null;
    }) => request<{ ok: boolean }>("treasury/cheques/clear", {
      method: "POST",
      body: JSON.stringify(dto),
    }),

    bounceCheque: (dto: { chequeId: string; reason?: string | null }) =>
      request<{ ok: boolean }>("treasury/cheques/bounce", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    getCashboxes: () => request<{ ok: true; cashboxes: any[] }>("treasury/cashboxes"),
    getCompanyBankAccounts: () => request<{ ok: true; accounts: any[] }>("treasury/bank-accounts"),
    getPostableAssetAccounts: () => request<{ ok: true; accounts: any[] }>("treasury/postable-asset-accounts"),
  },

  // Accounting Domain
  accounting: {
    createJournalEntry: (dto: {
      memo: string;
      entryDate?: string | null;
      sourceType?: string | null;
      sourceId?: string | null;
      isSystem?: boolean;
      lines: Array<{
        account_code: string;
        debit?: number;
        credit?: number;
        partner_type?: string | null;
        partner_id?: string | null;
        memo?: string | null;
      }>;
    }) => request<{ ok: true; entryId: string; entryNumber: string }>("accounting/journal-entries", {
      method: "POST",
      body: JSON.stringify(dto),
    }),

    reverseJournalEntry: (dto: { entryId: string; reason: string; reversalDate?: string | null }) =>
      request<{ ok: true; reversalId: string; reversalNumber: string }>("accounting/journal-entries/reverse", {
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
    }) => request<{ ok: true; entryId: string; entryNumber: string; totalAmount: number }>("expenses", {
      method: "POST",
      body: JSON.stringify(dto),
    }),

    submitExpense: (entryId: string) =>
      request<{ ok: boolean }>("expenses/submit", {
        method: "POST",
        body: JSON.stringify({ entryId }),
      }),

    decideExpense: (dto: { entryId: string; approve: boolean; reason?: string | null }) =>
      request<{ ok: boolean }>("expenses/decide", {
        method: "POST",
        body: JSON.stringify(dto),
      }),

    postExpense: (dto: {
      entryId: string;
      payNow?: boolean;
      paymentMethod?: string | null;
      paymentDate?: string | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
    }) => request<{ ok: boolean; journalEntryId: string }>("expenses/post", {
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
      }>;
      outputs: Array<{
        product_id: string;
        quantity: number;
        uom_id?: string | null;
        batch_number?: string | null;
        expiry_date?: string | null;
      }>;
    }) => request<{ ok: true; orderId: string; orderNumber: string; totalCost: number }>("production/orders", {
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
    }) => request<{ ok: true; entryId: string; receiptNumber: string }>("milling/custody/intake", {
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
      notes?: string | null;
    }) => request<{ ok: boolean; referenceNumber: string }>("milling/custody/process", {
      method: "POST",
      body: JSON.stringify(dto),
    }),

    custodyDelivery: (dto: {
      customerId: string;
      warehouseId: string;
      itemId: string;
      bags?: number;
      kg: number;
      notes?: string | null;
    }) => request<{ ok: true; entryId: string; deliveryNumber: string }>("milling/custody/delivery", {
      method: "POST",
      body: JSON.stringify(dto),
    }),
  },

  // Reports Domain
  reports: {
    getChartOfAccountsTree: () =>
      request<{ ok: true; tree: unknown[] }>("reports/chart-of-accounts-tree"),

    getSupplierStatement: (dto: { supplierId: string; startDate?: string | null; endDate?: string | null }) =>
      request<{ ok: true; statement: unknown[] }>("reports/supplier-statement", {
        method: "POST",
        body: JSON.stringify(dto),
      }),
  },
};
