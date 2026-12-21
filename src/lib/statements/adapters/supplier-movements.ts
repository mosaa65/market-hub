/**
 * حركات المورد الموحّدة — مصدر واحد لبطاقة المورد وسجل الفواتير وسندات الصرف والمرتجعات.
 *
 * تجمع وتوحّد:
 * 1. فواتير الشراء (purchase_invoices): إجمالي الفاتورة، المدفوع، المتبقي، وحالة السداد.
 * 2. سندات الصرف (supplier_payments): المبالغ المسددة وطرق الصرف وأرقام السندات.
 * 3. مرتجعات المشتريات (purchase_returns): المبالغ المرتجعة وتخفيض المستحق.
 * 4. حركات دفتر الموردين (supplier_ledger): الأرصدة الافتتاحية والتسويات إن وجدت.
 */

import { supabase } from "@/integrations/supabase/client";

export type SupplierMovementKind = "invoice" | "payment" | "return" | "opening" | "adjustment";

export interface SupplierMovement {
  id: string;
  occurredAt: string;
  kind: SupplierMovementKind;
  /** المبلغ الإجمالي للحركة بلا إشارة */
  amount: number;
  /** تخفيض مستحقات المورد علينا (سداد أو مرتجع) */
  debit: number;
  /** زيادة مستحقات المورد علينا (فاتورة توريد) */
  credit: number;
  /** رقم المستند (رقم الفاتورة، رقم السند، رقم المرتجع) */
  reference: string | null;
  /** البيان أو الملاحظات */
  description: string | null;
  /** طريقة الدفع */
  paymentMethod: string | null;
  /** حالة السداد — للفواتير فقط */
  paymentStatus: "paid" | "partial" | "unpaid" | "zero" | null;
  /** تفاصيل الفاتورة عند كون الحركة فاتورة شراء */
  invoice: {
    id: string;
    number: string | null;
    total: number;
    paid: number;
    remaining: number;
    advanceApplied: number;
    status: string;
    itemsCount?: number;
  } | null;
  /** تفاصيل السند عند كون الحركة سند صرف */
  payment: {
    id: string;
    voucherNumber: string | null;
    amount: number;
    paymentMethod: string | null;
    notes: string | null;
  } | null;
  /** تفاصيل المرتجع عند كون الحركة مرتجع مشتريات */
  returnItem: {
    id: string;
    returnNumber: string | null;
    invoiceId: string | null;
    total: number;
    note: string | null;
  } | null;
}

export interface SupplierMovementsResult {
  movements: SupplierMovement[];
  ledgerBalance: number;
  totalPurchases: number;
  totalPaid: number;
  totalRemaining: number;
  totalReturns: number;
  hasLedgerData: boolean;
}

const round2 = (val: number) => Math.round((val + Number.EPSILON) * 100) / 100;

function paymentStatusOfPurchase(total: number, paid: number): SupplierMovement["paymentStatus"] {
  if (total <= 0) return "zero";
  if (paid + 0.005 >= total) return "paid";
  return paid > 0 ? "partial" : "unpaid";
}

const METHOD_LABELS_AR: Record<string, string> = {
  cash: "نقدي",
  CASH: "نقدي",
  card: "بطاقة",
  CARD: "بطاقة",
  bank_transfer: "تحويل بنكي",
  BANK_TRANSFER: "تحويل بنكي",
  mobile_money: "محفظة إلكترونية",
  MOBILE_MONEY: "محفظة إلكترونية",
  cheque: "شيك",
  CHEQUE: "شيك",
  credit: "آجل",
  CREDIT: "آجل",
};

function formatSupplierPaymentMethod(rawMethod?: string | null): string {
  if (!rawMethod) return "—";
  const trimmed = rawMethod.trim();
  return METHOD_LABELS_AR[trimmed] ?? trimmed;
}

function paymentCurrencyNote(row: any): string | null {
  const code = String(row.currency_code ?? "")
    .trim()
    .toUpperCase();
  const original = Number(row.original_amount ?? row.amount ?? 0);
  const base = Number(row.amount ?? 0);
  const rate = Number(row.exchange_rate ?? 1);
  return code && (original !== base || rate !== 1)
    ? `دفع ${original} ${code} بسعر ${rate} = ${base} YER`
    : null;
}

