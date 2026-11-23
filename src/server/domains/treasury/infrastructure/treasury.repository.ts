/**
 * مستودع الخزينة — المرحلة 7 (ADR-004: SQL داخل infrastructure فقط).
 * يعيد إنتاج الوصول للبيانات كما في دوال 007/011 الأصلية (record_customer_payment،
 * record_customer_payment_splits، record_customer_advance_payment،
 * record_supplier_payment، recalculate_customer_balance، customer_balance_lock)
 * مع الحفاظ على الترتيب والأقفال حرفيًا.
 *
 * اعتماديات انتقالية (موثقة في DECISIONS-LOG):
 *  - create_journal_entry (المحاسبة) — حتى المرحلة 9.
 *  - resolve_writable_payment_method / resolve_document_settlement_account /
 *    payment_method_ledger_account تبقى في القاعدة (كتالوج طرق الدفع ومشغلاته).
 */
import type { PoolClient } from "pg";
import { roundN } from "@/server/domains/stock/infrastructure/stock.repository";

export interface JournalLineInput {
  account_code: string;
  debit?: number;
  credit?: number;
  partner_type?: string | null;
  partner_id?: string | null;
  memo?: string | null;
}

export async function hasRole(tx: PoolClient, userId: string, role: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    "SELECT public.has_role($1::uuid, $2::public.app_role) AS ok",
    [userId, role],
  );
  return rows[0]?.ok === true;
}

/** اليوم/اللحظة/التوقيت التشغيلي — تبقى في القاعدة (مصدر واحد للضبط). */
export async function businessToday(tx: PoolClient): Promise<string> {
  const { rows } = await tx.query<{ d: string }>("SELECT public.business_today()::text AS d");
  return rows[0].d;
}

export async function businessNow(tx: PoolClient): Promise<Date> {
  const { rows } = await tx.query<{ t: string }>("SELECT public.business_now()::text AS t");
  return new Date(rows[0].t);
}

export async function businessTimestamp(
  tx: PoolClient,
  date: string,
  time = "00:00",
): Promise<Date> {
  const { rows } = await tx.query<{ t: string }>(
    "SELECT public.business_timestamp($1::date, $2::time)::text AS t",
    [date, time],
  );
  return new Date(rows[0].t);
}

export async function resolveWritablePaymentMethod(
  tx: PoolClient,
  value: string,
  context: string,
  strictContext: boolean,
): Promise<string> {
  const { rows } = await tx.query<{ m: string }>(
    "SELECT public.resolve_writable_payment_method($1::text, $2::text, $3::boolean)::text AS m",
    [value, context, strictContext],
  );
  return rows[0].m;
}

export async function paymentMethodLedgerAccount(
  tx: PoolClient,
  stored: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ a: string | null }>(
    "SELECT public.payment_method_ledger_account($1::text)::text AS a",
    [stored],
  );
  return rows[0]?.a ?? null;
}

export async function resolveDocumentSettlementAccount(
  tx: PoolClient,
  storedMethod: string,
  cashboxId: string | null,
  bankAccountId: string | null,
  methodId: string | null,
): Promise<string | null> {
  const { rows } = await tx.query<{ a: string | null }>(
    "SELECT public.resolve_document_settlement_account($1::text, $2::uuid, $3::uuid, $4::text)::text AS a",
    [storedMethod, cashboxId, bankAccountId, methodId],
  );
  return rows[0]?.a ?? null;
}

export async function defaultCashboxId(tx: PoolClient): Promise<string | null> {
  const { rows } = await tx.query<{ id: string | null }>(
    `SELECT id::text
       FROM public.cashboxes
      WHERE is_active = true
      ORDER BY is_default DESC, created_at ASC, id ASC
      LIMIT 1`,
  );
  return rows[0]?.id ?? null;
}

export async function defaultBankAccountId(
  tx: PoolClient,
  kind: "BANK" | "WALLET" = "BANK",
): Promise<string | null> {
  const { rows } = await tx.query<{ id: string | null }>(
    `SELECT id::text
       FROM public.company_bank_accounts
      WHERE is_active = true
        AND kind = $1
      ORDER BY is_default DESC, created_at ASC, id ASC
      LIMIT 1`,
    [kind],
  );
  return rows[0]?.id ?? null;
}

export async function resolveBankAccountKind(
  tx: PoolClient,
  bankAccountId: string,
): Promise<"BANK" | "WALLET" | null> {
  const { rows } = await tx.query<{ kind: string | null }>(
    `SELECT kind FROM public.company_bank_accounts WHERE id = $1::uuid`,
    [bankAccountId],
  );
  const kind = rows[0]?.kind?.toUpperCase();
  if (kind === "WALLET" || kind === "BANK") return kind;
  return null;
}

