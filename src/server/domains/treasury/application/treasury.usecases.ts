/**
 * Use Cases: الخزينة — المرحلة 7.
 * record_customer_payment، record_customer_payment_splits،
 * record_customer_advance_payment، record_supplier_payment (9-معاملات كاملة)،
 * recalculate_customer_balance (نقل كامل) — مطابقة لدوال 007/011 الأصلية حرفيًا.
 *
 * اعتماديات انتقالية موثقة في DECISIONS-LOG:
 *  - create_journal_entry (المحاسبة) — حتى المرحلة 9.
 *  - resolve_writable_payment_method / resolve_document_settlement_account /
 *    payment_method_ledger_account تبقى في القاعدة (كتالوج طرق الدفع) — المرحلة 7b.
 */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { roundN } from "@/server/domains/stock/infrastructure/stock.repository";
import {
  createJournalEntryInner,
  postCustomerCreditSettlementInner,
} from "@/server/domains/accounting/application/accounting.usecases";
import {
  applyAdvanceAllocation,
  applyCustomerCreditToOldInvoices,
  businessNow,
  businessTimestamp,
  businessToday,
  createJournalEntry,
  creditInvoicePayment,
  customerActive,
  customerBalanceLock,
  customerLedgerBalance,
  customerOutstandingOnInvoices,
  bankAccountCode,
  cashboxAccountCode,
  accountCodeById,
  accountCodeExists,
  debitSupplierBalance,
  derivePaymentStatus,
  hasRole,
  insertAudit,
  insertChequeRegister,
  insertCustomerLedgerPayment,
  insertCustomerPayment,
  persistCustomerPaymentAllocationsForAmount,
  insertCustomerPaymentSplit,
  insertSupplierLedgerPayment,
  insertSupplierPayment,
  supplierCurrentBalance,
  lockInvoiceById,
  nextCustomerReceiptNumber,
  nextSupplierVoucherNumber,
  openInvoicesForCustomer,
  paymentMethodLedgerAccount,
  recalculateCustomerBalance,
  resolveDocumentSettlementAccount,
  resolveSettlementVessel,
  resolveWritablePaymentMethod,
  setSupplierPaymentJournal,
  supplierName,
  type InvoiceLockRow,
} from "../infrastructure/treasury.repository";

async function assertPaymentRole(tx: PoolClient, session: ServerSession): Promise<void> {
  for (const r of ["owner", "manager", "accountant", "cashier"]) {
    if (await hasRole(tx, session.userId, r)) return;
  }
  throw new AuthorizationError("You are not permitted to record customer payments");
}

/** لحظة الحدوث — كما في الأصل: اليوم بلحظته، وسابق بمنتصف ليله بتوقيت المنشأة. */
async function occurredAt(tx: PoolClient, docDate: string): Promise<Date> {
  const today = await businessToday(tx);
  return docDate === today ? businessNow(tx) : businessTimestamp(tx, docDate, "00:00");
}

// ── record_customer_payment ─────────────────────────────────────────────────

export interface RecordCustomerPaymentInput {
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
}

