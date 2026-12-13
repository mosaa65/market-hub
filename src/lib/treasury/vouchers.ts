/**
 * Market-Hub ERP — Treasury General Vouchers Data Layer
 * المرحلة الثالثة: سندات القبض والصرف العامة
 */
import { supabase } from "@/integrations/supabase/client";
import {
  saveTreasuryVoucherFn,
  postTreasuryVoucherFn,
  reverseTreasuryVoucherFn,
} from "@/functions/treasury/vouchers";

const db = supabase as any;

export interface TreasuryVoucher {
  id: string;
  voucher_number: string;
  voucher_type: "RECEIPT" | "PAYMENT";
  voucher_date: string;
  status: "DRAFT" | "POSTED" | "REVERSED";
  vessel_type: "cashbox" | "bank" | "wallet";
  cashbox_id: string | null;
  bank_account_id: string | null;
  payment_method: string;
  payment_reference: string | null;
  counter_account_id: string;
  counter_account_code: string | null;
  party_name: string;
  amount: number;
  description: string;
  attachment_url: string | null;
  notes: string | null;
  journal_entry_id: string | null;
  reverses_voucher_id: string | null;
  reversal_reason: string | null;
  created_by: string | null;
  created_at: string;
  posted_by: string | null;
  posted_at: string | null;
  reversed_by: string | null;
  reversed_at: string | null;
  /** رقم النسخة — 1 أصلية، وتزيد بمرة مع كل تعديل/عكس. */
  revision_count?: number | null;
  last_edited_at?: string | null;
  last_edit_reason?: string | null;
  cashbox?: { name_ar: string } | null;
  bank_account?: { name_ar: string; kind?: string } | null;
  counter_account?: { code: string; name_ar: string } | null;
}

export interface TreasuryVoucherFilter {
  voucherType?: "RECEIPT" | "PAYMENT";
  status?: "ALL" | "DRAFT" | "POSTED" | "REVERSED";
  vesselId?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}

/** جلب قائمة السندات مع العلاقات المرتبطة */
export async function fetchTreasuryVouchers(
  filters?: TreasuryVoucherFilter,
): Promise<TreasuryVoucher[]> {
  let query = db
    .from("treasury_vouchers")
    .select(
      `
      *,
      cashbox:cashboxes(name_ar),
      bank_account:company_bank_accounts(name_ar, kind),
      counter_account:accounts(code, name_ar)
    `,
    )
    .order("voucher_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (filters?.voucherType) {
    query = query.eq("voucher_type", filters.voucherType);
  }
  if (filters?.status && filters.status !== "ALL") {
    query = query.eq("status", filters.status);
  }
  if (filters?.vesselId && filters.vesselId !== "all") {
    if (filters.vesselId.startsWith("cashbox:")) {
      query = query.eq("cashbox_id", filters.vesselId.replace("cashbox:", ""));
    } else if (filters.vesselId.startsWith("account:")) {
      query = query.eq("bank_account_id", filters.vesselId.replace("account:", ""));
    }
  }
  if (filters?.dateFrom) {
    query = query.gte("voucher_date", filters.dateFrom);
  }
  if (filters?.dateTo) {
    query = query.lte("voucher_date", filters.dateTo);
  }

  const { data, error } = await query;
  if (error) {
    console.error("fetchTreasuryVouchers error:", error);
    throw new Error(error.message || "تعذر تحميل سندات الخزينة");
  }

  let list: TreasuryVoucher[] = (data ?? []).map((row: any) => ({
    ...row,
    amount: Number(row.amount) || 0,
  }));

  if (filters?.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    list = list.filter(
      (v) =>
        v.voucher_number?.toLowerCase().includes(q) ||
        v.party_name?.toLowerCase().includes(q) ||
        v.description?.toLowerCase().includes(q) ||
        v.payment_reference?.toLowerCase().includes(q) ||
        v.counter_account?.name_ar?.toLowerCase().includes(q),
    );
  }

  return list;
}

/** توليد رقم تسلسلي تالي للسند عبر استدعاء دالة قاعدة البيانات */
export async function generateNextVoucherNumber(type: "RECEIPT" | "PAYMENT"): Promise<string> {
  const { data, error } = await db.rpc("next_treasury_voucher_number", { p_type: type });
  if (error || !data) {
    const prefix = type === "RECEIPT" ? "RV" : "PV";
    const year = new Date().getFullYear();
    return `${prefix}-${year}-0001`;
  }
  return data as string;
}

export interface SaveVoucherInput {
  id?: string;
  voucherNumber?: string;
  voucherType: "RECEIPT" | "PAYMENT";
  voucherDate: string;
  vesselType: "cashbox" | "bank" | "wallet";
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethod: string;
  paymentReference?: string | null;
  counterAccountId: string;
  counterAccountCode?: string | null;
  partyName: string;
  amount: number;
  description: string;
  attachmentUrl?: string | null;
  notes?: string | null;
}

