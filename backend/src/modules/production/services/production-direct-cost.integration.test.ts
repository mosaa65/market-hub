/**
 * اختبار تكامل: تشغيلة إنتاج بتكلفة مباشرة ثم تعديلها على PostgreSQL حقيقي.
 *
 * يُشغَّل فقط عند ضبط PRODUCTION_IT_DATABASE_URL على قاعدة اختبار قابلة للكتابة:
 *   PRODUCTION_IT_DATABASE_URL="postgresql://postgres@127.0.0.1:5433/postgres" \
 *     npm run test:production-it
 * لا تشغّله على قاعدة إنتاج: يُنشئ أصنافاً وتشغيلات تجريبية ويرحّل قيوداً.
 *
 * الانحدار: كانت الاستعلامات تقرأ أعمدة غير موجودة (company_settings.base_currency_code،
 * payment_methods.account_id/method_type، accounts.name) فيظهر «خطأ غير متوقع في الخادم».
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Pool } from "pg";

const URL = process.env.PRODUCTION_IT_DATABASE_URL?.trim();

describe("تكاليف الإنتاج المباشرة وتعديل التشغيلة — تكامل PostgreSQL", { skip: !URL }, () => {
  let pool: Pool;
  let pg: { onModuleDestroy(): Promise<void> };
  let service: any;
  let stockEngine: any;
  let tx: any;
  let laborCategoryId: string;
  const userId = randomUUID();
  const warehouseId = randomUUID();
  const session = { userId } as any;

  before(async () => {
    process.env.DATABASE_URL = URL;
    const { PgService } = await import("../../../core/database/pg.service");
    const { TransactionRunner } = await import("../../../core/database/transaction-runner");
    const { StockRepository } = await import("../../stock/infrastructure/stock.repository");
    const { StockEngine } = await import("../../stock/domain/stock-engine");
    const { IdentityRepository } =
      await import("../../identity/infrastructure/identity.repository");
    const { AccountingRepository } =
      await import("../../accounting/infrastructure/accounting.repository");
    const { AccountingService } = await import("../../accounting/services/accounting.service");
    const { ExpensesRepository } =
      await import("../../expenses/infrastructure/expenses.repository");
    const { ProductionRepository } = await import("../infrastructure/production.repository");
    const { ProductionService } = await import("./production.service");

    pg = new PgService();
    tx = new TransactionRunner(pg as any);
    const identity = new IdentityRepository();
    const stockRepo = new StockRepository();
    stockEngine = new StockEngine(stockRepo);
    service = new ProductionService(
      tx,
      new ProductionRepository(),
      new ExpensesRepository(),
      stockRepo,
      stockEngine,
      identity,
      new AccountingService(tx, new AccountingRepository(), identity),
    );

    pool = new Pool({ connectionString: URL });
    await pool.query("INSERT INTO auth.users (id) VALUES ($1)", [userId]);
    await pool.query(
      `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'IT', true)
       ON CONFLICT (id) DO UPDATE SET is_active = true`,
      [userId],
    );
    await pool.query("INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'owner')", [
      userId,
    ]);
    await pool.query("INSERT INTO public.warehouses (id, name) VALUES ($1, $2)", [
      warehouseId,
      `IT production ${warehouseId.slice(0, 8)}`,
    ]);
    const { rows } = await pool.query(
      `SELECT c.id::text FROM public.expense_categories c
         JOIN public.accounts a ON a.id = c.account_id
        WHERE a.code = '5251' AND c.is_active LIMIT 1`,
    );
    assert.ok(rows[0], "يلزم تصنيف أجور إنتاج مربوط بالحساب 5251");
    laborCategoryId = rows[0].id;
  });

  after(async () => {
    await pool?.end();
    await pg?.onModuleDestroy();
  });

  async function product(itemClass: "RAW_MATERIAL" | "FINISHED_GOOD") {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO public.products
         (id, sku, name, name_ar, item_nature, item_class, inventory_policy, tracking,
          costing_method, cost_price, sale_price, unit_id, base_uom_id)
       SELECT $1::uuid, $2, $2, $2, 'GOOD', $3::public.item_class, 'TRACKED', 'NONE',
              'MOVING_AVERAGE', 0, 0, u.id, u.id
         FROM public.units u
        WHERE lower(u.short_name) = 'kg' AND u.dimension_code = 'MASS' LIMIT 1`,
      [id, `IT-${id.slice(0, 8)}`, itemClass],
    );
    return id;
  }

  async function createOrder() {
    const raw = await product("RAW_MATERIAL");
    const finished = await product("FINISHED_GOOD");
    await tx.withTransaction((client: any) =>
      stockEngine.postStockDelta(client, {
        productId: raw,
        warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: 100,
        unitCost: 10,
        movementKind: "RECEIPT",
        sourceType: "it_opening",
        sourceId: randomUUID(),
        note: "IT",
        actorId: userId,
        movementTypeLegacy: "adjustment",
      }),
    );
    const input = (qty: number, labor: number) => ({
      warehouseId,
      materials: [{ product_id: raw, quantity: qty }],
      outputs: [{ product_id: finished, quantity: qty }],
      directCosts: [{ category_id: laborCategoryId, amount: labor, payment_method_id: "cash" }],
    });
    const order = await service.createAndPostProductionOrder(session, input(20, 50));
    return { raw, finished, input, order };
  }

  const stock = async (productId: string) =>
    Number(
      (
        await pool.query(
          `SELECT coalesce(sum(quantity), 0) AS q FROM public.inventory
            WHERE product_id = $1 AND warehouse_id = $2`,
          [productId, warehouseId],
        )
      ).rows[0].q,
    );

  /** صافي أثر المستخدم التجريبي على كل حساب، بعد احتساب القيود العكسية. */
  const accountNet = async () => {
    const { rows } = await pool.query(
      `SELECT a.code, sum(l.debit - l.credit)::numeric AS net
         FROM public.journal_entries je
         JOIN public.journal_lines l ON l.entry_id = je.id
         JOIN public.accounts a ON a.id = l.account_id
        WHERE je.created_by = $1 GROUP BY a.code`,
      [userId],
    );
    return new Map<string, number>(rows.map((r: any) => [r.code, Number(r.net)]));
  };

  const diff = (after: Map<string, number>, before: Map<string, number>, code: string) =>
    Math.round(((after.get(code) ?? 0) - (before.get(code) ?? 0)) * 100) / 100;

  test("التكلفة المباشرة تُحمَّل على التشغيلة وتُسجَّل بعملة المنشأة", async () => {
    const before = await accountNet();
    const { order } = await createOrder();
    assert.equal(Number(order.totalCost), 250);

    const { rows } = await pool.query(
      `SELECT e.currency, (SELECT currency FROM public.company_settings WHERE id = 1) AS base
         FROM public.production_order_cost_allocations a
         JOIN public.expense_entries e ON e.id = a.expense_entry_id
        WHERE a.production_order_id = $1`,
      [order.orderId],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].currency, rows[0].base);

    const now = await accountNet();
    assert.equal(diff(now, before, "1312"), 0, "تحت التشغيل يُقفل بالكامل");
    assert.equal(diff(now, before, "5251"), 0, "الأجور تُرسمل بالكامل");
  });

  test("فتح التشغيلة للتعديل يعيد طريقة الدفع والتكلفة", async () => {
    const { order } = await createOrder();
    const ctx = await service.getOrderEditContext(session, order.orderId);
    assert.deepEqual(ctx.blockers, []);
    assert.equal(ctx.canEdit, true);
    assert.equal(ctx.allocations.length, 1);
    assert.equal(ctx.allocations[0].payment_method, "cash");
    assert.ok(ctx.allocations[0].account_name_ar);
  });

  test("تعديل التشغيلة يعكس القديم ويرحّل الجديد دون تكرار", async () => {
    const before = await accountNet();
    const { raw, finished, input, order } = await createOrder();
    const edited = await service.updateProductionOrder(session, order.orderId, {
      ...input(30, 80),
      editReason: "اختبار التعديل",
      expectedRevision: 1,
    });

    assert.equal(edited.orderNumber, order.orderNumber);
    assert.equal(edited.revisionNumber, 2);
    assert.equal(Number(edited.totalCost), 380);
    assert.equal(await stock(raw), 70);
    assert.equal(await stock(finished), 30);

    const now = await accountNet();
    const net = (code: string) => diff(now, before, code);
    assert.equal(net("1312"), 0);
    assert.equal(net("5251"), 0);
    const total = [...now.keys()].reduce((sum, code) => sum + net(code), 0);
    assert.ok(Math.abs(total) < 0.005, "القيود متوازنة");

    const cash = await pool.query(
      `SELECT coalesce(sum(l.credit - l.debit), 0) AS paid
         FROM public.journal_lines l
         JOIN public.journal_entries je ON je.id = l.entry_id
         JOIN public.accounts a ON a.id = l.account_id
        WHERE je.created_by = $1 AND a.code LIKE '1101%'
          AND je.created_at >= (SELECT created_at FROM public.production_orders WHERE id = $2)`,
      [userId, order.orderId],
    );
    assert.equal(Number(cash.rows[0].paid), 80, "الصندوق يحمل المبلغ الجديد فقط");

    // التعديل مرة ثانية يمر من المسار نفسه
    const again = await service.updateProductionOrder(session, order.orderId, {
      ...input(10, 0.5),
      editReason: "تعديل ثانٍ",
      expectedRevision: 2,
    });
    assert.equal(again.revisionNumber, 3);
    assert.equal(await stock(raw), 90);
  });
});