export async function recordCustomerPaymentInner(
  tx: PoolClient,
  session: ServerSession,
  input: RecordCustomerPaymentInput,
): Promise<string> {
  const userId = session.userId;
  await assertPaymentRole(tx, session);
  const amount = roundN(input.amount ?? 0, 2);
  if (!input.customerId || amount <= 0) {
    throw new BusinessRuleError("A customer and a positive amount are required");
  }
  if (amount !== roundN(input.amount ?? 0, 2) || (input.amount ?? 0) !== amount) {
    throw new BusinessRuleError("Payment amount must not have more than two decimal places");
  }

  const docDate = input.paymentDate ?? (await businessToday(tx));
  if (docDate > (await businessToday(tx))) {
    throw new BusinessRuleError(`A collection cannot be dated in the future (${docDate})`);
  }
  const occurred = await occurredAt(tx, docDate);

  const methodId = input.paymentMethodId ?? input.method;
  const storedMethod = await resolveWritablePaymentMethod(
    tx,
    methodId,
    "customer_collection",
    true,
  );
  if (storedMethod === "credit") {
    throw new BusinessRuleError(
      "A collection cannot record آجل — that is a deferred sale, not a receipt",
    );
  }

  const customerBalance = await customerBalanceLock(tx, input.customerId);
  if (customerBalance === null) throw new BusinessRuleError("Customer is unavailable");

  const creditAppliedToOldInvoices = await applyCustomerCreditToOldInvoices(tx, {
    customerId: input.customerId,
    invoices: await openInvoicesForCustomer(tx, input.customerId),
    createdBy: userId,
    onApplied: async (allocation) => {
      await postCustomerCreditSettlementInner(tx, session, {
        customerId: input.customerId,
        invoiceId: allocation.invoiceId,
        amount: allocation.amount,
        liabilityAccountCode: allocation.liabilityAccountCode,
        entryDate: docDate,
        creditSourceType: allocation.sourceType,
        creditSourceId: allocation.sourceId,
      });
    },
  });

  /*
   * رصيد الدفتر مطلوب الآن لسقف التحصيل أيضاً: المتاح للتحصيل = متبقي الفواتير +
   * الرصيد الدائن القابل للاستهلاك، مع احتساب ما خُصص للتو للفواتير القديمة.
   * بذلك لا يتغير سقف التحصيل لمجرد تثبيت تخصيص رصيد كان موجودًا مسبقًا.
   */
  const ledgerBalance = await customerLedgerBalance(tx, input.customerId);

  const vessel = await resolveSettlementVessel(tx, {
    method: storedMethod,
    paymentMethodId: methodId,
    cashboxId: input.cashboxId,
    bankAccountId: input.bankAccountId,
  });

  const account = await resolveDocumentSettlementAccount(
    tx,
    storedMethod,
    vessel.cashboxId,
    vessel.bankAccountId,
    methodId,
  );
  if (!account) {
    throw new BusinessRuleError(
      `No ledger account could be resolved for collection tender ${methodId}`,
    );
  }

  if (input.invoiceId) {
    const inv = await lockInvoiceById(tx, input.invoiceId);
    if (!inv) throw new BusinessRuleError("Invoice not found");
    if (inv.customerId !== input.customerId) {
      throw new BusinessRuleError("Invoice does not belong to this customer");
    }
    if (inv.total - inv.paid <= 0) {
      throw new BusinessRuleError("Invoice has no outstanding balance");
    }
  } else {
    /*
     * المقبوض لا يتجاوز المتاح للتحصيل = متبقي الفواتير + رصيد دائن قابل للاستهلاك.
     * كان السقف متعلقاً بـ outstanding وحده، فعميل عنده رصيد دائن (دفعة مقدمة)
     * لا يستطيع تحصيل فاتورته — ورسالة «يتجاوز المتبقي» تُظهر أن ماله غير موجود.
     * الزيادة عن متبقي الفواتير تُسوَّى من الرصيد الدائن أولاً (وهى المطابقة
     * لما يفهمه المستخدم: عندي فلوس فاخصمها)، ثم تُصبح دفعة مقدمة قابلة للاسترداد.
     */
    const outstanding = await customerOutstandingOnInvoices(tx, input.customerId);
    const credit = roundN(Math.max(0, -ledgerBalance), 2);
    const collectible = roundN(outstanding + credit + creditAppliedToOldInvoices, 2);
    if (collectible > 0 && amount > collectible + 0.001) {
      throw new BusinessRuleError(
        `التحصيل (${amount.toFixed(2)}) يتجاوز المتبقي على الفواتير (${outstanding.toFixed(2)}) والرصيد الدائن (${credit.toFixed(2)})`,
      );
    }
  }
  // إذا وجّه المستخدم السداد لفاتورة محددة يُخصم من تلك الفاتورة مباشرة
  // (سواء كانت الأقدم أم لا). الفائض عن متبقيها يوزَّع على أقدم الفواتير.
  const openInvoices = await openInvoicesForCustomer(tx, input.customerId);
  const requestedInvoice = input.invoiceId
    ? (openInvoices.find((inv) => inv.id === input.invoiceId) ?? null)
    : null;
  const directAllocation =
    requestedInvoice !== null && amount <= requestedInvoice.total - requestedInvoice.paid + 0.001;
  const allocatedInvoiceId = directAllocation ? input.invoiceId! : null;

  const paymentId = await insertCustomerPayment(tx, {
    customerId: input.customerId,
    invoiceId: allocatedInvoiceId,
    amount,
    paymentMethod: storedMethod,
    paymentDate: docDate,
    note: input.note?.trim() || null,
    createdBy: userId,
    cashboxId: vessel.cashboxId,
    bankAccountId: vessel.bankAccountId,
    paymentMethodId: methodId,
    paymentReference: input.paymentReference ?? input.chequeNumber ?? null,
  });

  await persistCustomerPaymentAllocationsForAmount(tx, {
    customerId: input.customerId,
    paymentId,
    amount,
    // This helper advances paid values in memory while recording the immutable
    // allocation. Keep the posting snapshot untouched for the actual invoice
    // updates and overflow calculation below.
    invoices: openInvoices.map((invoice) => ({ ...invoice })),
    createdBy: userId,
    preferredInvoiceId: input.invoiceId ?? null,
  });

  await insertCustomerLedgerPayment(tx, {
    customerId: input.customerId,
    credit: amount,
    referenceId: paymentId,
    occurredAt: occurred,
    createdBy: userId,
    sourceKey: `payment:${paymentId}`,
    note: input.note?.trim() || "دفعة عميل",
  });

  if ((storedMethod === "cheque" || methodId === "cheque") && input.chequeNumber) {
    await insertChequeRegister(tx, {
      chequeNumber: input.chequeNumber,
      bankName: input.chequeBank ?? null,
      drawerName: input.chequeDrawer ?? null,
      dueDate: input.chequeDueDate ?? docDate,
      amount,
      customerId: input.customerId,
      invoiceId: allocatedInvoiceId,
      paymentId,
      notes: input.note ?? null,
      createdBy: userId,
    });
  }

  if (directAllocation) {
    await creditInvoicePayment(tx, allocatedInvoiceId!, amount);
  } else if (requestedInvoice !== null) {
    // المبلغ أكبر من متبقي الفاتورة المطلوبة: خصم متبقيها أولًا ثم التوزيع
    // على أقدم الفواتير المتبقية.
    const overflow = roundN(amount - (requestedInvoice.total - requestedInvoice.paid), 2);
    await creditInvoicePayment(
      tx,
      requestedInvoice.id,
      requestedInvoice.total - requestedInvoice.paid,
    );
    const rest = openInvoices.filter((inv) => inv.id !== requestedInvoice.id);
    await applyAdvanceAllocation(tx, rest, overflow);
  } else {
    await applyAdvanceAllocation(tx, openInvoices, amount);
  }

  const currentReceivable = Math.max(0, ledgerBalance);
  const receivablePortion = Math.min(amount, currentReceivable);
  const advancePortion = roundN(amount - receivablePortion, 2);

  const lines: Array<Record<string, unknown>> = [
    {
      account_code: account,
      debit: amount,
      memo: account === "1221" ? "أوراق قبض (شيك برسم التحصيل)" : "تحصيل من عميل",
    },
  ];
  if (receivablePortion > 0) {
    lines.push({
      account_code: "1211",
      credit: receivablePortion,
      memo: "تحصيل ذمة عميل",
      partner_type: "customer",
      partner_id: input.customerId,
    });
  }
  if (advancePortion > 0) {
    lines.push({
      account_code: "2121",
      credit: advancePortion,
      memo: "دفعة مقدمة من عميل (التزام متداول)",
      partner_type: "customer",
      partner_id: input.customerId,
    });
  }
  await createJournalEntry(tx, {
    memo: `تحصيل من عميل — ${input.note?.trim() || ""}`,
    entryDate: docDate,
    sourceType: "customer_payment",
    sourceId: paymentId,
    actorId: userId,
    lines,
  });

  await recalculateCustomerBalance(
    tx,
    input.customerId,
    `تحصيل نقدي — ${paymentId}`,
    "document_repost",
  );

  return paymentId;
}

export function recordCustomerPayment(
  session: ServerSession,
  input: RecordCustomerPaymentInput,
): Promise<{ paymentId: string; receiptNumber: string }> {
  return withTransaction(async (tx) => {
    const receiptNumber = input.paymentReference?.trim() || (await nextCustomerReceiptNumber(tx));
    const paymentId = await recordCustomerPaymentInner(tx, session, {
      ...input,
      paymentReference: receiptNumber,
    });
    return { paymentId, receiptNumber };
  });
}

// ── record_customer_payment_splits ──────────────────────────────────────────

export interface CollectionSplitInput {
  methodId?: string | null;
  method?: string | null;
  amount: number;
  reference?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
}

export interface RecordCustomerPaymentSplitsInput {
  customerId: string;
  invoiceId?: string | null;
  amount?: number | null;
  paymentDate?: string | null;
  note?: string | null;
  splits: CollectionSplitInput[];
}