export async function accountCodeById(tx: PoolClient, accountId: string): Promise<string | null> {
  const { rows } = await tx.query<{ code: string | null }>(
    `SELECT code
       FROM public.accounts
      WHERE id = $1::uuid
        AND is_active = true
        AND is_postable = true`,
    [accountId],
  );
  return rows[0]?.code ?? null;
}

export async function isCashboxActive(tx: PoolClient, cashboxId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.cashboxes c
        WHERE c.id = $1::uuid AND c.is_active = true
     ) AS ok`,
    [cashboxId],
  );
  return rows[0]?.ok === true;
}

export async function isBankAccountActive(tx: PoolClient, bankAccountId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM public.company_bank_accounts b
        WHERE b.id = $1::uuid AND b.is_active = true
     ) AS ok`,
    [bankAccountId],
  );
  return rows[0]?.ok === true;
}

export type SettlementLedgerKind = "CASH" | "BANK" | "WALLET" | "CARD" | "CREDIT" | "OTHER";

export async function paymentMethodLedgerKind(
  tx: PoolClient,
  methodOrId: string | null | undefined,
): Promise<SettlementLedgerKind | null> {
  const raw = (methodOrId ?? "").trim().toLowerCase();
  if (!raw) return null;

  if (raw === "credit") return "CREDIT";
  if (raw === "split" || raw === "cheque") return "OTHER";

  const { rows } = await tx.query<{ kind: string | null }>(
    `SELECT m.ledger_kind AS kind
       FROM public.payment_methods m
      WHERE m.id = coalesce(public.payment_method_resolve_id($1::text), $1::text)
      LIMIT 1`,
    [raw],
  );
  const dbKind = rows[0]?.kind?.toUpperCase();
  if (
    dbKind === "CASH" ||
    dbKind === "BANK" ||
    dbKind === "WALLET" ||
    dbKind === "CARD" ||
    dbKind === "CREDIT" ||
    dbKind === "OTHER"
  ) {
    return dbKind;
  }

  if (raw === "cash") return "CASH";
  if (raw === "card") return "CARD";
  if (raw === "bank_transfer" || raw === "bank" || raw === "transfer") return "BANK";
  if (raw === "mobile_money" || raw === "wallet") return "WALLET";
  return null;
}

export async function resolveSettlementVessel(
  tx: PoolClient,
  args: {
    method: string;
    paymentMethodId?: string | null;
    cashboxId?: string | null;
    bankAccountId?: string | null;
  },
): Promise<{ cashboxId: string | null; bankAccountId: string | null }> {
  const kind =
    (await paymentMethodLedgerKind(tx, args.paymentMethodId)) ??
    (await paymentMethodLedgerKind(tx, args.method));

  if (kind === "CREDIT" || kind === "OTHER") {
    return { cashboxId: null, bankAccountId: null };
  }
  if (kind === "CASH") {
    return {
      cashboxId: args.cashboxId || (await defaultCashboxId(tx)),
      bankAccountId: null,
    };
  }
  if (kind === "BANK" || kind === "CARD") {
    return {
      cashboxId: null,
      bankAccountId: args.bankAccountId || (await defaultBankAccountId(tx, "BANK")),
    };
  }
  if (kind === "WALLET") {
    return {
      cashboxId: null,
      bankAccountId: args.bankAccountId || (await defaultBankAccountId(tx, "WALLET")),
    };
  }
  return {
    cashboxId: args.cashboxId ?? null,
    bankAccountId: args.bankAccountId ?? null,
  };
}

/** قفل صف العميل — يبقى في القاعدة (نفس دلالات الأصل: FOR UPDATE) ويُستدعى انتقاليًا. */
export async function customerBalanceLock(
  tx: PoolClient,
  customerId: string | null,
): Promise<number | null> {
  if (customerId === null) return null;
  const { rows } = await tx.query<{ balance: string | null }>(
    "SELECT public.customer_balance_lock($1::uuid)::text AS balance",
    [customerId],
  );
  return rows[0]?.balance !== undefined && rows[0]?.balance !== null
    ? Number(rows[0].balance)
    : null;
}