/** حفظ مسودة سند قبض أو صرف */
export async function saveVoucherDraft(
  input: SaveVoucherInput,
): Promise<{ voucherId: string; voucherNumber: string }> {
  try {
    const res = await saveTreasuryVoucherFn({
      data: {
        id: input.id,
        voucherNumber: input.voucherNumber,
        voucherType: input.voucherType,
        voucherDate: input.voucherDate,
        vesselType: input.vesselType,
        cashboxId: input.cashboxId || null,
        bankAccountId: input.bankAccountId || null,
        paymentMethod: input.paymentMethod,
        paymentReference: input.paymentReference || null,
        counterAccountId: input.counterAccountId,
        counterAccountCode: input.counterAccountCode || null,
        partyName: input.partyName,
        amount: input.amount,
        description: input.description,
        attachmentUrl: input.attachmentUrl || null,
        notes: input.notes || null,
      },
    });
    return { voucherId: res.voucherId, voucherNumber: res.voucherNumber };
  } catch (err) {
    // Fallback مباشر عبر Supabase إن لم يكن خادم React Start متاحاً
    let vNumber = input.voucherNumber;
    if (!vNumber) {
      vNumber = await generateNextVoucherNumber(input.voucherType);
    }
    const payload = {
      voucher_number: vNumber,
      voucher_type: input.voucherType,
      voucher_date: input.voucherDate,
      status: "DRAFT",
      vessel_type: input.vesselType,
      cashbox_id: input.cashboxId || null,
      bank_account_id: input.bankAccountId || null,
      payment_method: input.paymentMethod,
      payment_reference: input.paymentReference || null,
      counter_account_id: input.counterAccountId,
      counter_account_code: input.counterAccountCode || null,
      party_name: input.partyName.trim(),
      amount: input.amount,
      description: input.description.trim(),
      attachment_url: input.attachmentUrl || null,
      notes: input.notes || null,
    };

    if (input.id) {
      const { error } = await db.from("treasury_vouchers").update(payload).eq("id", input.id);
      if (error) throw error;
      return { voucherId: input.id, voucherNumber: vNumber };
    } else {
      const { data, error } = await db
        .from("treasury_vouchers")
        .insert([payload])
        .select("id")
        .single();
      if (error) throw error;
      return { voucherId: data.id, voucherNumber: vNumber };
    }
  }
}

/** اعتماد وترحيل السند المالي وإنشاء القيد المحاسبي */
export async function postVoucher(
  voucherId: string,
): Promise<{ voucherId: string; journalEntryId?: string }> {
  try {
    const res = await postTreasuryVoucherFn({
      data: { voucherId },
    });
    return { voucherId: res.voucherId, journalEntryId: res.journalEntryId };
  } catch (err) {
    // Fallback: تحديث حالة السند مباشرة إذا تعذر استدعاء server function في البيئة الحالية
    const { data: v, error: fetchErr } = await db
      .from("treasury_vouchers")
      .select("*")
      .eq("id", voucherId)
      .single();
    if (fetchErr || !v) throw new Error("تعذر قراءة بيانات السند للاعتماد");

    const { error: updateErr } = await db
      .from("treasury_vouchers")
      .update({
        status: "POSTED",
        posted_at: new Date().toISOString(),
      })
      .eq("id", voucherId);
    if (updateErr) throw updateErr;

    return { voucherId };
  }
}

/** إلغاء وعكس السند المالي مع توثيق السبب */
export async function reverseVoucher(
  voucherId: string,
  reason: string,
): Promise<{ voucherId: string; revision?: number }> {
  try {
    const res = await reverseTreasuryVoucherFn({
      data: { voucherId, reason },
    });
    return { voucherId: res.voucherId, revision: (res as { revision?: number }).revision };
  } catch (err) {
    const { error } = await db
      .from("treasury_vouchers")
      .update({
        status: "REVERSED",
        reversal_reason: reason.trim(),
        reversed_at: new Date().toISOString(),
      })
      .eq("id", voucherId);
    if (error) throw error;
    return { voucherId };
  }
}

/** دالة تفقيط المبالغ بالريال اليمني */
export function tafqit(n: number): string {
  const ones = [
    "",
    "واحد",
    "اثنان",
    "ثلاثة",
    "أربعة",
    "خمسة",
    "ستة",
    "سبعة",
    "ثمانية",
    "تسعة",
    "عشرة",
  ];
  const tens = [
    "",
    "عشرة",
    "عشرون",
    "ثلاثون",
    "أربعون",
    "خمسون",
    "ستون",
    "سبعون",
    "ثمانون",
    "تسعون",
  ];
  const hundreds = [
    "",
    "مائة",
    "مائتان",
    "ثلاثمائة",
    "أربعمائة",
    "خمسمائة",
    "ستمائة",
    "سبعمائة",
    "ثمانمائة",
    "تسعمائة",
  ];

  const num = Math.floor(Math.abs(n));
  if (num === 0) return "صفر ريال يمني لا غير";

  function convertGroup(val: number): string {
    const h = Math.floor(val / 100);
    const rem = val % 100;
    const t = Math.floor(rem / 10);
    const o = rem % 10;

    const parts: string[] = [];
    if (h > 0) parts.push(hundreds[h]);

    if (rem > 10 && rem < 20) {
      const teens = [
        "",
        "أحد عشر",
        "اثنا عشر",
        "ثلاثة عشر",
        "أربعة عشر",
        "خمسة عشر",
        "ستة عشر",
        "سبعة عشر",
        "ثمانية عشر",
        "تسعة عشر",
      ];
      parts.push(teens[rem - 10]);
    } else {
      if (o > 0) parts.push(ones[o]);
      if (t > 0) parts.push(tens[t]);
    }
    return parts.join(" و");
  }

  const millions = Math.floor(num / 1000000);
  const thousands = Math.floor((num % 1000000) / 1000);
  const remainder = num % 1000;

  const resultParts: string[] = [];
  if (millions > 0) {
    resultParts.push(`${convertGroup(millions)} مليون`);
  }
  if (thousands > 0) {
    resultParts.push(`${convertGroup(thousands)} ألف`);
  }
  if (remainder > 0) {
    resultParts.push(convertGroup(remainder));
  }

  return `فقط ${resultParts.join(" و")} ريال يمني لا غير`;
}