export async function recordCustomerPaymentSplitsInner(
  tx: PoolClient,
  session: ServerSession,
  input: RecordCustomerPaymentSplitsInput,
): Promise<string> {
  const userId = session.userId;
  await assertPaymentRole(tx, session);
  if (!input.customerId) throw new BusinessRuleError("A customer is required");
  const amountRaw = input.amount ?? 0;
  if (amountRaw === null || amountRaw <= 0 || roundN(amountRaw, 2) !== amountRaw) {
    throw new BusinessRuleError(
      "A positive collection total with at most two decimals is required",
    );
  }
  if (!Array.isArray(input.splits) || input.splits.length < 2) {
    throw new BusinessRuleError("A split collection requires at least two tenders");
  }
  const docDate = input.paymentDate ?? (await businessToday(tx));
  if (docDate > (await businessToday(tx))) {
    throw new BusinessRuleError(`A collection cannot be dated in the future (${docDate})`);
  }
  const occurred = await occurredAt(tx, docDate);

  const customerBalance = await customerBalanceLock(tx, input.customerId);
  if (customerBalance === null) throw new BusinessRuleError("Customer is unavailable");

  const creditAppliedToOldInvoices = await applyCustomerCreditToOldInvoices(tx, {
    customerId: input.customerId,
    invoices: await openInvoicesForCustomer(tx, input.customerId),
    createdBy: userId,
    onApplied: async (allocation) => {
      await postCustomerCreditSettlementInner(tx, session, {
        customerId: input.customerId,
        invoiceId: allocation.invoiceId,
        amount: allocation.amount,
        liabilityAccountCode: allocation.liabilityAccountCode,
        entryDate: docDate,
        creditSourceType: allocation.sourceType,
        creditSourceId: allocation.sourceId,
      });
    },
  });

  const ledgerBalance = await customerLedgerBalance(tx, input.customerId);

  // التحقق من الأقساط (مرور أول)
  let splitTotal = 0;
  for (const s of input.splits) {
    if ((s.amount ?? 0) <= 0) {
      throw new BusinessRuleError("Every collection tender requires a positive amount");
    }
    const methodId = s.methodId ?? s.method ?? "";
    const stored = await resolveWritablePaymentMethod(tx, methodId, "customer_collection", true);
    if (stored === "credit") {
      throw new BusinessRuleError(
        "A collection cannot record آجل — that is a deferred sale, not a receipt",
      );
    }
    splitTotal += s.amount;
  }
  if (splitTotal !== roundN(splitTotal, 2)) {
    throw new BusinessRuleError("Each payment tender must not have more than two decimal places");
  }
  const total = roundN(splitTotal, 2);
  if (total <= 0 || splitTotal !== total || roundN(amountRaw, 2) !== total) {
    throw new BusinessRuleError(
      `Collection total (${roundN(amountRaw, 2).toFixed(2)}) does not match the sum of its tenders (${total.toFixed(2)})`,
    );
  }

  let invoice: InvoiceLockRow | null = null;
  if (input.invoiceId) {
    invoice = await lockInvoiceById(tx, input.invoiceId);
    if (!invoice || invoice.customerId !== input.customerId) {
      throw new BusinessRuleError("Invoice not found for this customer");
    }
    if (invoice.total - invoice.paid <= 0) {
      throw new BusinessRuleError("Invoice has no outstanding balance");
    }
  } else {
    // نفس السقف في المسار المجزأ بعد تثبيت تخصيص الائتمان السابق للفواتير.
    const outstanding = await customerOutstandingOnInvoices(tx, input.customerId);
    const ledgerBalanceForSplit = await customerLedgerBalance(tx, input.customerId);
    const creditForSplit = roundN(Math.max(0, -ledgerBalanceForSplit), 2);
    const collectible = roundN(outstanding + creditForSplit + creditAppliedToOldInvoices, 2);
    if (collectible > 0 && total > collectible + 0.001) {
      throw new BusinessRuleError(
        `التحصيل (${total.toFixed(2)}) يتجاوز المتبقي على الفواتير (${outstanding.toFixed(2)}) والرصيد الدائن (${creditForSplit.toFixed(2)})`,
      );
    }
  }

  const openInvoices = await openInvoicesForCustomer(tx, input.customerId);
  // توجيه السداد لفاتورة محددة يُخصم منها مباشرة حتى لو لم تكن الأقدم.
  const requestedInvoice = input.invoiceId
    ? (openInvoices.find((inv) => inv.id === input.invoiceId) ?? null)
    : null;
  const directAllocation =
    requestedInvoice !== null && total <= requestedInvoice.total - requestedInvoice.paid + 0.001;
  const allocatedInvoiceId = directAllocation ? input.invoiceId! : null;

  let remaining = total;
  let remainingReceivable = Math.max(0, ledgerBalance);
  let lastId: string | null = null;
  const recordedPayments: Array<{ paymentId: string; amount: number }> = [];
  for (const s of input.splits) {
    const methodId = s.methodId ?? s.method ?? "";
    const stored = await resolveWritablePaymentMethod(tx, methodId, "customer_collection", true);
    const vessel = await resolveSettlementVessel(tx, {
      method: stored,
      paymentMethodId: methodId,
      cashboxId: s.cashboxId,
      bankAccountId: s.bankAccountId,
    });
    const account = await resolveDocumentSettlementAccount(
      tx,
      stored,
      vessel.cashboxId,
      vessel.bankAccountId,
      methodId,
    );
    if (!account) {
      throw new BusinessRuleError(
        `No ledger account could be resolved for collection tender ${methodId}`,
      );
    }
    const splitAmount = roundN(s.amount, 2);

    const paymentId = await insertCustomerPayment(tx, {
      customerId: input.customerId,
      invoiceId: allocatedInvoiceId,
      amount: splitAmount,
      paymentMethod: stored,
      paymentDate: docDate,
      note: [input.note?.trim(), s.reference?.trim()].filter(Boolean).join(" — ") || null,
      createdBy: userId,
      cashboxId: vessel.cashboxId,
      bankAccountId: vessel.bankAccountId,
      paymentMethodId: methodId,
      paymentReference: s.reference ?? null,
    });
    lastId = paymentId;
    recordedPayments.push({ paymentId, amount: splitAmount });

    await insertCustomerPaymentSplit(tx, {
      customerId: input.customerId,
      invoiceId: allocatedInvoiceId,
      paymentId,
      method: stored,
      amount: splitAmount,
      occurredAt: occurred,
      createdBy: userId,
      cashboxId: vessel.cashboxId,
      bankAccountId: vessel.bankAccountId,
      paymentMethodId: methodId,
      reference: s.reference ?? null,
    });

    await insertCustomerLedgerPayment(tx, {
      customerId: input.customerId,
      credit: splitAmount,
      referenceId: paymentId,
      occurredAt: occurred,
      createdBy: userId,
      sourceKey: `payment:${paymentId}`,
      note: input.note?.trim() || "دفعة عميل (دفع مجزأ)",
    });

    if ((stored === "cheque" || methodId === "cheque") && s.reference) {
      await insertChequeRegister(tx, {
        chequeNumber: s.reference,
        bankName: "شيك مصرفي",
        drawerName: null,
        dueDate: docDate,
        amount: splitAmount,
        customerId: input.customerId,
        invoiceId: allocatedInvoiceId,
        paymentId,
        notes: input.note ?? null,
        createdBy: userId,
      });
    }

    const recPart = Math.min(splitAmount, remainingReceivable);
    const advPart = roundN(splitAmount - recPart, 2);
    remainingReceivable = roundN(remainingReceivable - recPart, 2);

    const lines: Array<Record<string, unknown>> = [
      {
        account_code: account,
        debit: splitAmount,
        memo: `تحصيل من عميل (دفع مجزأ) — ${stored}`,
      },
    ];
    if (recPart > 0) {
      lines.push({
        account_code: "1211",
        credit: recPart,
        memo: "تحصيل ذمة عميل",
        partner_type: "customer",
        partner_id: input.customerId,
      });
    }
    if (advPart > 0) {
      lines.push({
        account_code: "2121",
        credit: advPart,
        memo: "دفعة مقدمة من عميل (التزام متداول)",
        partner_type: "customer",
        partner_id: input.customerId,
      });
    }
    await createJournalEntry(tx, {
      memo: `تحصيل من عميل — ${input.note?.trim() || ""}`,
      entryDate: docDate,
      sourceType: "customer_payment",
      sourceId: paymentId,
      actorId: userId,
      lines,
    });
  }

  if (directAllocation) {
    await creditInvoicePayment(tx, allocatedInvoiceId!, total);
  } else if (requestedInvoice !== null) {
    const overflow = roundN(total - (requestedInvoice.total - requestedInvoice.paid), 2);
    await creditInvoicePayment(
      tx,
      requestedInvoice.id,
      requestedInvoice.total - requestedInvoice.paid,
    );
    const rest = openInvoices.filter((inv) => inv.id !== requestedInvoice.id);
    await applyAdvanceAllocation(tx, rest, overflow);
  } else {
    await applyAdvanceAllocation(tx, openInvoices, remaining);
  }
  for (const recorded of recordedPayments) {
    await persistCustomerPaymentAllocationsForAmount(tx, {
      customerId: input.customerId,
      paymentId: recorded.paymentId,
      amount: recorded.amount,
      invoices: openInvoices,
      createdBy: userId,
      preferredInvoiceId: input.invoiceId ?? null,
    });
  }
  remaining = 0;

  await recalculateCustomerBalance(
    tx,
    input.customerId,
    `تحصيل مجزأ — ${lastId ?? ""}`,
    "document_repost",
  );

  return lastId!;
}