export async function customerLedgerBalance(tx: PoolClient, customerId: string): Promise<number> {
  const { rows } = await tx.query<{ b: string }>(
    `SELECT round(coalesce(sum(l.debit - l.credit), 0), 2)::text AS b
       FROM public.customer_ledger l WHERE l.customer_id = $1::uuid`,
    [customerId],
  );
  return Number(rows[0]?.b ?? 0);
}

export async function customerActive(tx: PoolClient, customerId: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM public.customers WHERE id = $1::uuid AND is_active = true) AS ok",
    [customerId],
  );
  return rows[0]?.ok === true;
}

export interface InvoiceLockRow {
  id: string;
  customerId: string | null;
  total: number;
  paid: number;
}

export async function lockInvoiceById(
  tx: PoolClient,
  invoiceId: string,
): Promise<InvoiceLockRow | null> {
  const { rows } = await tx.query<{
    id: string;
    customer_id: string | null;
    total: string | null;
    paid: string | null;
  }>(
    `SELECT id::text, customer_id::text, total::text, paid::text
       FROM public.sales_invoices WHERE id = $1::uuid FOR UPDATE`,
    [invoiceId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    customerId: r.customer_id,
    total: Number(r.total ?? 0),
    paid: Number(r.paid ?? 0),
  };
}

/** الفواتير المفتوحة للعميل بتوزيع تلقائي — نفس ترتيب الأصل (created_at, id). */
export async function openInvoicesForCustomer(
  tx: PoolClient,
  customerId: string,
): Promise<Array<{ id: string; total: number; paid: number }>> {
  const { rows } = await tx.query<{ id: string; total: string; paid: string }>(
    `SELECT id::text, total::text, paid::text
       FROM public.sales_invoices
      WHERE customer_id = $1::uuid AND total > paid
        AND status NOT IN ('cancelled'::public.invoice_status, 'returned'::public.invoice_status)
      ORDER BY created_at ASC, id ASC
      FOR UPDATE`,
    [customerId],
  );
  return rows.map((r) => ({ id: r.id, total: Number(r.total), paid: Number(r.paid) }));
}

export async function customerOutstandingOnInvoices(
  tx: PoolClient,
  customerId: string,
): Promise<number> {
  const { rows } = await tx.query<{ o: string }>(
    `SELECT round(coalesce(sum(total - paid), 0), 2)::text AS o
       FROM public.sales_invoices
      WHERE customer_id = $1::uuid AND total > paid
        AND status NOT IN ('cancelled'::public.invoice_status, 'returned'::public.invoice_status)`,
    [customerId],
  );
  return Number(rows[0]?.o ?? 0);
}

export function derivePaymentStatus(paid: number, total: number): string {
  if (paid <= 0) return "unpaid";
  if (paid >= total) return "paid";
  return "partial";
}

export interface InsertCustomerPaymentArgs {
  customerId: string;
  invoiceId: string | null;
  amount: number;
  paymentMethod: string;
  paymentDate: string;
  note: string | null;
  createdBy: string;
  cashboxId: string | null;
  bankAccountId: string | null;
  paymentMethodId: string | null;
  paymentReference: string | null;
  transactionType?: "receipt" | "advance" | "refund";
}

export async function insertCustomerPayment(
  tx: PoolClient,
  a: InsertCustomerPaymentArgs,
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO public.customer_payments (
       customer_id, invoice_id, amount, payment_method, payment_date, note, created_by,
       cashbox_id, bank_account_id, payment_method_id, payment_reference, transaction_type,
       allocation_tracking
     )
     VALUES ($1::uuid, $2::uuid, $3::numeric, $4::public.payment_method, $5::date, $6,
             $7::uuid, $8::uuid, $9::uuid, $10, $11, $12, true)
     RETURNING id::text AS id`,
    [
      a.customerId,
      a.invoiceId,
      a.amount,
      a.paymentMethod,
      a.paymentDate,
      a.note,
      a.createdBy,
      a.cashboxId,
      a.bankAccountId,
      a.paymentMethodId,
      a.paymentReference,
      a.transactionType ?? "receipt",
    ],
  );
  return rows[0].id;
}

export async function nextCustomerReceiptNumber(tx: PoolClient): Promise<string> {
  try {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('customer_payment') AS n",
    );
    if (rows[0]?.n) return rows[0].n;
  } catch {
    // fallback if sequence or function is absent
  }
  const year = new Date().getFullYear();
  try {
    const { rows } = await tx.query<{ c: string }>(
      "SELECT count(*) + 1 AS c FROM public.customer_payments",
    );
    const count = String(rows[0]?.c || 1).padStart(4, "0");
    return `REC-${year}-${count}`;
  } catch {
    return `REC-${year}-${Date.now().toString().slice(-4)}`;
  }
}

export async function insertCustomerLedgerPayment(
  tx: PoolClient,
  args: {
    customerId: string;
    credit: number;
    debit?: number;
    referenceId: string;
    occurredAt: Date;
    createdBy: string;
    sourceKey: string;
    note: string;
    entryType?: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO public.customer_ledger(
       customer_id, entry_type, debit, credit, reference_id, reference_type,
       occurred_at, created_by, source_key, note
     )
     VALUES ($1::uuid, $2::text, $3::numeric, $4::numeric, $5::uuid, 'customer_payment', $6, $7::uuid, $8::text, $9::text)
     ON CONFLICT (source_key) DO NOTHING`,
    [
      args.customerId,
      args.entryType ?? "payment",
      args.debit ?? 0,
      args.credit,
      args.referenceId,
      args.occurredAt,
      args.createdBy,
      args.sourceKey,
      args.note,
    ],
  );
}

