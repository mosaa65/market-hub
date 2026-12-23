/**
 * اختبار تكامل حقيقي (PostgreSQL) لتسوية الشيك وعكس المصروف.
 *
 * يُشغَّل فقط عند ضبط INTEGRATION_DATABASE_URL (قاعدة تطوير قابلة للكتابة):
 *   INTEGRATION_DATABASE_URL="postgresql://supabase_admin:...@127.0.0.1:5433/postgres" \
 *     node --import tsx --test src/modules/treasury/services/treasury-cheque.integration.test.ts
 *
 * لا تشغّله على قاعدة إنتاج: يُنشئ عميلاً وفاتورة وسنداً وشيكاً ومصروفاً تجريبيين.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Pool } from "pg";
import { CurrencyService } from "../../currency/services/currency.service";
import { CurrencyRepository } from "../../currency/infrastructure/currency.repository";

const URL = process.env.INTEGRATION_DATABASE_URL?.trim();

describe("تكامل الشيك والمصروف — PostgreSQL حقيقي", { skip: !URL }, () => {
  let pool: Pool;
  let pg: { onModuleDestroy(): Promise<void> };
  let treasury: any;
  let expenses: any;
  let accounting: any;

  const userId = randomUUID();
  const customerId = randomUUID();
  const warehouseId = randomUUID();
  const productId = randomUUID();
  const bankAccountId = randomUUID();
  const session = { userId, role: "owner", claims: { sub: userId } } as any;

  before(async () => {
    process.env.DATABASE_URL = URL;
    const { PgService } = await import("../../../core/database/pg.service");
    const { TransactionRunner } = await import("../../../core/database/transaction-runner");
    const { IdentityRepository } =
      await import("../../identity/infrastructure/identity.repository");
    const { AccountingRepository } =
      await import("../../accounting/infrastructure/accounting.repository");
    const { AccountingService } = await import("../../accounting/services/accounting.service");
    const { TreasuryRepository } = await import("../infrastructure/treasury.repository");
    const { TreasuryService } = await import("./treasury.service");
    const { ExpensesRepository } =
      await import("../../expenses/infrastructure/expenses.repository");
    const { ExpensesService } = await import("../../expenses/services/expenses.service");
    const { CacheService } = await import("../../../core/cache/cache.service");

    pg = new PgService();
    const tx = new TransactionRunner(pg as any);
    const identity = new IdentityRepository();
    accounting = new AccountingService(tx, new AccountingRepository(), identity);
    treasury = new TreasuryService(
      tx,
      pg as any,
      new TreasuryRepository(),
      identity,
      accounting,
      new CacheService() as any,
    );
    expenses = new ExpensesService(
      tx,
      new ExpensesRepository(),
      identity,
      accounting,
      new CurrencyService(tx, new CurrencyRepository(), identity) as any,
    );

    pool = new Pool({ connectionString: URL });

    await pool.query(`INSERT INTO auth.users (id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
    await pool.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'IT', true)
       ON CONFLICT (id) DO UPDATE SET is_active = true`,
      [userId],
    );
    await pool.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'owner') ON CONFLICT DO NOTHING`,
      [userId],
    );
    await pool.query(
      `INSERT INTO public.customers (id, name, balance, is_active) VALUES ($1, 'IT customer', 0, true)`,
      [customerId],
    );
    await pool.query(`INSERT INTO public.warehouses (id, name) VALUES ($1, 'IT warehouse')`, [
      warehouseId,
    ]);
    await pool.query(
      `INSERT INTO public.products (id, name, name_ar, sku, sale_price, cost_price, is_sellable,
         is_purchasable, item_nature, inventory_policy, costing_method)
       VALUES ($1, 'IT item', 'صنف اختبار', $2, 100, 50, true, true, 'GOOD', 'TRACKED', 'MOVING_AVERAGE')`,
      [productId, `IT-${productId.slice(0, 8)}`],
    );
    await pool.query(
      `INSERT INTO public.inventory (product_id, warehouse_id, quantity, owner_type)
       VALUES ($1, $2, 10, 'COMPANY')`,
      [productId, warehouseId],
    );
    await pool.query(
      `INSERT INTO public.item_cost_layers
         (product_id, warehouse_id, owner_type, quantity, total_value, valuation_method, last_unit_cost)
       VALUES ($1, $2, 'COMPANY', 10, 500, 'MOVING_AVERAGE', 50)`,
      [productId, warehouseId],
    );

    // حساب بنكي فعلي لتحصيل الشيك (يرتبط بحساب قابل للترحيل 1111/1112).
    const acct = await pool.query(
      `SELECT id FROM public.accounts WHERE code IN ('1111','1112') AND is_active AND is_postable ORDER BY code LIMIT 1`,
    );
    await pool.query(
      `INSERT INTO public.company_bank_accounts
         (id, bank_name, name_ar, account_number, account_id, kind, is_active)
       VALUES ($1, 'IT Bank', 'حساب اختبار', '123456', $2, 'BANK', true)`,
      [bankAccountId, acct.rows[0]?.id ?? null],
    );
  });

  after(async () => {
    await pool?.end();
    await pg?.onModuleDestroy();
  });

  const sumQuery = async (sql: string, params: unknown[]) =>
    Number((await pool.query(sql, params)).rows[0]?.s ?? 0);

  test("شيك: بيع + سند + تحصيل + ارتداد يعكس التخصيص والرصيد والدفتر والقيد المتوازن", async () => {
    // 1) فاتورة بيع آجلة بمبلغ 200 (عميل).
    const inv = await pool.query(
      `INSERT INTO public.sales_invoices
         (invoice_number, customer_id, warehouse_id, total, paid, status, payment_status, payment_method, created_by)
       VALUES ($1, $2, $3, 200, 0, 'confirmed', 'unpaid', 'credit', $4)
       RETURNING id`,
      [`IT-${randomUUID().slice(0, 8)}`, customerId, warehouseId, userId],
    );
    const invoiceId = inv.rows[0].id;

    // 2) سند قبض من العميل بمبلغ 200 (مخصص للفاتورة) عبر الخدمة الحقيقية.
    // ملاحظة: 'cheque' لم يعد وسيلة دفع مسموحة للإدخال في الكتالوج الحالي؛
    // نسجّل السند بـ bank_transfer ثم ننشئ الشيك مرتبطاً بالسند كما يفعل مسار POS.
    const payRes = await treasury.recordCustomerPayment(session, {
      customerId,
      invoiceId,
      amount: 200,
      method: "bank_transfer",
      paymentDate: "2026-12-01",
    });
    const paymentId = payRes.paymentId;

    const allocAfterPay = await pool.query(
      `SELECT coalesce(sum(amount),0)::float8 AS a FROM public.customer_payment_allocations WHERE payment_id=$1`,
      [paymentId],
    );
    assert.equal(allocAfterPay.rows[0].a, 200, "تخصيص السند للفاتورة = 200");

    const invAfterPay = await pool.query(
      `SELECT paid::float8 AS paid, payment_status::text AS ps FROM public.sales_invoices WHERE id=$1`,
      [invoiceId],
    );
    assert.equal(invAfterPay.rows[0].paid, 200);
    assert.equal(invAfterPay.rows[0].ps, "paid");

    // 3) تسجيل شيك مرتبط بالسند (payment_id) كحالة UNDER_COLLECTION.
    const chequeRes = await pool.query(
      `INSERT INTO public.cheques_register
         (cheque_number, bank_name, due_date, amount, status, customer_id, invoice_id, payment_id, created_by)
       VALUES ($1,'IT Bank','2026-12-20',200,'UNDER_COLLECTION',$2,$3,$4,$5)
       RETURNING id`,
      [`CHQ-${randomUUID().slice(0, 8)}`, customerId, invoiceId, paymentId, userId],
    );
    const chequeId = chequeRes.rows[0].id;

    // 4) تحصيل الشيك على الحساب البنكي الفعلي.
    await treasury.clearCheque(session, {
      chequeId,
      clearingBankAccountId: bankAccountId,
    });

    const chequeCleared = await pool.query(
      `SELECT status::text AS status, clearing_bank_account_id::text AS bank_id,
              clearing_journal_entry_id::text AS je_id
         FROM public.cheques_register WHERE id=$1`,
      [chequeId],
    );
    assert.equal(chequeCleared.rows[0].status, "CLEARED");
    assert.equal(chequeCleared.rows[0].bank_id, bankAccountId);
    assert.ok(chequeCleared.rows[0].je_id, "يجب تخزين قيد التحصيل");

    const clearEntry = await pool.query(
      `SELECT je.id, je.status::text AS status,
              sum(jl.debit)::float8 AS d, sum(jl.credit)::float8 AS c
         FROM public.journal_entries je
         JOIN public.journal_lines jl ON jl.entry_id = je.id
        WHERE je.source_type='cheque_clear' AND je.source_id=$1
        GROUP BY je.id, je.status`,
      [chequeId],
    );
    assert.equal(clearEntry.rowCount, 1);
    assert.equal(clearEntry.rows[0].d, clearEntry.rows[0].c, "قيد التحصيل متوازن");

    // 5) ارتداد الشيك ثم التحقق من عكس التخصيص وحالة الفاتورة والدفتر والقيد.
    await treasury.bounceCheque(session, { chequeId, reason: "رصيد غير كافٍ" });

    const allocAfterBounce = await pool.query(
      `SELECT coalesce(sum(amount),0)::float8 AS a FROM public.customer_payment_allocations WHERE payment_id=$1`,
      [paymentId],
    );
    assert.equal(allocAfterBounce.rows[0].a, 0, "تخصيص الدفع انعكس");

    const invAfterBounce = await pool.query(
      `SELECT paid::float8 AS paid, payment_status::text AS ps FROM public.sales_invoices WHERE id=$1`,
      [invoiceId],
    );
    assert.equal(invAfterBounce.rows[0].paid, 0, "المسدد عاد صفراً");
    assert.equal(invAfterBounce.rows[0].ps, "unpaid", "حالة السداد عادت unpaid");

    const chequeBounced = await pool.query(
      `SELECT status::text AS status FROM public.cheques_register WHERE id=$1`,
      [chequeId],
    );
    assert.equal(chequeBounced.rows[0].status, "BOUNCED");

    // دفتر العميل: صافي حركات السند بعد الارتداد يجب أن يتصفّر
    // (قيد السند دائن 200 + قيد التسوية مدين 200).
    const ledgerNet = await sumQuery(
      `SELECT coalesce(round(sum(credit - debit),2),0)::float8 AS s
         FROM public.customer_ledger
        WHERE customer_id=$1 AND reference_type='customer_payment' AND reference_id=$2`,
      [customerId, paymentId],
    );
    // الفاتورة أُنشئت يدوياً (بلا قيد بيع في customer_ledger)، والسند دائن 200 +
    // قيد الارتداد مدين 200 ⇒ صافي دفتر العميل = 0. والتحقق الأهم: صافي أثر
    // السند نفسه يتصفّر (لا ذمة معلّقة للسند).
    assert.equal(ledgerNet, 0, "صافي دفتر العميل للسند بعد الارتداد = 0");

    const customerBalance = await sumQuery(
      `SELECT round(sum(debit - credit),2)::float8 AS s FROM public.customer_ledger WHERE customer_id=$1`,
      [customerId],
    );
    assert.equal(customerBalance, 0, "دفتر العميل متوازن (لا أثر متبقٍّ للسند)");

    // القيد المحاسبي لقيد الارتداد متوازن.
    const bounceEntry = await pool.query(
      `SELECT sum(jl.debit)::float8 AS d, sum(jl.credit)::float8 AS c
         FROM public.journal_entries je
         JOIN public.journal_lines jl ON jl.entry_id = je.id
        WHERE je.source_type='cheque_bounce' AND je.source_id=$1`,
      [chequeId],
    );
    assert.equal(bounceEntry.rows[0].d, bounceEntry.rows[0].c, "قيد الارتداد متوازن");

    // كل قيود المستند متوازنة.
    const unbalanced = await pool.query(
      `SELECT je.id, sum(jl.debit)::float8 d, sum(jl.credit)::float8 c
         FROM public.journal_entries je
         JOIN public.journal_lines jl ON jl.entry_id = je.id
        WHERE je.source_id IN ($1, $2)
        GROUP BY je.id
       HAVING abs(sum(jl.debit) - sum(jl.credit)) > 0.005`,
      [paymentId, chequeId],
    );
    assert.equal(unbalanced.rowCount, 0);
  });

  test("مصروف بضريبة: إنشاء + ترحيل + عكس — الحالة والقيود والضريبة صحيحة", async () => {
    const category = await pool.query(
      `SELECT c.id, a.code
         FROM public.expense_categories c
         JOIN public.accounts a ON a.id = c.account_id
        WHERE c.is_active AND a.is_active AND a.is_postable AND a.account_type='EXPENSE'
        ORDER BY c.sort_order NULLS LAST, c.id LIMIT 1`,
    );
    const categoryId = category.rows[0].id;

    // خط: 100 صافي + 15% ضريبة = 115
    const created = await expenses.createExpense(session, {
      expenseDate: "2026-12-02",
      taxRecoverable: true,
      idempotencyKey: randomUUID(),
      lines: [
        {
          category_id: categoryId,
          description: "IT expense",
          quantity: 1,
          unit_price: 100,
          tax_rate: 15,
        },
      ],
    });
    const entryId = created.entryId;
    assert.equal(created.totalAmount, 115);

    await expenses.submitExpense(session, { entryId });
    await expenses.decideExpense(session, { entryId, approve: true, reason: null });
    await expenses.postExpense(session, {
      entryId,
      payNow: false,
      paymentDate: "2026-12-31",
    });

    const posted = await pool.query(
      `SELECT e.status::text AS status, e.total_amount::float8 AS total,
              coalesce((SELECT sum(l.tax_amount) FROM public.expense_lines l WHERE l.entry_id = e.id),0)::float8 AS tax
         FROM public.expense_entries e WHERE e.id=$1`,
      [entryId],
    );
    assert.equal(posted.rows[0].status, "POSTED");
    assert.equal(posted.rows[0].total, 115);
    assert.equal(posted.rows[0].tax, 15);

    const journal1 = await pool.query(
      `SELECT je.id, je.entry_date::text AS ed, sum(jl.debit)::float8 d, sum(jl.credit)::float8 c
         FROM public.journal_entries je JOIN public.journal_lines jl ON jl.entry_id=je.id
        WHERE je.source_type='expense_entry' AND je.source_id=$1
        GROUP BY je.id, je.entry_date`,
      [entryId],
    );
    assert.equal(journal1.rowCount, 1);
    assert.equal(journal1.rows[0].ed, "2026-12-02", "تاريخ القيد = تاريخ الاستحقاق");
    assert.equal(journal1.rows[0].d, 115);
    assert.equal(journal1.rows[0].c, 115);

    // ترحيل العكس
    await expenses.reverseExpense(session, { entryId, reason: "خطأ في التسجيل" });

    const reversed = await pool.query(
      `SELECT status::text AS status FROM public.expense_entries WHERE id=$1`,
      [entryId],
    );
    assert.equal(reversed.rows[0].status, "REVERSED");

    const origStatus = await pool.query(
      `SELECT status::text AS status FROM public.journal_entries WHERE id=$1`,
      [journal1.rows[0].id],
    );
    assert.equal(origStatus.rows[0].status, "REVERSED", "القيد الأصلي مُعلَّم REVERSED");

    const origId = journal1.rows[0].id;
    const reversal = await pool.query(
      `SELECT je.id, sum(jl.debit)::float8 d, sum(jl.credit)::float8 c
         FROM public.journal_entries je
         JOIN public.journal_lines jl ON jl.entry_id=je.id
        WHERE je.id = (SELECT reverses_id FROM public.journal_entries WHERE id=$1)
        GROUP BY je.id`,
      [origId],
    );
    assert.equal(reversal.rowCount, 1, "يوجد قيد عكسي مرتبط عبر reverses_id");
    assert.equal(reversal.rows[0].d, reversal.rows[0].c, "القيد العكسي متوازن");
    assert.equal(reversal.rows[0].d, 115, "القيد العكسي يعكس المبلغ كاملاً");

    // الضريبة عُكست كأصل (1316) بمبلغ 15
    const taxLine = await pool.query(
      `SELECT sum(jl.credit)::float8 c FROM public.journal_lines jl
         JOIN public.accounts a ON a.id = jl.account_id
        WHERE jl.entry_id = $1 AND a.code = '1316'`,
      [reversal.rows[0].id],
    );
    assert.equal(taxLine.rows[0].c, 15);
  });
});
