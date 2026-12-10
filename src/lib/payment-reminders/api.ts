/**
 * تذكيرات الاستحقاق — الوصول للبيانات (Supabase + RLS).
 *
 * التذكير بلا أثر مالي، فالكتابة من المتصفح آمنة: المشغّل في قاعدة البيانات
 * يثبّت العميل والإجمالي والمدفوع من الفاتورة نفسها ويرفض المبالغ غير المنطقية.
 */

import { supabase } from "@/integrations/supabase/client";
import {
  computeReminderProgress,
  type DueReminderDraft,
  type ReminderProgress,
  type ReminderSourceKind,
  type ReminderStatus,
} from "./schedule";

const db = supabase as any;

export const PAYMENT_REMINDERS_QUERY_KEY = ["payment-due-reminders"] as const;

export interface CreateReminderInput {
  salesInvoiceId: string;
  draft: DueReminderDraft;
  sourceKind: ReminderSourceKind;
  sourceDocumentId?: string | null;
  sourceDocumentNumber?: string | null;
  /** المتبقي المعروف للواجهة؛ يُرسل كمبلغ لـ«كامل المتبقي» ويعيد الخادم تثبيته. */
  knownRemaining: number;
}

export async function createPaymentReminder(input: CreateReminderInput): Promise<string> {
  const amount =
    input.draft.mode === "full"
      ? Math.max(0.01, Number(input.knownRemaining) || 0)
      : Number(input.draft.amount ?? 0);
  const { data, error } = await db
    .from("payment_due_reminders")
    .insert({
      sales_invoice_id: input.salesInvoiceId,
      source_kind: input.sourceKind,
      source_document_id: input.sourceDocumentId ?? null,
      source_document_number: input.sourceDocumentNumber ?? null,
      amount_mode: input.draft.mode,
      amount: Math.round(amount * 100) / 100,
      due_date: input.draft.dueDate,
      note: input.draft.note.trim() || null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message || "تعذر حفظ تذكير الاستحقاق");
  return String(data.id);
}

export interface ReminderRow {
  id: string;
  sales_invoice_id: string;
  customer_id: string;
  source_kind: ReminderSourceKind;
  source_document_id: string | null;
  source_document_number: string | null;
  amount_mode: "full" | "partial";
  amount: number;
  invoice_total: number;
  baseline_paid: number;
  due_date: string;
  note: string | null;
  status: ReminderStatus;
  reminded_count: number;
  last_reminded_at: string | null;
  rescheduled_count: number;
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
}

export interface ReminderInvoice {
  id: string;
  invoice_number: string;
  total: number;
  paid: number;
  discount: number;
  status: string;
  created_at: string;
}

export interface ReminderCustomer {
  id: string;
  name: string;
  phone: string | null;
  balance: number;
}

export interface ReminderRecord extends ReminderRow {
  invoice: ReminderInvoice | null;
  customer: ReminderCustomer | null;
  progress: ReminderProgress;
}

const num = (v: unknown) => Number(v ?? 0) || 0;

export async function fetchPaymentReminders(options?: {
  includeClosed?: boolean;
}): Promise<ReminderRecord[]> {
  let query = db
    .from("payment_due_reminders")
    .select(
      "id,sales_invoice_id,customer_id,source_kind,source_document_id,source_document_number,amount_mode,amount,invoice_total,baseline_paid,due_date,note,status,reminded_count,last_reminded_at,rescheduled_count,completed_at,cancelled_at,created_at",
    )
    .order("due_date", { ascending: true })
    .limit(500);
  if (!options?.includeClosed) query = query.eq("status", "pending");
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as ReminderRow[];
  if (!rows.length) return [];

  const invoiceIds = [...new Set(rows.map((r) => r.sales_invoice_id))];
  const customerIds = [...new Set(rows.map((r) => r.customer_id))];
  const [invoicesRes, customersRes] = await Promise.all([
    supabase
      .from("sales_invoices")
      .select("id,invoice_number,total,paid,discount,status,created_at")
      .in("id", invoiceIds),
    supabase.from("customers").select("id,name,phone,balance").in("id", customerIds),
  ]);
  if (invoicesRes.error) throw new Error(invoicesRes.error.message);
  if (customersRes.error) throw new Error(customersRes.error.message);

  const invoices = new Map(
    (invoicesRes.data ?? []).map((i) => [
      i.id,
      {
        id: i.id,
        invoice_number: i.invoice_number,
        total: num(i.total),
        paid: num(i.paid),
        discount: num(i.discount),
        status: String(i.status ?? ""),
        created_at: i.created_at,
      } satisfies ReminderInvoice,
    ]),
  );
  const customers = new Map(
    (customersRes.data ?? []).map((c) => [
      c.id,
      {
        id: c.id,
        name: c.name,
        phone: c.phone,
        balance: num(c.balance),
      } satisfies ReminderCustomer,
    ]),
  );

  return rows.map((row) => {
    const invoice = invoices.get(row.sales_invoice_id) ?? null;
    const amount = num(row.amount);
    const progress = computeReminderProgress({
      amount,
      baselinePaid: num(row.baseline_paid),
      invoiceTotal: invoice ? invoice.total : num(row.invoice_total),
      invoicePaidNow: invoice ? invoice.paid : num(row.baseline_paid),
      status: row.status,
    });
    return {
      ...row,
      amount,
      invoice_total: num(row.invoice_total),
      baseline_paid: num(row.baseline_paid),
      invoice,
      customer: customers.get(row.customer_id) ?? null,
      progress,
    };
  });
}

export interface ReminderInvoiceLine {
  id: string;
  name: string;
  quantity: number;
  unit: string | null;
  unitPrice: number;
  total: number;
}

export async function fetchReminderInvoiceLines(invoiceId: string): Promise<ReminderInvoiceLine[]> {
  const { data, error } = await db
    .from("sales_invoice_items")
    .select(
      "id,quantity,unit_price,total,description,entered_quantity,entered_unit_price,products(name,name_ar),uom:units!sales_invoice_items_uom_id_fkey(name,name_ar)",
    )
    .eq("invoice_id", invoiceId);
  if (error) throw new Error(error.message);

  return ((data ?? []) as any[]).map((line) => ({
    id: String(line.id),
    name: line.products?.name_ar || line.products?.name || line.description || "—",
    quantity: num(line.entered_quantity ?? line.quantity),
    unit: line.uom?.name_ar || line.uom?.name || null,
    unitPrice: num(line.entered_unit_price ?? line.unit_price),
    total: num(line.total),
  }));
}

async function patchReminder(id: string, patch: Record<string, unknown>) {
  const { error } = await db.from("payment_due_reminders").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export const rescheduleReminder = (id: string, dueDate: string) =>
  patchReminder(id, { due_date: dueDate });

export const completeReminder = (id: string) => patchReminder(id, { status: "completed" });

export const cancelReminder = (id: string) => patchReminder(id, { status: "cancelled" });

export const reopenReminder = (id: string) => patchReminder(id, { status: "pending" });

export async function markReminderSent(id: string, currentCount: number) {
  await patchReminder(id, {
    reminded_count: (Number(currentCount) || 0) + 1,
    last_reminded_at: new Date().toISOString(),
  });
}