export async function supplierCurrentBalance(tx: PoolClient, supplierId: string): Promise<number> {
  const { rows } = await tx.query<{ balance: string | null }>(
    `SELECT balance::text FROM public.suppliers WHERE id = $1::uuid`,
    [supplierId],
  );
  return Number(rows[0]?.balance ?? 0);
}

export async function customerCurrentBalance(tx: PoolClient, customerId: string): Promise<number> {
  const { rows } = await tx.query<{ balance: string | null }>(
    `SELECT balance::text FROM public.customers WHERE id = $1::uuid`,
    [customerId],
  );
  return Number(rows[0]?.balance ?? 0);
}

export async function insertChequeRegister(
  tx: PoolClient,
  args: {
    chequeNumber: string;
    bankName: string | null;
    drawerName: string | null;
    dueDate: string | null;
    amount: number;
    customerId: string;
    invoiceId: string | null;
    paymentId: string | null;
    notes: string | null;
    createdBy: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO public.cheques_register (
       cheque_number, bank_name, drawer_name, due_date, amount, status,
       customer_id, invoice_id, payment_id, notes, created_by
     )
     VALUES ($1, $2, $3, $4::date, $5::numeric, 'UNDER_COLLECTION',
             $6::uuid, $7::uuid, $8::uuid, $9, $10::uuid)`,
    [
      args.chequeNumber,
      args.bankName ?? "شيك مصرفي",
      args.drawerName,
      args.dueDate,
      args.amount,
      args.customerId,
      args.invoiceId,
      args.paymentId,
      args.notes,
      args.createdBy,
    ],
  );
}

export async function creditInvoicePayment(
  tx: PoolClient,
  invoiceId: string,
  amount: number,
): Promise<void> {
  await tx.query(
    `UPDATE public.sales_invoices
        SET paid = paid + $2::numeric,
            status = 'confirmed'::public.invoice_status,
            payment_status = public.derive_payment_status(paid + $2::numeric, total),
            updated_at = now()
      WHERE id = $1::uuid`,
    [invoiceId, amount],
  );
}

/** توزيع تلقائي على الفواتير المفتوحة — يقرأ الحالة بعد التحديث (كما الأصل). */
export async function applyAdvanceAllocation(
  tx: PoolClient,
  invoices: Array<{ id: string; total: number; paid: number }>,
  remaining: number,
): Promise<void> {
  let rem = remaining;
  for (const inv of invoices) {
    if (rem <= 0) break;
    const allocation = Math.min(rem, inv.total - inv.paid);
    if (allocation <= 0) continue;
    const newPaid = roundN(inv.paid + allocation, 2);
    await tx.query(
      `UPDATE public.sales_invoices
          SET paid = round(paid + $2::numeric, 2),
              status = 'confirmed'::public.invoice_status,
              payment_status = public.derive_payment_status(round(paid + $2::numeric, 2), total),
              updated_at = now()
        WHERE id = $1::uuid`,
      [inv.id, newPaid - inv.paid],
    );
    rem = roundN(rem - allocation, 2);
  }
}

/** Persist a receipt's actual invoice allocation; this record never changes when invoice balances change. */
export async function persistCustomerPaymentAllocation(
  tx: PoolClient,
  args: {
    customerId: string;
    paymentId: string;
    invoiceId: string;
    amount: number;
    createdBy: string;
  },
): Promise<void> {
  if (args.amount <= 0) return;
  await tx.query(
    `INSERT INTO public.customer_payment_allocations
       (customer_id, payment_id, invoice_id, amount, created_by)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::numeric, $5::uuid)
     ON CONFLICT (payment_id, invoice_id) DO NOTHING`,
    [args.customerId, args.paymentId, args.invoiceId, roundN(args.amount, 2), args.createdBy],
  );
}

export async function persistCustomerPaymentAllocationsForAmount(
  tx: PoolClient,
  args: {
    customerId: string;
    paymentId: string;
    amount: number;
    invoices: Array<{ id: string; total: number; paid: number }>;
    createdBy: string;
    preferredInvoiceId?: string | null;
  },
): Promise<void> {
  let remaining = roundN(args.amount, 2);
  const ordered = args.preferredInvoiceId
    ? [
        ...args.invoices.filter((invoice) => invoice.id === args.preferredInvoiceId),
        ...args.invoices.filter((invoice) => invoice.id !== args.preferredInvoiceId),
      ]
    : args.invoices;
  for (const invoice of ordered) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, Math.max(0, invoice.total - invoice.paid));
    if (take <= 0) continue;
    await persistCustomerPaymentAllocation(tx, {
      customerId: args.customerId,
      paymentId: args.paymentId,
      invoiceId: invoice.id,
      amount: take,
      createdBy: args.createdBy,
    });
    invoice.paid = roundN(invoice.paid + take, 2);
    remaining = roundN(remaining - take, 2);
  }
}

interface OpeningCreditSource {
  id: string;
  available: number;
  liabilityAccountCode: string;
}

async function availableCustomerOpeningCredits(
  tx: PoolClient,
  customerId: string,
): Promise<OpeningCreditSource[]> {
  const { rows } = await tx.query<{
    id: string;
    credit: string;
    allocated: string;
    effective_date: string;
    liability_account_code: string;
  }>(
    `SELECT source.id::text, source.effective_date::text,
            coalesce((SELECT max(nullif(line.ledger_account_code, ''))
                        FROM public.opening_balance_lines line
                       WHERE line.document_id = source.id
                         AND line.customer_id = $1::uuid
                         AND line.section = 'RECEIVABLE' AND line.side = 'CREDIT'), '2121')
              AS liability_account_code,
            coalesce(sum(l.credit - l.debit), 0)::text AS credit,
            coalesce((SELECT sum(a.amount)
                        FROM public.customer_opening_credit_allocations a
                       WHERE a.opening_balance_id = source.id), 0)::text AS allocated
       FROM public.customer_ledger l
       LEFT JOIN public.opening_balance_documents reversal
         ON l.reference_type = 'opening_balance_reversal'
        AND reversal.id = l.reference_id
       JOIN public.opening_balance_documents source
         ON source.id = coalesce(reversal.reverses_document_id, l.reference_id)
      WHERE l.customer_id = $1::uuid
        AND l.reference_type IN ('opening_balance', 'opening_balance_reversal')
      GROUP BY source.id, source.effective_date
      ORDER BY source.effective_date, source.id`,
    [customerId],
  );
  const { rows: legacyRows } = await tx.query<{ untracked_opening_use: string }>(
    `SELECT greatest(0,
       coalesce((SELECT sum(l.debit - l.credit)
                   FROM public.customer_ledger l
                  WHERE l.customer_id = $1::uuid
                    AND l.source_key LIKE 'advance_settle:%'), 0)
       - coalesce((SELECT sum(a.amount)
                     FROM public.customer_payment_allocations a
                     JOIN public.customer_ledger l
                       ON l.reference_type = 'sales_invoice'
                      AND l.reference_id = a.invoice_id
                      AND l.source_key LIKE 'advance_settle:%'
                    WHERE a.customer_id = $1::uuid), 0)
       - coalesce((SELECT sum(a.amount)
                     FROM public.customer_opening_credit_allocations a
                     JOIN public.customer_ledger l
                       ON l.reference_type = 'sales_invoice'
                      AND l.reference_id = a.invoice_id
                      AND l.source_key LIKE 'advance_settle:%'
                    WHERE a.customer_id = $1::uuid), 0)
     )::text AS untracked_opening_use`,
    [customerId],
  );
  let legacyUse = Number(legacyRows[0]?.untracked_opening_use ?? 0);
  return rows.flatMap((row) => {
    let available = Math.max(0, Number(row.credit) - Number(row.allocated));
    const legacyTake = Math.min(available, legacyUse);
    available = roundN(available - legacyTake, 2);
    legacyUse = roundN(legacyUse - legacyTake, 2);
    return available > 0
      ? [{ id: row.id, available, liabilityAccountCode: row.liability_account_code }]
      : [];
  });
}

async function persistOpeningCreditAllocation(
  tx: PoolClient,
  args: {
    customerId: string;
    sourceId: string;
    invoiceId: string;
    amount: number;
    createdBy: string;
  },
): Promise<void> {
  if (args.amount <= 0) return;
  await tx.query(
    `INSERT INTO public.customer_opening_credit_allocations
       (customer_id, opening_balance_id, invoice_id, amount, created_by)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::numeric, $5::uuid)
     ON CONFLICT (opening_balance_id, invoice_id)
     DO UPDATE SET amount = customer_opening_credit_allocations.amount + EXCLUDED.amount`,
    [args.customerId, args.sourceId, args.invoiceId, roundN(args.amount, 2), args.createdBy],
  );
}

/** Apply unused customer credit to old invoices in FIFO order without another ledger movement. */
export async function applyCustomerCreditToOldInvoices(
  tx: PoolClient,
  args: {
    customerId: string;
    invoices: Array<{ id: string; total: number; paid: number }>;
    createdBy: string;
    onApplied?: (allocation: {
      invoiceId: string;
      amount: number;
      sourceId: string;
      sourceType: "opening_balance" | "customer_payment";
      liabilityAccountCode: string;
    }) => Promise<void>;
  },
): Promise<number> {
  const sources = await availableCustomerOpeningCredits(tx, args.customerId);
  const { rows: payments } = await tx.query<{
    id: string;
    amount: string;
    allocated: string;
  }>(
    `SELECT p.id::text, p.amount::text,
            coalesce((SELECT sum(a.amount)
                        FROM public.customer_payment_allocations a
                       WHERE a.payment_id = p.id), 0)::text AS allocated
       FROM public.customer_payments p
      WHERE p.customer_id = $1::uuid AND p.allocation_tracking = true
        AND p.transaction_type <> 'refund'
        AND p.amount > coalesce((SELECT sum(a.amount)
                                  FROM public.customer_payment_allocations a
                                 WHERE a.payment_id = p.id), 0)
      ORDER BY p.payment_date, p.created_at, p.id
      FOR UPDATE OF p`,
    [args.customerId],
  );
  const paymentSources = payments.map((payment) => ({
    id: payment.id,
    available: roundN(Number(payment.amount) - Number(payment.allocated), 2),
    liabilityAccountCode: "2121",
  }));
  let appliedTotal = 0;
  for (const invoice of args.invoices) {
    let invoiceRemaining = roundN(Math.max(0, invoice.total - invoice.paid), 2);
    for (const source of sources) {
      if (invoiceRemaining <= 0) break;
      const take = roundN(Math.min(invoiceRemaining, source.available), 2);
      if (take <= 0) continue;
      await persistOpeningCreditAllocation(tx, {
        customerId: args.customerId,
        sourceId: source.id,
        invoiceId: invoice.id,
        amount: take,
        createdBy: args.createdBy,
      });
      await creditInvoicePayment(tx, invoice.id, take);
      await args.onApplied?.({
        invoiceId: invoice.id,
        amount: take,
        sourceId: source.id,
        sourceType: "opening_balance",
        liabilityAccountCode: source.liabilityAccountCode,
      });
      invoice.paid = roundN(invoice.paid + take, 2);
      invoiceRemaining = roundN(invoiceRemaining - take, 2);
      source.available = roundN(source.available - take, 2);
      appliedTotal = roundN(appliedTotal + take, 2);
    }
    for (const payment of paymentSources) {
      if (invoiceRemaining <= 0) break;
      const take = roundN(Math.min(invoiceRemaining, payment.available), 2);
      if (take <= 0) continue;
      await persistCustomerPaymentAllocation(tx, {
        customerId: args.customerId,
        paymentId: payment.id,
        invoiceId: invoice.id,
        amount: take,
        createdBy: args.createdBy,
      });
      await creditInvoicePayment(tx, invoice.id, take);
      await args.onApplied?.({
        invoiceId: invoice.id,
        amount: take,
        sourceId: payment.id,
        sourceType: "customer_payment",
        liabilityAccountCode: payment.liabilityAccountCode,
      });
      invoice.paid = roundN(invoice.paid + take, 2);
      invoiceRemaining = roundN(invoiceRemaining - take, 2);
      payment.available = roundN(payment.available - take, 2);
      appliedTotal = roundN(appliedTotal + take, 2);
    }
  }
  return appliedTotal;
}

/** Attribute advance credit consumed by an invoice to opening credit, then receipt vouchers. */
export async function allocateCustomerCreditToInvoice(
  tx: PoolClient,
  args: { customerId: string; invoiceId: string; amount: number; createdBy: string },
): Promise<number> {
  const sources = await availableCustomerOpeningCredits(tx, args.customerId);
  let remaining = roundN(args.amount, 2);
  for (const source of sources) {
    if (remaining <= 0) break;
    const take = roundN(Math.min(remaining, source.available), 2);
    if (take <= 0) continue;
    await persistOpeningCreditAllocation(tx, {
      customerId: args.customerId,
      sourceId: source.id,
      invoiceId: args.invoiceId,
      amount: take,
      createdBy: args.createdBy,
    });
    source.available = roundN(source.available - take, 2);
    remaining = roundN(remaining - take, 2);
  }
  if (remaining <= 0) return 0;
  const { rows } = await tx.query<{ id: string; amount: string; allocated: string }>(
    `SELECT p.id::text, p.amount::text,
            coalesce((SELECT sum(a.amount) FROM public.customer_payment_allocations a
                       WHERE a.payment_id = p.id), 0)::text AS allocated
       FROM public.customer_payments p
      WHERE p.customer_id = $1::uuid AND p.allocation_tracking = true
        AND p.transaction_type <> 'refund'
        AND p.amount > coalesce((SELECT sum(a.amount) FROM public.customer_payment_allocations a
                                  WHERE a.payment_id = p.id), 0)
      ORDER BY p.payment_date, p.created_at, p.id
      FOR UPDATE OF p`,
    [args.customerId],
  );
  let allocatedTotal = 0;
  for (const payment of rows) {
    if (remaining <= 0) break;
    const available = roundN(Number(payment.amount) - Number(payment.allocated), 2);
    const take = Math.min(remaining, available);
    if (take <= 0) continue;
    await persistCustomerPaymentAllocation(tx, {
      customerId: args.customerId,
      paymentId: payment.id,
      invoiceId: args.invoiceId,
      amount: take,
      createdBy: args.createdBy,
    });
    remaining = roundN(remaining - take, 2);
    allocatedTotal = roundN(allocatedTotal + take, 2);
  }
  return allocatedTotal;
}

export async function createJournalEntry(
  tx: PoolClient,
  args: {
    memo: string;
    entryDate: string;
    sourceType: string;
    sourceId: string;
    lines: Array<Record<string, unknown>>;
    actorId: string;
  },
): Promise<string | null> {
  // المرحلة 9: القيد عبر النطاق الجديد بدل دالة القاعدة (باستثناء المرتدعات).
  const { createJournalEntryInner } =
    await import("@/server/domains/accounting/application/accounting.usecases");
  return createJournalEntryInner(
    tx,
    { userId: args.actorId, claims: { sub: args.actorId, role: "authenticated" } },
    {
      memo: args.memo,
      entryDate: args.entryDate,
      sourceType: args.sourceType,
      sourceId: args.sourceId,
      isSystem: true,
      lines: args.lines as never,
    },
  );
}

export async function insertAudit(
  tx: PoolClient,
  args: {
    actorId: string;
    action: string;
    entityType: string;
    entityId: string | null;
    payload: Record<string, unknown>;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
     VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb)`,
    [args.actorId, args.action, args.entityType, args.entityId, JSON.stringify(args.payload)],
  );
}