export function recordCustomerPaymentSplits(
  session: ServerSession,
  input: RecordCustomerPaymentSplitsInput,
): Promise<{ paymentId: string; receiptNumber: string }> {
  return withTransaction(async (tx) => {
    const receiptNumber = await nextCustomerReceiptNumber(tx);
    const paymentId = await recordCustomerPaymentSplitsInner(tx, session, input);
    return { paymentId, receiptNumber };
  });
}

// ── record_customer_advance_payment ─────────────────────────────────────────

export interface RecordCustomerAdvancePaymentInput {
  customerId: string;
  amount: number;
  method: string;
  paymentMethodId?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentReference?: string | null;
  paymentDate?: string | null;
  note?: string | null;
}

export async function recordCustomerAdvancePaymentInner(
  tx: PoolClient,
  session: ServerSession,
  input: RecordCustomerAdvancePaymentInput,
): Promise<string> {
  const userId = session.userId;
  await assertPaymentRole(tx, session);
  if (!input.customerId || (input.amount ?? 0) <= 0) {
    throw new BusinessRuleError("A customer and a positive advance amount are required");
  }

  const methodId = input.paymentMethodId ?? input.method;
  const storedMethod = await resolveWritablePaymentMethod(
    tx,
    methodId,
    "customer_collection",
    true,
  );
  const vessel = await resolveSettlementVessel(tx, {
    method: storedMethod,
    paymentMethodId: methodId,
    cashboxId: input.cashboxId,
    bankAccountId: input.bankAccountId,
  });
  const account = await resolveDocumentSettlementAccount(
    tx,
    storedMethod,
    vessel.cashboxId,
    vessel.bankAccountId,
    methodId,
  );
  if (!account) {
    throw new BusinessRuleError(
      `No ledger account could be resolved for advance tender ${methodId}`,
    );
  }
  if (!(await customerActive(tx, input.customerId))) {
    throw new BusinessRuleError("Customer is unavailable");
  }
  // قفل صف العميل كما في الأصل (PERFORM ... FOR UPDATE)
  const lockedCustomerBalance = await customerBalanceLock(tx, input.customerId);
  if (lockedCustomerBalance === null) throw new BusinessRuleError("Customer is unavailable");
  const priorLedgerBalance = await customerLedgerBalance(tx, input.customerId);

  const amount = roundN(input.amount, 2);
  const docDate = input.paymentDate ?? (await businessToday(tx));
  const occurred = await occurredAt(tx, docDate);

  // Consume previously held opening/advance credit on old invoices first;
  // only then apply the newly received cash to the oldest remaining invoice.
  await applyCustomerCreditToOldInvoices(tx, {
    customerId: input.customerId,
    invoices: await openInvoicesForCustomer(tx, input.customerId),
    createdBy: userId,
    onApplied: async (allocation) => {
      await postCustomerCreditSettlementInner(tx, session, {
        customerId: input.customerId,
        invoiceId: allocation.invoiceId,
        amount: allocation.amount,
        liabilityAccountCode: allocation.liabilityAccountCode,
        entryDate: docDate,
        creditSourceType: allocation.sourceType,
        creditSourceId: allocation.sourceId,
      });
    },
  });
  const openInvoices = await openInvoicesForCustomer(tx, input.customerId);
  await applyAdvanceAllocation(tx, openInvoices, amount);

  const paymentId = await insertCustomerPayment(tx, {
    customerId: input.customerId,
    invoiceId: null,
    amount,
    paymentMethod: storedMethod,
    paymentDate: docDate,
    note: input.note?.trim() || "دفعة مقدمة",
    createdBy: userId,
    cashboxId: vessel.cashboxId,
    bankAccountId: vessel.bankAccountId,
    paymentMethodId: methodId,
    paymentReference: input.paymentReference ?? null,
    transactionType: "advance",
  });

  await persistCustomerPaymentAllocationsForAmount(tx, {
    customerId: input.customerId,
    paymentId,
    amount,
    invoices: openInvoices,
    createdBy: userId,
  });

  await insertCustomerLedgerPayment(tx, {
    customerId: input.customerId,
    credit: amount,
    referenceId: paymentId,
    occurredAt: occurred,
    createdBy: userId,
    sourceKey: `advance-payment:${paymentId}`,
    note: input.note?.trim() || "دفعة مقدمة",
    entryType: "credit",
  });

  // T-10: قيد الدفعة المقدمة — يعتمد الحساب المحلول للوعاء/الطريقة بدل الحساب العام فقط
  const currentReceivable = Math.max(0, priorLedgerBalance);
  const receivablePortion = Math.min(amount, currentReceivable);
  const advancePortion = roundN(amount - receivablePortion, 2);

  const cashAcct = account;
  let journalId: string | null = null;
  if (cashAcct) {
    const lines: Array<Record<string, unknown>> = [
      { account_code: cashAcct, debit: amount, memo: "دفعة مقدمة من عميل" },
    ];
    if (receivablePortion > 0) {
      lines.push({
        account_code: "1211",
        credit: receivablePortion,
        memo: "سداد ذمة عميل قائمة",
        partner_type: "customer",
        partner_id: input.customerId,
      });
    }
    if (advancePortion > 0) {
      lines.push({
        account_code: "2121",
        credit: advancePortion,
        memo: "دفعة مقدمة من عميل (التزام متداول)",
        partner_type: "customer",
        partner_id: input.customerId,
      });
    }
    journalId = await createJournalEntry(tx, {
      memo: "دفعة مقدمة من عميل",
      entryDate: docDate,
      sourceType: "customer_advance_payment",
      sourceId: paymentId,
      actorId: userId,
      lines,
    });
  }

  await insertAudit(tx, {
    actorId: userId,
    action: "customer_advance_payment.recorded",
    entityType: "customer",
    entityId: input.customerId,
    payload: {
      amount,
      method: storedMethod,
      payment_method_id: methodId,
      account_code: cashAcct,
      cashbox_id: vessel.cashboxId,
      bank_account_id: vessel.bankAccountId,
      payment_date: docDate,
      journal_entry_id: journalId,
    },
  });

  await recalculateCustomerBalance(
    tx,
    input.customerId,
    `دفعة مقدمة — ${paymentId}`,
    "document_repost",
  );

  return paymentId;
}

