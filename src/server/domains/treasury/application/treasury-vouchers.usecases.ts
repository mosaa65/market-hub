/**
 * Use Cases: سندات القبض والصرف العامة — المرحلة الثالثة
 *
 * إدارة وحفظ مسودات واعتماد وعكس سندات القبض والتوريد وسندات الصرف
 * مع إنشاء القيود المحاسبية الآلية وربطها بسجلات الخزينة.
 */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { roundN } from "@/server/domains/stock/infrastructure/stock.repository";
import {
  createJournalEntryInner,
  reverseJournalEntryInner,
} from "@/server/domains/accounting/application/accounting.usecases";
import {
  bankAccountCode,
  cashboxAccountCode,
  hasRole,
  isBankAccountActive,
  isCashboxActive,
  resolveBankAccountKind,
  resolveDocumentSettlementAccount,
} from "@/server/domains/treasury/infrastructure/treasury.repository";

export interface TreasuryVoucherInput {
  id?: string;
  voucherNumber?: string;
  voucherType: "RECEIPT" | "PAYMENT";
  voucherDate?: string;
  vesselType?: "cashbox" | "bank" | "wallet";
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethod?: string;
  paymentReference?: string | null;
  counterAccountId: string;
  counterAccountCode?: string | null;
  partyName: string;
  amount: number;
  description: string;
  attachmentUrl?: string | null;
  notes?: string | null;
}

/** توليد رقم تسلسلي فريد للسند التالي حسب النوع */
export async function getNextVoucherNumber(
  tx: PoolClient,
  voucherType: "RECEIPT" | "PAYMENT",
): Promise<string> {
  const { rows } = await tx.query<{ next_num: string }>(
    `SELECT public.next_treasury_voucher_number($1) AS next_num`,
    [voucherType],
  );
  return rows[0]?.next_num;
}

/** التحقق من صحة المدخلات المشتركة للسند */
function validateVoucherInput(input: TreasuryVoucherInput) {
  if (!input.voucherType || !["RECEIPT", "PAYMENT"].includes(input.voucherType)) {
    throw new BusinessRuleError("نوع السند يجب أن يكون سند قبض (RECEIPT) أو سند صرف (PAYMENT)");
  }
  if (!input.amount || Number(input.amount) <= 0) {
    throw new BusinessRuleError("مبلغ السند يجب أن يكون أكبر من الصفر");
  }
  if (!input.partyName || input.partyName.trim() === "") {
    throw new BusinessRuleError("يجب تحديد اسم الطرف المقابل (المودع / المستلم)");
  }
  if (!input.counterAccountId) {
    throw new BusinessRuleError("يجب تحديد الحساب المالي المقابل من شجرة الحسابات");
  }
  if (!input.cashboxId && !input.bankAccountId) {
    throw new BusinessRuleError("يجب تحديد الوعاء المالي (الصندوق أو الحساب البنكي / المحفظة)");
  }
  if (!input.description || input.description.trim() === "") {
    throw new BusinessRuleError("يجب كتابة البيان التوضيحي للسند");
  }
}