/** المرحلة 15: عبر تنفيذ المِجرى المنقول في مستودع المبيعات (نفس المنطق 007).
 *  نسخة القاعدة تبقى فقط لمُشغّل tg_customer_ledger_sync_balance. */
export async function recalculateCustomerBalance(
  tx: PoolClient,
  customerId: string,
  reason: string | null,
  type: string,
): Promise<unknown> {
  const { recalculateCustomerBalanceJson } =
    await import("@/server/domains/sales/infrastructure/sales.repository");
  return recalculateCustomerBalanceJson(tx, customerId, reason, type, null);
}

// ── الموردون ────────────────────────────────────────────────────────────────

export async function nextSupplierVoucherNumber(tx: PoolClient): Promise<string> {
  try {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('supplier_payment') AS n",
    );
    if (rows[0]?.n) return rows[0].n;
  } catch {
    // fall through
  }

  try {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.next_supplier_voucher_number() AS n",
    );
    if (rows[0]?.n) return rows[0].n;
  } catch {
    // fall through
  }

  try {
    const { rows } = await tx.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM public.supplier_payments",
    );
    const count = parseInt(rows[0]?.count ?? "0", 10) + 1;
    const year = new Date().getFullYear();
    return `PV-${year}-${String(count).padStart(4, "0")}`;
  } catch {
    const year = new Date().getFullYear();
    return `PV-${year}-0001`;
  }
}