export function recordCustomerAdvancePayment(
  session: ServerSession,
  input: RecordCustomerAdvancePaymentInput,
): Promise<{ paymentId: string }> {
  return withTransaction((tx) =>
    recordCustomerAdvancePaymentInner(tx, session, input).then((r) => ({ paymentId: r })),
  );
}

// ── record_supplier_payment (الصيغة الكاملة 9-معاملات) ─────────────────────

export interface RecordSupplierPaymentInput {
  supplierId: string;
  amount: number;
  paymentMethod?: string | null;
  accountCode?: string | null;
  paymentDate?: string | null;
  notes?: string | null;
  dueDate?: string | null;
  cashboxId?: string | null;
  bankAccountId?: string | null;
}

export async function recordSupplierPaymentInner(
  tx: PoolClient,
  session: ServerSession,
  input: RecordSupplierPaymentInput,
): Promise<{
  paymentId: string;
  voucherNumber: string;
  journalEntryId: string | null;
  newBalance: number;
}> {
  const userId = session.userId;
  if (!input.supplierId) throw new BusinessRuleError("Supplier ID is required");
  if (input.amount === null || input.amount <= 0) {
    throw new BusinessRuleError(`Payment amount must be greater than zero, got ${input.amount}`);
  }
  const supplier = await supplierName(tx, input.supplierId);
  if (supplier === null) {
    throw new BusinessRuleError(`Supplier with ID ${input.supplierId} not found`);
  }

  // تطبيع طريقة الدفع لتتوافق مع مشغّل supplier_payments والكتالوج الموحّد
  const rawMethod = (input.paymentMethod ?? "cash").trim() || "cash";
  const normalizedLookup = (() => {
    const m = rawMethod.toLowerCase();
    if (m === "bank" || m === "transfer" || m === "card" || m === "cheque") {
      return "bank_transfer";
    }
    if (m === "wallet") {
      return "mobile_money";
    }
    return rawMethod;
  })();
  const canonicalMethod = await resolveWritablePaymentMethod(
    tx,
    normalizedLookup,
    "purchases",
    false,
  );
  if (canonicalMethod === "credit") {
    throw new BusinessRuleError("Credit is not a valid method for a supplier payment voucher");
  }
  const storedSupplierMethod = canonicalMethod.toUpperCase();

  // تحديد الوعاء الافتراضي بشكل متماثل (صندوق / بنك / محفظة)
  const vessel = await resolveSettlementVessel(tx, {
    method: canonicalMethod,
    paymentMethodId: normalizedLookup,
    cashboxId: input.cashboxId,
    bankAccountId: input.bankAccountId,
  });
  let resolvedCashboxId = vessel.cashboxId;
  let resolvedBankAccountId = vessel.bankAccountId;

  // تحديد الحساب المالي (مع دعم تحويل UUID إلى كود الحساب إن أُرسل خطأً)
  let account: string | null = null;
  const rawAccountInput = input.accountCode?.trim() || "";
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (rawAccountInput !== "") {
    if (UUID_RE.test(rawAccountInput)) {
      const mappedCode = await accountCodeById(tx, rawAccountInput);
      if (!mappedCode) {
        throw new BusinessRuleError("The selected settlement account is unavailable or inactive");
      }
      account = mappedCode;
    } else {
      account = rawAccountInput;
      if (!(await accountCodeExists(tx, account))) {
        throw new BusinessRuleError(`Account code ${account} does not exist in chart of accounts`);
      }
    }
    // إذا أُرسل accountCode صريحاً بدون وعاء صريح وكان لا يتطابق مع عائلة الوعاء الافتراضي، لا نربط وعاءً متعارضاً
    if (!input.cashboxId && !input.bankAccountId) {
      const expectedPrefix =
        canonicalMethod === "bank_transfer"
          ? "1111"
          : canonicalMethod === "mobile_money"
            ? "1131"
            : "1101";
      if (!account.startsWith(expectedPrefix)) {
        resolvedCashboxId = null;
        resolvedBankAccountId = null;
      }
    }
  } else if (resolvedCashboxId) {
    account = await cashboxAccountCode(tx, resolvedCashboxId);
  } else if (resolvedBankAccountId) {
    account = await bankAccountCode(tx, resolvedBankAccountId);
  }

  if (!account) {
    account =
      (await resolveDocumentSettlementAccount(
        tx,
        canonicalMethod,
        resolvedCashboxId,
        resolvedBankAccountId,
        normalizedLookup,
      )) ??
      (await paymentMethodLedgerAccount(tx, canonicalMethod)) ??
      (canonicalMethod === "bank_transfer"
        ? "1111"
        : canonicalMethod === "mobile_money"
          ? "1131"
          : "1101");
  }

  const voucherNumber = await nextSupplierVoucherNumber(tx);
  const paymentDate = input.paymentDate ?? new Date().toISOString().slice(0, 10);
  const amount = roundN(input.amount, 2);

  const paymentId = await insertSupplierPayment(tx, {
    voucherNumber,
    supplierId: input.supplierId,
    amount,
    paymentMethod: storedSupplierMethod,
    accountCode: account,
    paymentDate,
    notes: input.notes ?? null,
    createdBy: userId,
    cashboxId: resolvedCashboxId,
    bankAccountId: resolvedBankAccountId,
  });

  const currentBal = await supplierCurrentBalance(tx, input.supplierId);
  const currentPayable = Math.max(0, currentBal);
  const payablePortion = Math.min(amount, currentPayable);
  const advancePortion = roundN(amount - payablePortion, 2);

  const lines: Array<Record<string, unknown>> = [];
  if (payablePortion > 0) {
    lines.push({
      account_code: "2111",
      debit: payablePortion,
      credit: 0,
      memo: `سداد ذمة للمورد ${supplier}`,
      partner_type: "supplier",
      partner_id: input.supplierId,
    });
  }
  if (advancePortion > 0) {
    lines.push({
      account_code: "1132",
      debit: advancePortion,
      credit: 0,
      memo: `سلفة / دفعة مقدمة للمورد ${supplier} (أصل متداول)`,
      partner_type: "supplier",
      partner_id: input.supplierId,
    });
  }
  lines.push({
    account_code: account,
    debit: 0,
    credit: amount,
    memo: `سند صرف رقم ${voucherNumber} للمورد ${supplier}`,
  });

  const journalId = await createJournalEntry(tx, {
    memo: `سند صرف للمورد ${supplier} (${voucherNumber})`,
    entryDate: paymentDate,
    sourceType: "supplier_payment",
    sourceId: paymentId,
    actorId: userId,
    lines,
  });

  await setSupplierPaymentJournal(tx, paymentId, journalId);

  const newBalance = await debitSupplierBalance(tx, input.supplierId, amount);

  await insertSupplierLedgerPayment(tx, {
    supplierId: input.supplierId,
    debit: amount,
    balanceAfter: newBalance,
    referenceId: paymentId,
    dueDate: null,
    occurredAt: new Date(`${paymentDate}T00:00:00Z`),
    createdBy: userId,
    sourceKey: `supplier_payment:${paymentId}`,
    note: input.notes?.trim() || `سند صرف رقم ${voucherNumber}`,
  });

  await insertAudit(tx, {
    actorId: userId,
    action: "supplier_payment.recorded",
    entityType: "supplier_payment",
    entityId: paymentId,
    payload: {
      voucher_number: voucherNumber,
      supplier_id: input.supplierId,
      amount,
      account_code: account,
      payment_method: storedSupplierMethod,
      cashbox_id: resolvedCashboxId,
      bank_account_id: resolvedBankAccountId,
      new_balance: newBalance,
    },
  });

  return { paymentId, voucherNumber, journalEntryId: journalId, newBalance };
}

