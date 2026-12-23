/**
 * اختبار تكامل تعديل فاتورة مشتريات مدفوعة بطريقة دفع واحدة على PostgreSQL حقيقي.
 *
 * يُشغَّل فقط عند ضبط PURCHASE_IT_DATABASE_URL على قاعدة اختبار قابلة للكتابة:
 *   PURCHASE_IT_DATABASE_URL="postgresql://postgres@/erp_it?host=/tmp&port=5544" \
 *     npm run test:purchase-edit-it
 * لا تشغّله على قاعدة إنتاج: يُنشئ مورداً وصنفاً وفواتير تجريبية ويرحّل قيوداً.
 *
 * الانحدار: الإنشاء يسجّل الدفع الواحد صفاً في payment_splits بالعملة، والتعديل كان يحذفه
 * ولا يعيده، فيرفض المُشغّل المؤجَّل الحفظ: «مجموع قنوات الدفع (0.00) لا يطابق المبلغ المدفوع».
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Pool } from "pg";

const URL = process.env.PURCHASE_IT_DATABASE_URL?.trim();

describe("تعديل فاتورة مشتريات مدفوعة — تكامل PostgreSQL", { skip: !URL }, () => {
  let pool: Pool;
  let pg: { onModuleDestroy(): Promise<void> };
  let service: any;
  const userId = randomUUID();
  const warehouseId = randomUUID();
  const supplierId = randomUUID();
  const session = { userId } as any;
  let cashboxId: string;

  before(async () => {
    process.env.DATABASE_URL = URL;
    const { PgService } = await import("../../../core/database/pg.service");
    const { TransactionRunner } = await import("../../../core/database/transaction-runner");
    const { PurchasingRepository } = await import("../infrastructure/purchasing.repository");
    const { StockRepository } = await import("../../stock/infrastructure/stock.repository");
    const { StockEngine } = await import("../../stock/domain/stock-engine");
    const { IdentityRepository } =
      await import("../../identity/infrastructure/identity.repository");
    const { AccountingRepository } =
      await import("../../accounting/infrastructure/accounting.repository");
    const { AccountingService } = await import("../../accounting/services/accounting.service");
    const { PurchasingService } = await import("./purchasing.service");

    pg = new PgService();
    const tx = new TransactionRunner(pg as any);
    const identity = new IdentityRepository();
    const accounting = new AccountingService(tx, new AccountingRepository(), identity);
    service = new PurchasingService(
      tx,
      new PurchasingRepository(),
      new StockEngine(new StockRepository()),
      identity,
      accounting,
    );

    pool = new Pool({ connectionString: URL });
    await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [userId]);
    await pool.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'IT', true)
       ON CONFLICT (id) DO UPDATE SET is_active = true`,
      [userId],
    );
    await pool.query(`INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'owner')`, [
      userId,
    ]);
    await pool.query(`INSERT INTO public.warehouses (id, name) VALUES ($1, 'IT warehouse')`, [
      warehouseId,
    ]);
    await pool.query(`INSERT INTO public.suppliers (id, name) VALUES ($1, 'IT supplier')`, [
      supplierId,
    ]);
    const { rows } = await pool.query(
      `SELECT id::text FROM public.cashboxes
        WHERE is_active
          AND currency_code = coalesce(
            (SELECT upper(btrim(currency)) FROM public.company_settings WHERE id = 1), 'YER')
        ORDER BY is_default DESC LIMIT 1`,
    );
    assert.ok(rows[0], "يلزم صندوق نشط بالعملة الأساسية في قاعدة الاختبار");
    cashboxId = rows[0].id;
  });

  after(async () => {
    await pool?.end();
    await pg?.onModuleDestroy();
  });

  async function product() {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO public.products
         (id, name, name_ar, sku, sale_price, cost_price, is_sellable, is_purchasable,
          item_nature, inventory_policy, costing_method)
       VALUES ($1, 'IT bag', 'كيس اختبار', $2, 6000, 5125, true, true, 'GOOD', 'TRACKED', 'MOVING_AVERAGE')`,
      [id, `IT-${id.slice(0, 8)}`],
    );
    return id;
  }

  const cashPayment = (paid: number, withCurrency = true) => ({
    paymentMethod: "cash",
    paymentMethodId: "cash",
    cashboxId,
    paid,
    ...(withCurrency
      ? { paymentCurrencyCode: "YER", paymentExchangeRate: 1, paymentOriginalAmount: paid }
      : {}),
  });

  async function state(invoiceId: string) {
    const inv = await pool.query(
      `SELECT total::float8, paid::float8, revision_count FROM public.purchase_invoices WHERE id = $1`,
      [invoiceId],
    );
    const splits = await pool.query(
      `SELECT amount::float8, currency_code::text, cashbox_id::text
         FROM public.payment_splits
        WHERE document_type = 'purchase_invoice' AND document_id = $1`,
      [invoiceId],
    );
    const je = await pool.query(
      `SELECT coalesce(sum(jl.debit), 0)::float8 AS dr, coalesce(sum(jl.credit), 0)::float8 AS cr
         FROM public.journal_entries je
         JOIN public.journal_lines jl ON jl.entry_id = je.id
        WHERE je.source_type = 'purchase_invoice' AND je.source_id = $1
          AND je.reverses_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM public.journal_entries r WHERE r.reverses_id = je.id)`,
      [invoiceId],
    );
    const journal = je.rows[0];
    assert.ok(journal.dr > 0, "يوجد قيد نشط للفاتورة");
    return { invoice: inv.rows[0], splits: splits.rows, journal };
  }

  test("تعديل الكمية من 8 إلى 10 في فاتورة نقدية مدفوعة كاملة يُحفظ ويعيد صف الدفع", async () => {
    const productId = await product();
    const created = await service.createPurchase(session, {
      warehouseId,
      supplierId,
      ...cashPayment(41000),
      items: [{ productId, quantity: 8, unitCost: 5125 }],
    });
    const before = await state(created.invoiceId);
    assert.equal(before.splits.length, 1, "الإنشاء يسجّل صف دفع واحداً");

    const updated = await service.updatePurchase(session, created.invoiceId, {
      warehouseId,
      supplierId,
      ...cashPayment(51250),
      items: [{ productId, quantity: 10, unitCost: 5125 }],
      editReason: "تعديل الكمية",
      expectedRevision: 1,
    });
    assert.equal(updated.total, 51250);
    assert.equal(updated.remaining, 0);
    const after = await state(created.invoiceId);
    assert.deepEqual(after.splits, [
      { amount: 51250, currency_code: "YER", cashbox_id: cashboxId },
    ]);
    assert.equal(after.invoice.paid, 51250);
    assert.equal(after.journal.dr, after.journal.cr, "القيد الجديد متوازن");
  });

  test("التعديل من واجهة قديمة لا ترسل عملة الدفع يأخذ العملة من صف الدفع السابق", async () => {
    const productId = await product();
    const created = await service.createPurchase(session, {
      warehouseId,
      supplierId,
      ...cashPayment(41000),
      items: [{ productId, quantity: 8, unitCost: 5125 }],
    });
    await service.updatePurchase(session, created.invoiceId, {
      warehouseId,
      supplierId,
      ...cashPayment(41000, false),
      items: [{ productId, quantity: 8, unitCost: 5125 }],
      editReason: "تعديل الملاحظة",
      expectedRevision: 1,
    });
    const after = await state(created.invoiceId);
    assert.deepEqual(after.splits, [
      { amount: 41000, currency_code: "YER", cashbox_id: cashboxId },
    ]);
  });

  test("تحويل المدفوع كاملاً إلى جزئي ثم إلى آجل كامل يضبط صف الدفع", async () => {
    const productId = await product();
    const created = await service.createPurchase(session, {
      warehouseId,
      supplierId,
      ...cashPayment(41000),
      items: [{ productId, quantity: 8, unitCost: 5125 }],
    });
    await service.updatePurchase(session, created.invoiceId, {
      warehouseId,
      supplierId,
      ...cashPayment(20000),
      items: [{ productId, quantity: 10, unitCost: 5125 }],
      editReason: "سداد جزئي",
      expectedRevision: 1,
    });
    let s = await state(created.invoiceId);
    assert.deepEqual(
      s.splits.map((x: any) => x.amount),
      [20000],
    );
    assert.equal(s.journal.dr, s.journal.cr);

    await service.updatePurchase(session, created.invoiceId, {
      warehouseId,
      supplierId,
      paymentMethod: "credit",
      paymentMethodId: "credit",
      paid: 0,
      items: [{ productId, quantity: 10, unitCost: 5125 }],
      editReason: "آجل كامل",
      expectedRevision: 2,
    });
    s = await state(created.invoiceId);
    assert.deepEqual(s.splits, []);
    assert.equal(s.invoice.paid, 0);
    assert.equal(s.journal.dr, s.journal.cr);
  });
});