export async function supplierName(tx: PoolClient, supplierId: string): Promise<string | null> {
  const { rows } = await tx.query<{ name: string | null }>(
    "SELECT name FROM public.suppliers WHERE id = $1::uuid",
    [supplierId],
  );
  return rows[0]?.name ?? null;
}

export async function accountCodeExists(tx: PoolClient, code: string): Promise<boolean> {
  const { rows } = await tx.query<{ ok: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM public.accounts WHERE code = $1) AS ok",
    [code],
  );
  return rows[0]?.ok === true;
}

export async function cashboxAccountCode(
  tx: PoolClient,
  cashboxId: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ c: string | null }>(
    `SELECT a.code FROM public.cashboxes c
       JOIN public.accounts a ON a.id = c.account_id
      WHERE c.id = $1::uuid`,
    [cashboxId],
  );
  return rows[0]?.c ?? null;
}

export async function bankAccountCode(
  tx: PoolClient,
  bankAccountId: string,
): Promise<string | null> {
  const { rows } = await tx.query<{ c: string | null }>(
    `SELECT a.code FROM public.company_bank_accounts b
       JOIN public.accounts a ON a.id = b.account_id
      WHERE b.id = $1::uuid`,
    [bankAccountId],
  );
  return rows[0]?.c ?? null;
}