/**
 * استرداد رصيد دائن لعميل — «سحب» العميل لماله المدفوع مقدماً.
 *
 * كان هذا المسار غائباً تماماً: يمكن للعميل تكوين رصيد دائن (دفعة مقدمة أو
 * استعلامات)، ولا توجد أي طريقة لإخراجه نقداً أو تحويلاً — فيبقى المال حبيس
 * حساب العميل، وكل محاولة «تحصيل» تزيد الرصيد الدائن بدل أن تُنقصه.
 *
 * الحساب: مدين 2121 (رصيد العميل المستحق) بالمبلغ، دائن وعاء الصرف (صندوق/بنك/محفظة).
 * هذا هو عكس قيد التحصيل (Dr صندوق / Cr 1211) لأن الأثر عكسي تماماً.
 *
 * الضوابط: المبلغ لا يتجاوز الرصيد الدائن الفعلي من الدفتر، ولا يُسمح
 * باسترداد يجعل العميل مديناً (ذلك بيع أو سلفة، لا استرداد) — تشتري آجلاً
 * عبر نقطة البيع وتحاسبه تلقائياً على رصيده الدائن.
 */
export async function refundCustomerCreditInner(
  tx: PoolClient,
  session: ServerSession,
  input: {
    customerId: string;
    amount: number;
    paymentMethod?: string | null;
    paymentMethodId?: string | null;
    cashboxId?: string | null;
    bankAccountId?: string | null;
    paymentDate?: string | null;
    notes?: string | null;
  },
): Promise<{ refundId: string; receiptNumber: string; newBalance: number }> {
  const userId = session.userId;
  if (!input.customerId) throw new BusinessRuleError("Customer ID is required");
  if (!(input.amount > 0)) {
    throw new BusinessRuleError("Refund amount must be greater than zero");
  }
  if (Math.abs(input.amount - roundN(input.amount, 2)) > 0.000001) {
    throw new BusinessRuleError("Refund amount must not have more than two decimal places");
  }

  await assertPaymentRole(tx, session);

  const active = await customerActive(tx, input.customerId);
  if (!active) throw new BusinessRuleError("العميل غير موجود أو غير نشط");

  // اقفل صف العميل قبل قراءة الرصيد حتى لا ينجح استردادان متزامنان للمبلغ نفسه.
  const lockedBalance = await customerBalanceLock(tx, input.customerId);
  if (lockedBalance === null) throw new BusinessRuleError("العميل غير موجود أو غير نشط");

  // رصيد الدفتر هو المصدر: المدين (موجب) يزيد ما على العميل، الدائن (سالب) ما له.
  const ledgerBalance = await customerLedgerBalance(tx, input.customerId);
  const availableCredit = roundN(Math.max(0, -ledgerBalance), 2);
  const amount = roundN(input.amount, 2);
  if (availableCredit <= 0) {
    throw new BusinessRuleError("لا يوجد رصيد دائن لهذا العميل قابل للاسترداد");
  }
  if (amount > availableCredit + 0.005) {
    throw new BusinessRuleError(
      `المبلغ المطلوب ${amount} يتجاوز الرصيد الدائن المتاح ${availableCredit}`,
    );
  }

  // وعاء الصرف: نقداً أو تحويلاً — «آجل» ليس وسيلة استرداد.
  const rawMethod = (input.paymentMethod ?? input.paymentMethodId ?? "cash").trim() || "cash";
  const normalizedLookup = ["bank", "transfer", "card"].includes(rawMethod.toLowerCase())
    ? "bank_transfer"
    : rawMethod;
  const canonicalMethod = await resolveWritablePaymentMethod(
    tx,
    normalizedLookup,
    "customer_collection",
    false,
  );
  if (canonicalMethod === "credit") {
    throw new BusinessRuleError("الاسترداد لا يقبل «آجل» — اختر صندوقاً أو حساباً بنكياً");
  }
  if (!(["cash", "bank_transfer", "mobile_money"] as string[]).includes(canonicalMethod)) {
    throw new BusinessRuleError("الاسترداد يقبل الصندوق أو البنك أو المحفظة فقط");
  }

  const vessel = await resolveSettlementVessel(tx, {
    method: canonicalMethod,
    paymentMethodId: input.paymentMethodId ?? normalizedLookup,
    cashboxId: input.cashboxId ?? null,
    bankAccountId: input.bankAccountId ?? null,
  });

  const account =
    (await resolveDocumentSettlementAccount(
      tx,
      canonicalMethod,
      vessel.cashboxId,
      vessel.bankAccountId,
      normalizedLookup,
    )) ??
    (await paymentMethodLedgerAccount(tx, canonicalMethod)) ??
    (canonicalMethod === "bank_transfer" ? "1111" : "1101");

  const paymentDate = input.paymentDate ?? (await businessToday(tx));
  if (paymentDate > (await businessToday(tx))) {
    throw new BusinessRuleError(`A refund cannot be dated in the future (${paymentDate})`);
  }
  const receiptNumber = await nextCustomerReceiptNumber(tx);
  const occurred = await occurredAt(tx, paymentDate);
  const note = input.notes?.trim() || `استرداد رصيد دائن ${receiptNumber}`;

  // يظهر الاسترداد في سجل العميل والخزينة كحركة صرف، ويُسجل مديناً في دفتر
  // العميل لتخفيض الرصيد الدائن، مقابل قيد 2121 مديناً ووعاء الصرف دائناً.
  const refundId = await insertCustomerPayment(tx, {
    customerId: input.customerId,
    invoiceId: null,
    amount,
    paymentMethod: canonicalMethod,
    paymentDate,
    note,
    createdBy: userId,
    cashboxId: vessel.cashboxId,
    bankAccountId: vessel.bankAccountId,
    paymentMethodId: input.paymentMethodId ?? normalizedLookup,
    paymentReference: receiptNumber,
    transactionType: "refund",
  });

  await insertCustomerLedgerPayment(tx, {
    customerId: input.customerId,
    debit: amount,
    credit: 0,
    referenceId: refundId,
    occurredAt: occurred,
    createdBy: userId,
    sourceKey: `customer_refund:${refundId}`,
    note: `${note} — استرداد نقدي للعميل`,
    entryType: "credit",
  });

  const journalId = await createJournalEntry(tx, {
    memo: `استرداد رصيد دائن للعميل (${receiptNumber})`,
    entryDate: paymentDate,
    sourceType: "customer_refund",
    sourceId: refundId,
    actorId: userId,
    lines: [
      {
        account_code: "2121",
        debit: amount,
        memo: `استرداد رصيد دائن للعميل ${receiptNumber}`,
        partner_type: "customer",
        partner_id: input.customerId,
      },
      {
        account_code: account,
        credit: amount,
        memo: `صرف للعميل من ${canonicalMethod === "cash" ? "الصندوق" : canonicalMethod === "mobile_money" ? "المحفظة" : "البنك"}`,
      },
    ],
  });

  await recalculateCustomerBalance(
    tx,
    input.customerId,
    `استرداد رصيد — ${refundId}`,
    "document_repost",
  );
  // إعادة الاحتساب تُرجع unknown؛ نقرأ الرصيد المخزَّن المحدَّث من صف العميل.
  const { rows: balanceRows } = await tx.query<{ balance: string | null }>(
    "SELECT balance::text FROM public.customers WHERE id = $1::uuid",
    [input.customerId],
  );
  const newBalance = Number(balanceRows[0]?.balance ?? 0);

  await insertAudit(tx, {
    actorId: userId,
    action: "customer_refund.recorded",
    entityType: "customer_payment",
    entityId: refundId,
    payload: {
      receipt_number: receiptNumber,
      customer_id: input.customerId,
      amount,
      account_code: account,
      payment_method: canonicalMethod,
      cashbox_id: vessel.cashboxId,
      bank_account_id: vessel.bankAccountId,
      new_balance: newBalance,
      journal_entry_id: journalId,
    },
  });

  return { refundId, receiptNumber, newBalance };
}