/**
 * يقرأ حركات المورد ويوحّدها بدقة وحسابات موثوقة.
 */
export async function loadSupplierMovements(supplierId: string): Promise<SupplierMovementsResult> {
  const [supplierRes, invoicesRes, paymentsRes, returnsRes, ledgerRes] = await Promise.all([
    supabase.from("suppliers").select("id, name, balance").eq("id", supplierId).maybeSingle(),
    supabase
      .from("purchase_invoices")
      .select(
        "id, invoice_number, created_at, total, paid, status, payment_method, note, advance_applied, payment_splits(method, amount, currency_code, exchange_rate, original_amount)",
      )
      .eq("supplier_id", supplierId)
      .order("created_at", { ascending: false }),
    (supabase as any)
      .from("supplier_payments")
      .select(
        "id, voucher_number, amount, payment_date, created_at, notes, payment_method, account_code, currency_code, exchange_rate, original_amount",
      )
      .eq("supplier_id", supplierId)
      .order("payment_date", { ascending: false }),
    supabase
      .from("purchase_returns")
      .select("id, return_number, invoice_id, total, note, created_at")
      .eq("supplier_id", supplierId)
      .order("created_at", { ascending: false }),
    (supabase as any)
      .from("supplier_ledger")
      .select(
        "id, entry_type, debit, credit, occurred_at, note, reference_id, reference_type, source_key",
      )
      .eq("supplier_id", supplierId)
      .order("occurred_at", { ascending: false }),
  ]);

  if (invoicesRes.error) throw invoicesRes.error;

  const invoiceRows = (invoicesRes.data ?? []) as any[];
  const paymentRows = (paymentsRes.data ?? []) as any[];
  const returnRows = (returnsRes.data ?? []) as any[];
  const ledgerRows = (ledgerRes.data ?? []) as any[];

  const movements: SupplierMovement[] = [];

  // 1. فواتير الشراء
  for (const inv of invoiceRows) {
    const total = round2(Number(inv.total ?? 0));
    const paid = round2(Number(inv.paid ?? 0));
    const remaining = round2(Math.max(0, total - paid));
    const advanceApplied = round2(Number(inv.advance_applied ?? 0));
    const paymentStatus = paymentStatusOfPurchase(total, paid);

    movements.push({
      id: `invoice:${inv.id}`,
      occurredAt: inv.created_at,
      kind: "invoice",
      amount: total,
      credit: total,
      debit: 0,
      reference: inv.invoice_number ?? "—",
      description: inv.note ?? null,
      paymentMethod: formatSupplierPaymentMethod(inv.payment_method),
      paymentStatus,
      invoice: {
        id: inv.id,
        number: inv.invoice_number,
        total,
        paid,
        remaining,
        advanceApplied,
        status: inv.status ?? "draft",
      },
      payment: null,
      returnItem: null,
    });
  }

  // 2. سندات الصرف المستقلة للمورد
  for (const p of paymentRows) {
    const amount = round2(Number(p.amount ?? 0));
    movements.push({
      id: `payment:${p.id}`,
      occurredAt: p.payment_date || p.created_at,
      kind: "payment",
      amount,
      debit: amount,
      credit: 0,
      reference: p.voucher_number ?? "—",
      description: [p.notes, paymentCurrencyNote(p)].filter(Boolean).join(" — ") || null,
      paymentMethod: formatSupplierPaymentMethod(p.payment_method),
      paymentStatus: null,
      invoice: null,
      payment: {
        id: p.id,
        voucherNumber: p.voucher_number,
        amount,
        paymentMethod: p.payment_method,
        notes: p.notes,
      },
      returnItem: null,
    });
  }

  // 3. مرتجعات المشتريات
  for (const ret of returnRows) {
    const total = round2(Number(ret.total ?? 0));
    movements.push({
      id: `return:${ret.id}`,
      occurredAt: ret.created_at,
      kind: "return",
      amount: total,
      debit: total,
      credit: 0,
      reference: ret.return_number ?? "—",
      description: ret.note ?? null,
      paymentMethod: null,
      paymentStatus: null,
      invoice: null,
      payment: null,
      returnItem: {
        id: ret.id,
        returnNumber: ret.return_number,
        invoiceId: ret.invoice_id,
        total,
        note: ret.note,
      },
    });
  }

  // 4. حركات الدفتر الخاصة بالأرصدة الافتتاحية أو التسويات (التي ليست مشتريات ولا سندات مسجلة)
  const existingDocRefs = new Set([
    ...invoiceRows.map((r) => r.id),
    ...paymentRows.map((r) => r.id),
    ...returnRows.map((r) => r.id),
  ]);

  for (const l of ledgerRows) {
    if (l.reference_id && existingDocRefs.has(l.reference_id)) {
      continue;
    }
    const debit = round2(Number(l.debit ?? 0));
    const credit = round2(Number(l.credit ?? 0));
    const isOpening = l.reference_type === "opening_balance" || l.entry_type === "opening";
    const amount = round2(Math.abs(credit - debit) || debit || credit);

    movements.push({
      id: `ledger:${l.id}`,
      occurredAt: l.occurred_at,
      kind: isOpening ? "opening" : "adjustment",
      amount,
      debit,
      credit,
      reference: l.reference_type ?? "—",
      description: l.note ?? null,
      paymentMethod: null,
      paymentStatus: null,
      invoice: null,
      payment: null,
      returnItem: null,
    });
  }

  // ترتيب الحركات زمنيًا (الأحدث أولاً)
  movements.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());

  // الحسابات المالية الدقيقة
  const totalPurchases = round2(invoiceRows.reduce((sum, r) => sum + Number(r.total ?? 0), 0));

  // إجمالي المسدد = سندات الصرف المنصرفة + المبالغ المدفوعة فوريًا على فواتير الشراء النقدية/الجزئية
  const voucherPaidByInvoice = new Map<string, number>();
  let unlinkedVouchersTotal = 0;
  for (const p of paymentRows) {
    const amt = Number(p.amount ?? 0);
    if (p.invoice_id) {
      voucherPaidByInvoice.set(p.invoice_id, (voucherPaidByInvoice.get(p.invoice_id) ?? 0) + amt);
    } else {
      unlinkedVouchersTotal += amt;
    }
  }

  let immediateCashOnInvoices = 0;
  for (const r of invoiceRows) {
    const invPaid = Number(r.paid ?? 0);
    const fromDirectVoucher = voucherPaidByInvoice.get(r.id) ?? 0;
    const remainderPaid = Math.max(0, invPaid - fromDirectVoucher);
    // إذا كانت الفاتورة مسددة عبر سند عام غير مربوط بـ invoice_id، نتجنب الازدواجية بطرحه من السندات غير المربوطة
    if (remainderPaid > 0 && r.payment_method === "credit" && unlinkedVouchersTotal > 0) {
      const absorbed = Math.min(remainderPaid, unlinkedVouchersTotal);
      unlinkedVouchersTotal = round2(unlinkedVouchersTotal - absorbed);
      immediateCashOnInvoices = round2(immediateCashOnInvoices + (remainderPaid - absorbed));
    } else {
      immediateCashOnInvoices = round2(immediateCashOnInvoices + remainderPaid);
    }
  }

  const totalVoucherPayments = round2(
    paymentRows.reduce((sum, r) => sum + Number(r.amount ?? 0), 0),
  );
  const totalPaid = round2(totalVoucherPayments + immediateCashOnInvoices);

  const totalRemaining = round2(
    invoiceRows.reduce((sum, r) => {
      const tot = Number(r.total ?? 0);
      const pd = Number(r.paid ?? 0);
      return sum + Math.max(0, tot - pd);
    }, 0),
  );

  const totalReturns = round2(returnRows.reduce((sum, r) => sum + Number(r.total ?? 0), 0));

  const cachedBalance = round2(Number(supplierRes.data?.balance ?? 0));

  return {
    movements,
    ledgerBalance: cachedBalance,
    totalPurchases,
    totalPaid,
    totalRemaining,
    totalReturns,
    hasLedgerData: movements.length > 0,
  };
}
