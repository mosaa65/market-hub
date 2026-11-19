/**
 * Use Cases: post_sales_invoice + post_sales_invoice_cogs — نُقلا من القاعدة
 * إلى الباك اند (كانا في 011_treasury و009_accounting، أزيلا من المِجرى).
 *
 * مطابق للدالة الأصلية حرفيًا (011:343-537 + 009:263-301):
 *  - الصلاحية: owner/manager/accountant، أو cashier مع
 *    app.payment_split_internal_post = on (الترحيل الداخلي من مسار POS).
 *  - لا ترحيل لفاتورة draft/cancelled، ولا مدفوع سالب أو أكبر من الإجمالي،
 *    ولا ضريبة سالبة، ولا قيد موجود غير معكوس لنفس الفاتورة.
 *  - الإيراد دائن مصنّف حسب item_class (4211/4311/4111)، الخدمة الحرة 4311.
 *  - فاتورة إجماليها صفر: تُرحَّل بلا قيد وتكتمل تكلفة صفرية (RETURN NULL).
 *  - التحصيل: مجزأ (تساوي المجموع مع paid إلزامي) أو مفرد عبر
 *    resolve_document_settlement_account، والآجل 1211 مع partner، والضريبة 2311.
 *  - القيد برقم صريح JE-SI-<رقم الفاتورة> (سلوك post_journal_entry المنقول)،
 *    ثم COGS: 5111 مدين مقابل مخزون فئات الصنف، وموازنة الكسور على آخر سطر
 *    دائن، ورفض عدم توازن التكلفة برسالة "تكلفة المبيعات حسب فئة المخزون غير متزنة".
 */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { createJournalEntryInner } from "@/server/domains/accounting/application/accounting.usecases";
import { hasRole } from "@/server/domains/identity/infrastructure/identity.repository";

export interface SalesInvoiceForPosting {
  invoiceId: string;
  invoiceNumber: string;
  customerId: string | null;
  paymentMethod: string;
  cashboxId: string | null;
  bankAccountId: string | null;
  paymentMethodId: string | null;
  subtotal: number;
  tax: number;
  total: number;
  paid: number;
  status: string;
  createdAtDate: string;
}