export function refundCustomerCredit(
  session: ServerSession,
  input: Parameters<typeof refundCustomerCreditInner>[2],
) {
  return withTreasuryTransaction((tx) => refundCustomerCreditInner(tx, session, input));
}

export function recordSupplierPayment(
  session: ServerSession,
  input: RecordSupplierPaymentInput,
): Promise<{
  paymentId: string;
  voucherNumber: string;
  journalEntryId: string | null;
  newBalance: number;
}> {
  return withTransaction((tx) => recordSupplierPaymentInner(tx, session, input));
}

// ── recalculate_customer_balance (نقل كامل — 007) ───────────────────────────

export function recalcCustomerBalance(
  session: ServerSession,
  input: { customerId: string; reason?: string | null; type?: string | null },
): Promise<unknown> {
  return withTransaction(async (tx) => {
    // نفس صلاحية recalculate_all_customer_balances: مالك/مدير/محاسب
    let ok = false;
    for (const r of ["owner", "manager", "accountant"]) {
      if (await hasRole(tx, session.userId, r)) {
        ok = true;
        break;
      }
    }
    if (!ok) {
      throw new AuthorizationError(
        "Only an owner, manager or accountant may recalculate customer balances",
      );
    }
    if (!input.reason || input.reason.trim() === "") {
      throw new BusinessRuleError(
        "A reason is required before recalculating every customer balance",
      );
    }
    return recalculateCustomerBalance(
      tx,
      input.customerId,
      input.reason,
      input.type ?? "recalculation",
    );
  });
}