/** حفظ مسودة سند قبض أو صرف (إنشاء أو تحديث) */
export async function saveTreasuryVoucherDraftInner(
  tx: PoolClient,
  session: ServerSession,
  input: TreasuryVoucherInput,
): Promise<{ voucherId: string; voucherNumber: string }> {
  validateVoucherInput(input);
  const userId = session.userId;

  let voucherNumber = input.voucherNumber?.trim();
  if (!voucherNumber) {
    voucherNumber = await getNextVoucherNumber(tx, input.voucherType);
  }

  const amt = roundN(Number(input.amount), 2);
  const vDate = input.voucherDate || new Date().toISOString().split("T")[0];

  if (input.cashboxId && !(await isCashboxActive(tx, input.cashboxId))) {
    throw new BusinessRuleError("الصندوق المختار غير مفعّل أو غير موجود");
  }
  if (input.bankAccountId && !(await isBankAccountActive(tx, input.bankAccountId))) {
    throw new BusinessRuleError("الحساب البنكي أو المحفظة المختارة غير مفعّلة أو غير موجودة");
  }

  let vType = input.vesselType;
  if (!vType) {
    if (input.cashboxId) {
      vType = "cashbox";
    } else if (input.bankAccountId) {
      const bankKind = await resolveBankAccountKind(tx, input.bankAccountId);
      vType = bankKind === "WALLET" ? "wallet" : "bank";
    } else {
      vType = "cashbox";
    }
  }
  const pMethod =
    input.paymentMethod ||
    (vType === "wallet" ? "MOBILE_MONEY" : vType === "bank" ? "BANK_TRANSFER" : "CASH");

  // إحضار كود الحساب المقابل إن لم يكن مرسلاً
  let counterCode = input.counterAccountCode;
  if (!counterCode && input.counterAccountId) {
    const accRes = await tx.query<{ code: string }>(
      `SELECT code FROM public.accounts WHERE id = $1::uuid`,
      [input.counterAccountId],
    );
    counterCode = accRes.rows[0]?.code;
  }

  if (input.id) {
    // تحقق من وجود السند وأنه ما زال مسودة
    const check = await tx.query<{ status: string }>(
      `SELECT status FROM public.treasury_vouchers WHERE id = $1::uuid FOR UPDATE`,
      [input.id],
    );
    if (!check.rows.length) {
      throw new BusinessRuleError("السند المطلوب غير موجود");
    }
    if (check.rows[0].status !== "DRAFT") {
      throw new BusinessRuleError(
        "لا يمكن تعديل سند تم اعتماده أو إلغاؤه؛ يسمح بتعديل المسودات فقط",
      );
    }

    await tx.query(
      `UPDATE public.treasury_vouchers
          SET voucher_date = $2,
              vessel_type = $3,
              cashbox_id = $4,
              bank_account_id = $5,
              payment_method = $6,
              payment_reference = $7,
              counter_account_id = $8,
              counter_account_code = $9,
              party_name = $10,
              amount = $11,
              description = $12,
              attachment_url = $13,
              notes = $14
        WHERE id = $1::uuid`,
      [
        input.id,
        vDate,
        vType,
        input.cashboxId || null,
        input.bankAccountId || null,
        pMethod,
        input.paymentReference || null,
        input.counterAccountId,
        counterCode || null,
        input.partyName.trim(),
        amt,
        input.description.trim(),
        input.attachmentUrl || null,
        input.notes || null,
      ],
    );

    return { voucherId: input.id, voucherNumber };
  } else {
    // إدخال سند جديد بحالة DRAFT
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.treasury_vouchers (
         voucher_number, voucher_type, voucher_date, status,
         vessel_type, cashbox_id, bank_account_id, payment_method,
         payment_reference, counter_account_id, counter_account_code,
         party_name, amount, description, attachment_url, notes,
         created_by
       ) VALUES (
         $1, $2, $3, 'DRAFT',
         $4, $5, $6, $7,
         $8, $9, $10,
         $11, $12, $13, $14, $15,
         $16::uuid
       ) RETURNING id`,
      [
        voucherNumber,
        input.voucherType,
        vDate,
        vType,
        input.cashboxId || null,
        input.bankAccountId || null,
        pMethod,
        input.paymentReference || null,
        input.counterAccountId,
        counterCode || null,
        input.partyName.trim(),
        amt,
        input.description.trim(),
        input.attachmentUrl || null,
        input.notes || null,
        userId,
      ],
    );

    return { voucherId: rows[0].id, voucherNumber };
  }
}

/** اعتماد وترحيل سند القبض أو الصرف وإنشاء القيد المحاسبي المتوازن */
export async function postTreasuryVoucherInner(
  tx: PoolClient,
  session: ServerSession,
  input: { voucherId: string },
): Promise<{ voucherId: string; voucherNumber: string; journalEntryId: string }> {
  const userId = session.userId;

  // التحقق من صلاحيات الاعتماد (owner, manager, accountant, cashier)
  let authorized = false;
  for (const r of ["owner", "manager", "accountant", "cashier"]) {
    if (await hasRole(tx, userId, r)) {
      authorized = true;
      break;
    }
  }
  if (!authorized) {
    throw new AuthorizationError("ليس لديك صلاحية اعتماد وترحيل السندات المالية");
  }

  // قفل السند وقراءة بياناته
  const { rows } = await tx.query<{
    id: string;
    voucher_number: string;
    voucher_type: "RECEIPT" | "PAYMENT";
    voucher_date: string;
    status: string;
    vessel_type: "cashbox" | "bank" | "wallet" | null;
    payment_method: string | null;
    cashbox_id: string | null;
    bank_account_id: string | null;
    counter_account_id: string;
    counter_account_code: string | null;
    party_name: string;
    amount: string | number;
    description: string;
  }>(
    `SELECT id, voucher_number, voucher_type, voucher_date, status,
            vessel_type, payment_method, cashbox_id, bank_account_id,
            counter_account_id, counter_account_code, party_name, amount, description
       FROM public.treasury_vouchers
      WHERE id = $1::uuid
        FOR UPDATE`,
    [input.voucherId],
  );

  if (!rows.length) {
    throw new BusinessRuleError("السند المطلوب غير موجود");
  }
  const voucher = rows[0];

  if (voucher.status === "POSTED") {
    throw new BusinessRuleError("هذا السند مرحل بالفعل مسبقاً");
  }
  if (voucher.status === "REVERSED") {
    throw new BusinessRuleError("لا يمكن ترحيل سند تم إلغاؤه وعكسه");
  }

  const amt = roundN(Number(voucher.amount), 2);
  if (amt <= 0) {
    throw new BusinessRuleError("مبلغ السند غير صحيح");
  }

  // تحديد حساب الوعاء المالي (صندوق / بنك / محفظة)
  let settlementAccountCode: string | null = null;
  if (voucher.cashbox_id) {
    settlementAccountCode = await cashboxAccountCode(tx, voucher.cashbox_id);
  } else if (voucher.bank_account_id) {
    settlementAccountCode = await bankAccountCode(tx, voucher.bank_account_id);
  }
  if (!settlementAccountCode) {
    const inferredMethod =
      voucher.vessel_type === "wallet"
        ? "mobile_money"
        : voucher.vessel_type === "bank"
          ? "bank_transfer"
          : (voucher.payment_method ?? "cash");
    settlementAccountCode =
      (await resolveDocumentSettlementAccount(
        tx,
        inferredMethod,
        voucher.cashbox_id,
        voucher.bank_account_id,
        null,
      )) ??
      (voucher.vessel_type === "wallet"
        ? "1131"
        : voucher.vessel_type === "bank"
          ? "1111"
          : "1101");
  }

  // تحديد كود الحساب المقابل
  let counterCode = voucher.counter_account_code;
  if (!counterCode) {
    const accRes = await tx.query<{ code: string }>(
      `SELECT code FROM public.accounts WHERE id = $1::uuid`,
      [voucher.counter_account_id],
    );
    counterCode = accRes.rows[0]?.code;
  }
  if (!counterCode) {
    throw new BusinessRuleError("تعذر العثور على كود الحساب المقابل من شجرة الحسابات");
  }

  // بناء أسطر القيد المحاسبي المتوازن:
  // سند القبض: مدين: الوعاء (صندوق/بنك)، دائن: الحساب المقابل
  // سند الصرف: مدين: الحساب المقابل، دائن: الوعاء (صندوق/بنك)
  let journalLines: Array<{ account_code: string; debit: number; credit: number; memo: string }>;
  const isReceipt = voucher.voucher_type === "RECEIPT";
  const memoText = isReceipt
    ? `سند قبض عام ${voucher.voucher_number} — ${voucher.party_name} — ${voucher.description}`
    : `سند صرف عام ${voucher.voucher_number} — ${voucher.party_name} — ${voucher.description}`;

  if (isReceipt) {
    journalLines = [
      {
        account_code: settlementAccountCode,
        debit: amt,
        credit: 0,
        memo: `قبض نقدي/بنكي إلى ${settlementAccountCode}`,
      },
      {
        account_code: counterCode,
        debit: 0,
        credit: amt,
        memo: `إيداع لحساب ${counterCode} (${voucher.party_name})`,
      },
    ];
  } else {
    journalLines = [
      {
        account_code: counterCode,
        debit: amt,
        credit: 0,
        memo: `صرف على حساب ${counterCode} (${voucher.party_name})`,
      },
      {
        account_code: settlementAccountCode,
        debit: 0,
        credit: amt,
        memo: `صرف نقدي/بنكي من ${settlementAccountCode}`,
      },
    ];
  }

  // إنشاء القيد المحاسبي النظامي
  const journalEntryId = await createJournalEntryInner(tx, session, {
    memo: memoText,
    entryDate: voucher.voucher_date,
    sourceType: "treasury_voucher",
    sourceId: voucher.id,
    lines: journalLines,
    isSystem: true,
  });

  // تحديث حالة السند إلى POSTED وتوثيق القيد ومن قام بالاعتماد
  await tx.query(
    `UPDATE public.treasury_vouchers
        SET status = 'POSTED',
            journal_entry_id = $2::uuid,
            posted_by = $3::uuid,
            posted_at = now()
      WHERE id = $1::uuid`,
    [voucher.id, journalEntryId, userId],
  );

  return {
    voucherId: voucher.id,
    voucherNumber: voucher.voucher_number,
    journalEntryId,
  };
}

/** إلغاء وعكس سند قبض أو صرف مرحّل */
export async function reverseTreasuryVoucherInner(
  tx: PoolClient,
  session: ServerSession,
  input: { voucherId: string; reason: string },
): Promise<{ voucherId: string; reversalJournalEntryId?: string }> {
  const userId = session.userId;

  // التحقق من الصلاحيات (owner, manager, accountant)
  let authorized = false;
  for (const r of ["owner", "manager", "accountant"]) {
    if (await hasRole(tx, userId, r)) {
      authorized = true;
      break;
    }
  }
  if (!authorized) {
    throw new AuthorizationError("صلاحية إلغاء وعكس السندات المرحلة مقصورة على المحاسبين والمدراء");
  }

  if (!input.reason || input.reason.trim() === "") {
    throw new BusinessRuleError("يجب ذكر سبب واضح وموثق لعكس وإلغاء السند المالي");
  }

  const { rows } = await tx.query<{
    id: string;
    voucher_number: string;
    status: string;
    journal_entry_id: string | null;
  }>(
    `SELECT id, voucher_number, status, journal_entry_id
       FROM public.treasury_vouchers
      WHERE id = $1::uuid
        FOR UPDATE`,
    [input.voucherId],
  );

  if (!rows.length) {
    throw new BusinessRuleError("السند المطلوب غير موجود");
  }
  const voucher = rows[0];

  if (voucher.status === "REVERSED") {
    throw new BusinessRuleError("هذا السند ملغي ومعكوس مسبقاً");
  }
  if (voucher.status === "DRAFT") {
    // المسودة يمكن حذفها أو إلغاؤها مباشرة
    await tx.query(
      `UPDATE public.treasury_vouchers
          SET status = 'REVERSED',
              reversal_reason = $2,
              reversed_by = $3::uuid,
              reversed_at = now()
        WHERE id = $1::uuid`,
      [voucher.id, input.reason.trim(), userId],
    );
    return { voucherId: voucher.id };
  }

  // إذا كان السند مرحلاً وله قيد محاسبي، نقوم بعكس القيد محاسبياً
  let reversalJournalEntryId: string | undefined;
  if (voucher.journal_entry_id) {
    reversalJournalEntryId = await reverseJournalEntryInner(tx, session, {
      entryId: voucher.journal_entry_id,
      reason: `عكس السند ${voucher.voucher_number}: ${input.reason.trim()}`,
    });
  }

  // تحديث السند كـ REVERSED
  await tx.query(
    `UPDATE public.treasury_vouchers
        SET status = 'REVERSED',
            reversal_reason = $2,
            reversed_by = $3::uuid,
            reversed_at = now()
      WHERE id = $1::uuid`,
    [voucher.id, input.reason.trim(), userId],
  );

  return {
    voucherId: voucher.id,
    reversalJournalEntryId,
  };
}

/* -------------------------------------------------- Transaction Wrappers */

export function saveTreasuryVoucherDraft(session: ServerSession, input: TreasuryVoucherInput) {
  return withTransaction((tx) => saveTreasuryVoucherDraftInner(tx, session, input));
}

export function postTreasuryVoucher(session: ServerSession, input: { voucherId: string }) {
  return withTransaction((tx) => postTreasuryVoucherInner(tx, session, input));
}

export function reverseTreasuryVoucher(
  session: ServerSession,
  input: { voucherId: string; reason: string },
) {
  return withTransaction((tx) => reverseTreasuryVoucherInner(tx, session, input));
}