export interface InsertSupplierPaymentArgs {
  voucherNumber: string;
  supplierId: string;
  amount: number;
  paymentMethod: string;
  accountCode: string;
  paymentDate: string;
  notes: string | null;
  createdBy: string;
  cashboxId: string | null;
  bankAccountId: string | null;
}

export async function insertSupplierPayment(
  tx: PoolClient,
  a: InsertSupplierPaymentArgs,
): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO public.supplier_payments (
       voucher_number, supplier_id, amount, payment_method, account_code,
       payment_date, notes, created_by, cashbox_id, bank_account_id
     )
     VALUES ($1, $2::uuid, $3::numeric, $4, $5, $6::date, $7, $8::uuid, $9::uuid, $10::uuid)
     RETURNING id::text AS id`,
    [
      a.voucherNumber,
      a.supplierId,
      roundN(a.amount, 2).toFixed(2),
      a.paymentMethod,
      a.accountCode,
      a.paymentDate,
      a.notes,
      a.createdBy,
      a.cashboxId,
      a.bankAccountId,
    ],
  );
  return rows[0].id;
}

export async function setSupplierPaymentJournal(
  tx: PoolClient,
  paymentId: string,
  journalId: string | null,
): Promise<void> {
  await tx.query(
    "UPDATE public.supplier_payments SET journal_entry_id = $2::uuid WHERE id = $1::uuid",
    [paymentId, journalId],
  );
}

export async function debitSupplierBalance(
  tx: PoolClient,
  supplierId: string,
  amount: number,
): Promise<number> {
  const { rows } = await tx.query<{ balance: string }>(
    `UPDATE public.suppliers
        SET balance = round(coalesce(balance, 0) - $2::numeric, 2), updated_at = now()
      WHERE id = $1::uuid
      RETURNING balance::text AS balance`,
    [supplierId, roundN(amount, 2).toFixed(2)],
  );
  return Number(rows[0].balance);
}

export async function insertSupplierLedgerPayment(
  tx: PoolClient,
  args: {
    supplierId: string;
    debit: number;
    balanceAfter: number;
    referenceId: string;
    dueDate: string | null;
    occurredAt: Date;
    createdBy: string;
    sourceKey: string;
    note: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO public.supplier_ledger (
       supplier_id, entry_type, debit, credit, balance_after,
       reference_type, reference_id, due_date, occurred_at, created_by, source_key, note
     )
     VALUES ($1::uuid, 'PAYMENT', $2::numeric, 0, $3::numeric, 'supplier_payment',
             $4::uuid, $5::date, $6, $7::uuid, $8::text, $9::text)`,
    [
      args.supplierId,
      roundN(args.debit, 2).toFixed(2),
      args.balanceAfter.toFixed(2),
      args.referenceId,
      args.dueDate,
      args.occurredAt,
      args.createdBy,
      args.sourceKey,
      args.note,
    ],
  );
}

export { insertCustomerPaymentSplit } from "../../sales/infrastructure/sales.repository";