/** الغلاف العام الذرّي. */
export function withTreasuryTransaction<T>(fn: (tx: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(fn);
}

export { derivePaymentStatus };

// ── clear_cheque / bounce_cheque (نقل كامل — 13.2، 9b) ─────────────────────

async function lockCheque(
  tx: PoolClient,
  chequeId: string,
): Promise<{
  id: string;
  chequeNumber: string;
  status: string;
  amount: number;
  customerId: string | null;
}> {
  const { rows } = await tx.query<{
    id: string;
    cheque_number: string;
    status: string;
    amount: string;
    customer_id: string | null;
  }>(
    "SELECT id, cheque_number, status::text AS status, amount::text AS amount, customer_id FROM public.cheques_register WHERE id = $1::uuid FOR UPDATE",
    [chequeId],
  );
  if (!rows[0]) throw new BusinessRuleError("Cheque not found");
  return {
    id: rows[0].id,
    chequeNumber: rows[0].cheque_number,
    status: rows[0].status,
    amount: Number(rows[0].amount),
    customerId: rows[0].customer_id,
  };
}

async function assertChequeRole(tx: PoolClient, userId: string, action: string): Promise<void> {
  let ok = false;
  for (const r of ["owner", "manager", "accountant"]) {
    if (await hasRole(tx, userId, r)) {
      ok = true;
      break;
    }
  }
  if (!ok) {
    throw new AuthorizationError(`Only accountant, manager or owner may ${action} cheques`);
  }
}

/** تحصيل شيك — كما في الأصل حرفيًا (011): قيد Dr بنك / Cr أوراق قبض وتحديث السجل. */
export async function clearCheque(
  session: ServerSession,
  input: {
    chequeId: string;
    clearingBankAccountId: string;
    clearedDate?: string | null;
    notes?: string | null;
  },
): Promise<{
  ok: true;
  chequeId: string;
  chequeNumber: string;
  status: "CLEARED";
  journalId: string;
}> {
  return withTransaction(async (tx) => {
    const userId = session.userId;
    await assertChequeRole(tx, userId, "clear");
    const cheque = await lockCheque(tx, input.chequeId);
    if (cheque.status !== "UNDER_COLLECTION") {
      throw new BusinessRuleError(`Cheque ${cheque.chequeNumber} is already ${cheque.status}`);
    }

    const { rows: bank } = await tx.query<{ code: string | null }>(
      `SELECT a.code FROM public.company_bank_accounts b
         JOIN public.accounts a ON a.id = b.account_id
        WHERE b.id = $1::uuid`,
      [input.clearingBankAccountId],
    );
    const bankCode = bank[0]?.code ?? null;
    if (!bankCode) {
      throw new BusinessRuleError("Selected clearing bank account has no valid ledger account");
    }

    const memo = `تحصيل وإيداع شيك رقم ${cheque.chequeNumber}`;
    const journalId = await createJournalEntryInner(tx, session, {
      memo: `تحصيل شيك مصرفي رقم ${cheque.chequeNumber} — ${input.notes ?? ""}`,
      entryDate: input.clearedDate ?? new Date().toISOString().slice(0, 10),
      sourceType: "cheque_clearing",
      sourceId: cheque.id,
      isSystem: true,
      lines: [
        { account_code: bankCode, debit: cheque.amount, memo },
        {
          account_code: "1221",
          credit: cheque.amount,
          memo: `إقفال أوراق قبض — شيك رقم ${cheque.chequeNumber}`,
        },
      ],
    });

    await tx.query(
      `UPDATE public.cheques_register
          SET status = 'CLEARED', clearing_bank_account_id = $2::uuid,
              clearing_journal_entry_id = $3::uuid, cleared_at = $4::date::timestamptz,
              notes = coalesce(notes || ' | ', '') || coalesce($5, 'تم التحصيل بالبنك'), updated_at = now()
        WHERE id = $1::uuid`,
      [
        input.chequeId,
        input.clearingBankAccountId,
        journalId,
        input.clearedDate ?? new Date().toISOString().slice(0, 10),
        input.notes ?? null,
      ],
    );

    return {
      ok: true as const,
      chequeId: input.chequeId,
      chequeNumber: cheque.chequeNumber,
      status: "CLEARED" as const,
      journalId,
    };
  });
}

/** ارتداد شيك — كما في الأصل حرفيًا (011): Dr ذمم / Cr أوراق قبض + دفتر العميل. */
export async function bounceCheque(
  session: ServerSession,
  input: { chequeId: string; reason?: string | null },
): Promise<{
  ok: true;
  chequeId: string;
  chequeNumber: string;
  status: "BOUNCED";
  journalId: string | null;
}> {
  return withTransaction(async (tx) => {
    const userId = session.userId;
    await assertChequeRole(tx, userId, "bounce");
    const cheque = await lockCheque(tx, input.chequeId);
    if (cheque.status !== "UNDER_COLLECTION") {
      throw new BusinessRuleError(`Cannot bounce cheque in status ${cheque.status}`);
    }
    const reason = input.reason ?? "عدم كفاية الرصيد";

    let journalId: string | null = null;
    if (cheque.customerId !== null) {
      const lines = [
        {
          account_code: "1211",
          debit: cheque.amount,
          memo: `ارتداد شيك رقم ${cheque.chequeNumber} — ${reason}`,
        },
        {
          account_code: "1221",
          credit: cheque.amount,
          memo: `إلغاء ورقة قبض لشيك مرتد رقم ${cheque.chequeNumber}`,
        },
      ];
      journalId = await createJournalEntryInner(tx, session, {
        memo: `ارتداد شيك رقم ${cheque.chequeNumber} — ${reason}`,
        entryDate: new Date().toISOString().slice(0, 10),
        sourceType: "cheque_bounce",
        sourceId: cheque.id,
        isSystem: true,
        lines,
      });

      await tx.query(
        `INSERT INTO public.customer_ledger
           (customer_id, entry_type, debit, reference_id, reference_type, occurred_at, created_by, source_key, note)
         VALUES ($1::uuid, 'adjustment', $2::numeric, $3::uuid, 'cheque_bounce', now(), $4::uuid, $5, $6)
         ON CONFLICT (source_key) DO NOTHING`,
        [
          cheque.customerId,
          cheque.amount,
          cheque.id,
          userId,
          `cheque_bounce:${cheque.id}`,
          `ارتداد شيك رقم ${cheque.chequeNumber}`,
        ],
      );
    }

    await tx.query(
      `UPDATE public.cheques_register
          SET status = 'BOUNCED', notes = coalesce(notes || ' | ', '') || 'مرتد: ' || $2, updated_at = now()
        WHERE id = $1::uuid`,
      [input.chequeId, reason],
    );

    return {
      ok: true as const,
      chequeId: input.chequeId,
      chequeNumber: cheque.chequeNumber,
      status: "BOUNCED" as const,
      journalId,
    };
  });
}

// ── سندات القبض والصرف العامة — المرحلة الثالثة ─────────────────────────────
export {
  saveTreasuryVoucherDraftInner,
  postTreasuryVoucherInner,
  reverseTreasuryVoucherInner,
  saveTreasuryVoucherDraft,
  postTreasuryVoucher,
  reverseTreasuryVoucher,
} from "./treasury-vouchers.usecases";