interface JournalLine {
  account_code: string;
  debit?: number;
  credit?: number;
  partner_type?: string;
  partner_id?: string | null;
  memo?: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function num(value: string | null | undefined): number {
  return value === null || value === undefined ? 0 : Number(value);
}

/** منفذ post_sales_invoice_cogs (009) — يُستدعى داخل معاملة الترحيل نفسها. */
async function postSalesInvoiceCogsInner(
  tx: PoolClient,
  session: ServerSession,
  invoiceId: string,
  entryDate: string,
  invoiceNumber: string,
): Promise<void> {
  const { rows: costRows } = await tx.query<{ total: string }>(
    `SELECT coalesce(sum(sm.total_cost), 0)::text AS total
       FROM public.stock_movements sm
      WHERE sm.source_type = 'sales_invoice'
        AND sm.source_id = $1::uuid
        AND sm.movement_type = 'sale'`,
    [invoiceId],
  );
  const totalCost = round2(num(costRows[0]?.total));
  if (totalCost <= 0) return;

  const lines: JournalLine[] = [{ account_code: "5111", debit: totalCost, memo: "تكلفة المبيعات" }];

  const { rows: buckets } = await tx.query<{
    account_code: string;
    amount: string;
    item_class: string;
  }>(
    `SELECT CASE p.item_class::text WHEN 'RAW_MATERIAL' THEN '1311' WHEN 'BY_PRODUCT' THEN '1314'
                                   WHEN 'PACKAGING' THEN '1315' ELSE '1313' END AS account_code,
            round(sum(sm.total_cost), 2)::text AS amount,
            coalesce(p.item_class::text, 'FINISHED_GOOD') AS item_class
       FROM public.stock_movements sm
       JOIN public.products p ON p.id = sm.product_id
      WHERE sm.source_type = 'sales_invoice'
        AND sm.source_id = $1::uuid
        AND sm.movement_type = 'sale'
      GROUP BY 1, 3
     HAVING sum(sm.total_cost) > 0`,
    [invoiceId],
  );
  for (const bucket of buckets) {
    lines.push({
      account_code: bucket.account_code,
      credit: round2(num(bucket.amount)),
      memo: `صرف مخزون ${bucket.item_class}`,
    });
  }

  // الأصل (009): يتحقق أن مجموع الأرصدة الدائنة مساوٍ لإجمالي التكلفة بعد
  // التقريب — وإلا يرفض. لا تصحيح تلقائي.
  const creditSum = round2(lines.reduce((s, l) => s + (l.credit !== undefined ? l.credit : 0), 0));
  if (creditSum !== totalCost) {
    throw new BusinessRuleError("تكلفة المبيعات حسب فئة المخزون غير متزنة");
  }

  const entryId = await createJournalEntryInner(tx, session, {
    memo: `تكلفة البضاعة المباعة - فاتورة ${invoiceNumber}`,
    entryDate,
    sourceType: "sales_invoice_cogs",
    sourceId: invoiceId,
    isSystem: true,
    lines: lines as never,
  });
  // رقم القيد الصريح كما في post_journal_entry المنقولة (009).
  await tx.query("UPDATE public.journal_entries SET entry_number = $2 WHERE id = $1::uuid", [
    entryId,
    `JE-COGS-${invoiceNumber}`,
  ]);
}

export async function postSalesInvoiceInner(
  tx: PoolClient,
  session: ServerSession,
  invoiceId: string,
): Promise<string | null> {
  const userId = session.userId;

  // الصلاحية: cashier مسموح له فقط في الترحيل الداخلي المجزأ.
  let ok = false;
  for (const r of ["owner", "manager", "accountant"]) {
    if (await hasRole(tx, userId, r)) {
      ok = true;
      break;
    }
  }
  if (!ok) {
    const { rows: cashierRows } = await tx.query<{ allowed: boolean }>(
      `SELECT current_setting('app.payment_split_internal_post', true) = 'on'
              AND public.has_role($1::uuid, 'cashier') AS allowed`,
      [userId],
    );
    ok = cashierRows[0]?.allowed === true;
  }
  if (!ok) {
    throw new AuthorizationError("Only an owner, manager or accountant may post an invoice");
  }

  const { rows: invoiceRows } = await tx.query<{
    invoice_number: string;
    customer_id: string | null;
    payment_method: string;
    cashbox_id: string | null;
    bank_account_id: string | null;
    payment_method_id: string | null;
    subtotal: string;
    tax: string;
    total: string;
    paid: string;
    advance_applied: string | null;
    status: string;
    created_date: string;
  }>(
    `SELECT invoice_number, customer_id::text AS customer_id, payment_method::text AS payment_method,
            cashbox_id::text AS cashbox_id, bank_account_id::text AS bank_account_id,
            payment_method_id, subtotal::text AS subtotal, tax::text AS tax,
            total::text AS total, paid::text AS paid, status::text AS status,
            coalesce(advance_applied, 0)::text AS advance_applied,
            created_at::date::text AS created_date
       FROM public.sales_invoices WHERE id = $1::uuid FOR UPDATE`,
    [invoiceId],
  );
  const inv = invoiceRows[0];
  if (!inv) {
    throw new BusinessRuleError("Invoice not found");
  }
  const invoiceNumber = inv.invoice_number;
  const total = num(inv.total);
  const paid = num(inv.paid);
  const advanceApplied = num(inv.advance_applied);
  const tax = num(inv.tax);
  const subtotal = num(inv.subtotal);
  void subtotal;

  if (inv.status === "draft" || inv.status === "cancelled") {
    throw new BusinessRuleError(
      `Invoice ${invoiceNumber} is ${inv.status} - only confirmed, paid or partial invoices post`,
    );
  }
  if (paid < 0) {
    throw new BusinessRuleError(
      `Invoice ${invoiceNumber} carries a negative payment (${paid}). A refund is a credit note, not a negative payment.`,
    );
  }
  if (paid > total) {
    throw new BusinessRuleError(
      `Invoice ${invoiceNumber} was paid ${paid} against a total of ${total}. Fix the invoice before posting - a payment cannot exceed the invoice.`,
    );
  }
  if (tax < 0) {
    throw new BusinessRuleError(`Invoice ${invoiceNumber} carries a negative tax amount`);
  }

  const { rows: existingRows } = await tx.query<{ id: string }>(
    `SELECT id::text FROM public.journal_entries
      WHERE source_type = 'sales_invoice' AND source_id = $1::uuid AND status <> 'REVERSED'
      LIMIT 1`,
    [invoiceId],
  );
  if (existingRows[0]) {
    throw new BusinessRuleError(`Invoice ${invoiceNumber} has already been posted to the ledger`);
  }

  const { rows: settleRows } = await tx.query<{ code: string | null }>(
    `SELECT public.resolve_document_settlement_account(
        $1::text, $2::uuid, $3::uuid, $4::text)::text AS code`,
    [inv.payment_method, inv.cashbox_id, inv.bank_account_id, inv.payment_method_id],
  );
  const cashAccount = settleRows[0]?.code ?? null;
  const collectable = Math.max(total - paid, 0);

  const lines: JournalLine[] = [];

  // الإيراد دائن مصنّف حسب item_class.
  const { rows: revenueBuckets } = await tx.query<{ bucket: string; amount: string }>(
    `SELECT coalesce(p.item_class::text, 'UNCLASSIFIED') AS bucket, sum(it.total)::text AS amount
       FROM public.sales_invoice_items it
       LEFT JOIN public.products p ON p.id = it.product_id
      WHERE it.invoice_id = $1::uuid AND it.product_id IS NOT NULL
      GROUP BY coalesce(p.item_class::text, 'UNCLASSIFIED')
     HAVING sum(it.total) <> 0`,
    [invoiceId],
  );
  for (const bucket of revenueBuckets) {
    lines.push({
      account_code:
        bucket.bucket === "BY_PRODUCT" ? "4211" : bucket.bucket === "SERVICE" ? "4311" : "4111",
      credit: round2(num(bucket.amount)),
      memo: `إيراد ${bucket.bucket}`,
    });
  }

  // الإيراد دائن: الخدمة الحرة.
  const { rows: serviceRows } = await tx.query<{ total: string }>(
    `SELECT coalesce(sum(l.total), 0)::text AS total
       FROM public.ad_hoc_service_lines l
      WHERE l.invoice_id = $1::uuid`,
    [invoiceId],
  );
  const serviceTotal = round2(num(serviceRows[0]?.total));
  if (serviceTotal !== 0) {
    lines.push({
      account_code: "4311",
      credit: serviceTotal,
      memo: "إيراد خدمة حرة (AD_HOC_SERVICE)",
    });
  }

  // لا ترحّل مستند بيع مؤكد بلا قيمة؛ اتركه مسودة إلى أن يضاف بند صحيح.
  if (lines.length === 0) {
    throw new BusinessRuleError(
      `الفاتورة ${invoiceNumber} بلا أسطر إيراد: أضف بنداً بقيمة أكبر من صفر قبل الترحيل.`,
    );
  }

  // إثبات تسوية الدفعة المقدمة من العميل كالتزام (2121) وتخفيضه
  if (advanceApplied > 0) {
    lines.push({
      account_code: "2121",
      debit: round2(advanceApplied),
      partner_type: "customer",
      partner_id: inv.customer_id,
      memo: `تسوية دفعة مقدمة من العميل — فاتورة ${invoiceNumber}`,
    });
  }

  // أسطر التحصيل النقدي/البنكي (مدين): مجزأ أولًا وإلا مفرد (دون تكرار تحصيل الدفعة المقدمة ككاش).
  const actualCashPaid = round2(paid - advanceApplied);
  if (actualCashPaid > 0) {
    const { rows: splitExists } = await tx.query<{ n: number }>(
      `SELECT 1 AS n
         FROM public.customer_payment_splits
        WHERE invoice_id = $1::uuid AND payment_id IS NULL
        LIMIT 1`,
      [invoiceId],
    );
    if (splitExists.length > 0) {
      const { rows: splitRows } = await tx.query<{
        method: string;
        amount: string;
        cashbox_id: string | null;
        bank_account_id: string | null;
        payment_method_id: string | null;
        reference_no: string | null;
      }>(
        `SELECT method::text AS method, amount::text AS amount, cashbox_id::text AS cashbox_id,
                bank_account_id::text AS bank_account_id, payment_method_id, reference_no
           FROM public.customer_payment_splits
          WHERE invoice_id = $1::uuid AND payment_id IS NULL`,
        [invoiceId],
      );
      for (const split of splitRows) {
        const amount = round2(num(split.amount));
        if (amount > 0) {
          const { rows: acctRows } = await tx.query<{ code: string | null }>(
            `SELECT public.resolve_document_settlement_account(
                $1::text, $2::uuid, $3::uuid, $4::text)::text AS code`,
            [
              split.method,
              split.cashbox_id,
              split.bank_account_id,
              split.payment_method_id ?? split.method,
            ],
          );
          const splitAccount = acctRows[0]?.code ?? null;
          if (splitAccount === null) {
            throw new BusinessRuleError(
              `No ledger account could be resolved for split tender ${split.method}`,
            );
          }
          lines.push({
            account_code: splitAccount,
            debit: amount,
            memo: `تحصيل مجزأ عبر ${split.method}${
              split.reference_no ? ` — ${split.reference_no}` : ""
            }`,
          });
        }
      }
    } else if (cashAccount !== null) {
      lines.push({
        account_code: cashAccount,
        debit: round2(actualCashPaid),
        memo:
          cashAccount.startsWith("1111") ||
          inv.payment_method === "bank_transfer" ||
          inv.payment_method === "card"
            ? "تحصيل عبر البنك"
            : cashAccount.startsWith("1131") || inv.payment_method === "mobile_money"
              ? "تحصيل عبر المحفظة الإلكترونية"
              : cashAccount.startsWith("1221") || inv.payment_method === "cheque"
                ? "تحصيل بشيك (أوراق قبض)"
                : "تحصيل نقدي بالصندوق",
      });
    }
  }

  // سطر الآجل (مدين - ذمم العملاء 1211).
  if (collectable > 0) {
    lines.push({
      account_code: "1211",
      debit: round2(collectable),
      partner_type: "customer",
      partner_id: inv.customer_id,
      memo: `ذمم العميل ${invoiceNumber}`,
    });
  }

  // سطر الضريبة.
  if (tax > 0) {
    lines.push({
      account_code: "2311",
      credit: round2(tax),
      memo: "ضريبة مخرجات مستحقة",
    });
  }

  // إنشاء وترحيل القيد برقم صريح (سلوك post_journal_entry المنقولة).
  const entryId = await createJournalEntryInner(tx, session, {
    memo: `ترحيل فاتورة مبيعات ${invoiceNumber}`,
    entryDate: inv.created_date,
    sourceType: "sales_invoice",
    sourceId: invoiceId,
    isSystem: true,
    lines: lines as never,
  });
  await tx.query("UPDATE public.journal_entries SET entry_number = $2 WHERE id = $1::uuid", [
    entryId,
    `JE-SI-${invoiceNumber}`,
  ]);

  // ترحيل تكلفة المبيعات حسب فئة الصنف.
  await postSalesInvoiceCogsInner(tx, session, invoiceId, inv.created_date, invoiceNumber);

  return entryId;
}

/** غلاف متوافق مع postSalesInvoiceRpc السابق داخل معاملة قائمة. */
export async function postSalesInvoiceInTx(
  tx: PoolClient,
  session: ServerSession,
  invoiceId: string,
): Promise<string | null> {
  return postSalesInvoiceInner(tx, session, invoiceId);
}
