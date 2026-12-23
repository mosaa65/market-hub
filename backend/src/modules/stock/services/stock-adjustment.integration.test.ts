/**
 * اختبار تكامل التسوية الجردية على PostgreSQL حقيقي (الترحيلات كاملة + البذور النظامية).
 *
 * يُشغَّل فقط عند ضبط STOCK_IT_DATABASE_URL على قاعدة اختبار قابلة للكتابة، مثلاً:
 *   STOCK_IT_DATABASE_URL="postgresql://supabase_admin@/erp_it?host=/tmp&port=5544" \
 *     node --import tsx --test src/modules/stock/services/stock-adjustment.integration.test.ts
 * لا تشغّله على قاعدة إنتاج: يُنشئ مستودعاً وأصنافاً ومستخدماً تجريبيين ويرحّل قيوداً.
 *
 * يتحقق من الطبقات كلها كما تحفظها القاعدة: المستند وبنوده، stock_movements،
 * item_cost_layers وinventory، والقيد في journal_entries/journal_lines، والقيود
 * الجديدة في المخطط (التفرد، اتساق المعدود/النظام/الفرق، مفتاح منع التكرار).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Pool } from "pg";

const URL = process.env.STOCK_IT_DATABASE_URL?.trim();

describe("التسوية الجردية — تكامل PostgreSQL", { skip: !URL }, () => {
  let pool: Pool;
  let pg: { onModuleDestroy(): Promise<void> };
  let service: any;
  let businessTodayKey: () => string;
  const userId = randomUUID();
  const warehouseId = randomUUID();
  const session = { userId } as any;

  before(async () => {
    process.env.DATABASE_URL = URL;
    const { PgService } = await import("../../../core/database/pg.service");
    const { TransactionRunner } = await import("../../../core/database/transaction-runner");
    const { StockRepository } = await import("../infrastructure/stock.repository");
    const { StockEngine } = await import("../domain/stock-engine");
    const { IdentityRepository } =
      await import("../../identity/infrastructure/identity.repository");
    const { AccountingRepository } =
      await import("../../accounting/infrastructure/accounting.repository");
    const { AccountingService } = await import("../../accounting/services/accounting.service");
    const { StockService } = await import("./stock.service");
    ({ businessTodayKey } = await import("../../../core/database/business-time"));

    pg = new PgService();
    const tx = new TransactionRunner(pg as any);
    const stockRepo = new StockRepository();
    const identity = new IdentityRepository();
    const accounting = new AccountingService(tx, new AccountingRepository(), identity);
    service = new StockService(tx, stockRepo, new StockEngine(stockRepo), identity, accounting);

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
  });

  after(async () => {
    await pool?.end();
    await pg?.onModuleDestroy();
  });

  /** صنف جديد برصيد وقيمة ابتدائيين في المستودع. */
  async function product(opts: { qty: number; value: number; cost?: number | null }) {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO public.products
         (id, name, name_ar, sku, sale_price, cost_price, is_sellable, is_purchasable,
          item_nature, inventory_policy, costing_method)
       VALUES ($1, 'IT item', 'صنف اختبار', $2, 20, $3, true, true, 'GOOD', 'TRACKED', 'MOVING_AVERAGE')`,
      [id, `IT-${id.slice(0, 8)}`, opts.cost === undefined ? 10 : (opts.cost ?? 0)],
    );
    if (opts.qty !== 0 || opts.value !== 0) {
      await pool.query(
        `INSERT INTO public.inventory (product_id, warehouse_id, quantity, owner_type)
         VALUES ($1, $2, $3, 'COMPANY')`,
        [id, warehouseId, opts.qty],
      );
      await pool.query(
        `INSERT INTO public.item_cost_layers
           (product_id, warehouse_id, owner_type, quantity, total_value, valuation_method,
            last_unit_cost)
         VALUES ($1, $2, 'COMPANY', $3, $4, 'MOVING_AVERAGE', $5)`,
        [id, warehouseId, opts.qty, opts.value, opts.qty ? opts.value / opts.qty : null],
      );
    }
    return id;
  }

  const post = (items: any[], extra: any = {}) =>
    service.postStockAdjustment(session, {
      warehouseId,
      reason: "stocktake",
      idempotencyKey: randomUUID(),
      items,
      ...extra,
    });

  async function position(productId: string) {
    const { rows } = await pool.query(
      `SELECT coalesce((SELECT quantity FROM public.inventory
                         WHERE product_id = $1 AND warehouse_id = $2 AND owner_type = 'COMPANY'), 0)::float8 AS qty,
              coalesce((SELECT total_value FROM public.item_cost_layers
                         WHERE product_id = $1 AND warehouse_id = $2 AND owner_type = 'COMPANY'), 0)::float8 AS value`,
      [productId, warehouseId],
    );
    return rows[0] as { qty: number; value: number };
  }

  /** مطابقة كاملة: المستند ↔ البنود ↔ الحركات ↔ القيد، والتواريخ. */
  async function reconcile(adjustmentId: string) {
    const doc = (
      await pool.query(
        `SELECT total_value::text, effective_date::text FROM public.stock_adjustments WHERE id = $1`,
        [adjustmentId],
      )
    ).rows[0];
    const items = (
      await pool.query(
        `SELECT product_id::text, quantity::float8 AS qty, total_cost::text AS total,
                counted_qty::float8, system_qty::float8
           FROM public.stock_adjustment_items WHERE adjustment_id = $1`,
        [adjustmentId],
      )
    ).rows;
    const moves = (
      await pool.query(
        `SELECT product_id::text, quantity::float8 AS qty, total_cost::text AS total,
                (created_at AT TIME ZONE 'Asia/Aden')::date::text AS day
           FROM public.stock_movements
          WHERE source_type = 'stock_adjustment' AND source_id = $1`,
        [adjustmentId],
      )
    ).rows;
    assert.equal(moves.length, items.length, "حركة لكل بند");
    const sumItems = (
      await pool.query(
        `SELECT coalesce(sum(total_cost), 0)::text AS s FROM public.stock_adjustment_items WHERE adjustment_id = $1`,
        [adjustmentId],
      )
    ).rows[0].s;
    assert.equal(Number(doc.total_value), Number(sumItems), "إجمالي المستند = مجموع البنود");
    for (const it of items) {
      const m = moves.find((x: any) => x.product_id === it.product_id);
      assert.ok(m, "حركة البند موجودة");
      assert.equal(m.qty, it.qty, "كمية الحركة = كمية البند");
      assert.equal(Number(m.total), Number(it.total), "قيمة الحركة = قيمة البند (9 منازل)");
      assert.equal(m.day, doc.effective_date, "يوم الحركة = تاريخ المستند");
      assert.equal(
        Math.round((it.counted_qty - it.system_qty) * 1000) / 1000,
        it.qty,
        "الفرق = المعدود − النظام",
      );
    }
    const gl = (
      await pool.query(
        `SELECT je.entry_date::text AS day,
                coalesce(sum(CASE WHEN a.code LIKE '131%' THEN jl.debit - jl.credit END), 0)::text AS inv,
                coalesce(sum(CASE WHEN a.code IN ('5911', '5921') THEN jl.debit - jl.credit END), 0)::text AS diff,
                coalesce(sum(CASE WHEN a.code = '5112' THEN jl.debit - jl.credit END), 0)::text AS reval,
                sum(jl.debit)::text AS dr, sum(jl.credit)::text AS cr
           FROM public.journal_entries je
           JOIN public.journal_lines jl ON jl.entry_id = je.id
           JOIN public.accounts a ON a.id = jl.account_id
          WHERE je.source_type = 'stock_adjustment' AND je.source_id = $1
          GROUP BY je.entry_date`,
        [adjustmentId],
      )
    ).rows;
    const signed = items.reduce(
      (s: number, i: any) => s + ((i.qty > 0 ? 1 : -1) * Math.round(Number(i.total) * 100)) / 100,
      0,
    );
    if (gl.length === 0) {
      assert.equal(Math.round(signed * 100), 0, "لا قيد إلا لمستند بلا قيمة");
      return { inv: 0, diff: 0, reval: 0 };
    }
    assert.equal(gl.length, 1, "قيد واحد للمستند");
    assert.equal(gl[0].day, doc.effective_date, "تاريخ القيد = تاريخ المستند");
    assert.equal(Number(gl[0].dr), Number(gl[0].cr), "القيد متوازن");
    assert.equal(Number(gl[0].inv), Math.round(signed * 100) / 100, "حساب المخزون = قيمة البنود");
    return { inv: Number(gl[0].inv), diff: Number(gl[0].diff), reval: Number(gl[0].reval) };
  }

  test("S1/S2 عجز بالمتوسط الكسري: المستند = الحركة = الأستاذ", async () => {
    const p = await product({ qty: 3, value: 10 });
    const r = await post([{ productId: p, countedQty: 2, expectedQty: 3, unitCost: 1 }]);
    const g = await reconcile(r.adjustmentId);
    assert.deepEqual(await position(p), { qty: 2, value: 6.666666667 });
    assert.equal(g.inv, -3.33);
    assert.equal(g.diff, 3.33);
    assert.equal(g.reval, 0);
    assert.equal(r.documentNumber.startsWith("ADJ-"), true);
  });

  test("S3 زيادة بمتوسط المستودع: المتوسط لا يتغير", async () => {
    const p = await product({ qty: 10, value: 100 });
    const r = await post([{ productId: p, countedQty: 12, expectedQty: 10 }]);
    await reconcile(r.adjustmentId);
    const pos = await position(p);
    assert.deepEqual(pos, { qty: 12, value: 120 });
    const src = (
      await pool.query(
        `SELECT valuation_source FROM public.stock_adjustment_items WHERE adjustment_id = $1`,
        [r.adjustmentId],
      )
    ).rows[0].valuation_source;
    assert.equal(src, "LAYER_AVERAGE");
  });

  test("S4 تغيّر الرصيد بعد الجرد: تعارض ولا أثر في أي جدول", async () => {
    const p = await product({ qty: 10, value: 100 });
    await assert.rejects(
      () => post([{ productId: p, countedQty: 8, expectedQty: 11 }]),
      /تغيّر رصيد النظام منذ الجرد/,
    );
    assert.deepEqual(await position(p), { qty: 10, value: 100 });
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM public.stock_movements WHERE product_id = $1`,
      [p],
    );
    assert.equal(rows[0].n, 0);
  });

  test("S4 تسويتان متزامنتان على الصنف نفسه بالرصيد نفسه: تنجح واحدة وتُرفض الأخرى", async () => {
    const p = await product({ qty: 10, value: 100 });
    const results = await Promise.allSettled([
      post([{ productId: p, countedQty: 8, expectedQty: 10 }]),
      post([{ productId: p, countedQty: 9, expectedQty: 10 }]),
    ]);
    const ok = results.filter((x) => x.status === "fulfilled");
    assert.equal(ok.length, 1, "واحدة فقط تنجح");
    const final = await position(p);
    assert.ok(final.qty === 8 || final.qty === 9, "الرصيد = الكمية المعدودة للتسوية الناجحة");
    await reconcile((ok[0] as PromiseFulfilledResult<any>).value.adjustmentId);
  });

  test("S5 قيد القاعدة يمنع تكرار الصنف في المستند الجديد", async () => {
    const p = await product({ qty: 10, value: 100 });
    const r = await post([{ productId: p, countedQty: 9, expectedQty: 10 }]);
    await assert.rejects(
      () =>
        pool.query(
          `INSERT INTO public.stock_adjustment_items
             (adjustment_id, product_id, quantity, unit_cost, total_cost, counted_qty, system_qty)
           VALUES ($1, $2, -1, 10, 10, 8, 9)`,
          [r.adjustmentId, p],
        ),
      /ux_stock_adjustment_items_product_per_document/,
    );
    await assert.rejects(() =>
      pool.query(
        `INSERT INTO public.stock_adjustment_items
             (adjustment_id, product_id, quantity, unit_cost, total_cost, counted_qty, system_qty)
           VALUES ($1, $2, -5, 10, 10, 8, 9)`,
        [r.adjustmentId, randomUUID()],
      ),
    );
  });

  test("S6 صنف بقيمة صفر: تتحدث الكمية بلا قيد", async () => {
    const p = await product({ qty: 10, value: 0, cost: 0 });
    const r = await post([{ productId: p, countedQty: 6, expectedQty: 10 }]);
    const g = await reconcile(r.adjustmentId);
    assert.deepEqual(await position(p), { qty: 6, value: 0 });
    assert.equal(g.inv, 0);
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM public.journal_entries WHERE source_id = $1`,
      [r.adjustmentId],
    );
    assert.equal(rows[0].n, 0);
  });

  test("S7 تغطية رصيد سالب بالمتوسط المؤقت", async () => {
    const p = await product({ qty: -5, value: -50 });
    const r = await post([{ productId: p, countedQty: 3, expectedQty: -5 }]);
    const g = await reconcile(r.adjustmentId);
    assert.deepEqual(await position(p), { qty: 3, value: 30 });
    assert.equal(g.inv, 80);
    assert.equal(g.reval, 0);
  });

  test("S10 الطلب نفسه متزامناً ومتتابعاً: مستند واحد", async () => {
    const p = await product({ qty: 10, value: 100 });
    const key = randomUUID();
    const body = [{ productId: p, countedQty: 7, expectedQty: 10 }];
    const [a, b] = await Promise.all([
      post(body, { idempotencyKey: key }),
      post(body, { idempotencyKey: key }),
    ]);
    const c = await post(body, { idempotencyKey: key });
    assert.equal(a.adjustmentId, b.adjustmentId);
    assert.equal(a.adjustmentId, c.adjustmentId);
    assert.equal([a, b, c].filter((x) => !x.replayed).length, 1);
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM public.stock_adjustments WHERE idempotency_key = $1`,
      [key],
    );
    assert.equal(rows[0].n, 1);
    assert.deepEqual(await position(p), { qty: 7, value: 70 });
    await reconcile(a.adjustmentId);
  });

  test("S11 التاريخ: اليوم التشغيلي فقط، والمستقبلي/السابق مرفوضان", async () => {
    const p = await product({ qty: 10, value: 100 });
    await assert.rejects(
      () =>
        post([{ productId: p, countedQty: 9, expectedQty: 10 }], { effectiveDate: "2099-01-01" }),
      /مستقبلي/,
    );
    await assert.rejects(
      () =>
        post([{ productId: p, countedQty: 9, expectedQty: 10 }], { effectiveDate: "2026-01-02" }),
      /فقط/,
    );
    const r = await post([{ productId: p, countedQty: 9, expectedQty: 10 }]);
    const { rows } = await pool.query(
      `SELECT effective_date::text AS d FROM public.stock_adjustments WHERE id = $1`,
      [r.adjustmentId],
    );
    assert.equal(rows[0].d, businessTodayKey());
    await reconcile(r.adjustmentId);
  });

  test("مستند مختلط متعدد الأصناف: مطابقة كاملة", async () => {
    const a = await product({ qty: 10, value: 100 });
    const b = await product({ qty: 7, value: 22 });
    const c = await product({ qty: 0, value: 0, cost: 4 });
    const r = await post([
      { productId: a, countedQty: 9.5, expectedQty: 10 },
      { productId: b, countedQty: 9.125, expectedQty: 7 },
      { productId: c, countedQty: 2, expectedQty: 0 },
    ]);
    await reconcile(r.adjustmentId);
    assert.equal((await position(a)).qty, 9.5);
    assert.equal((await position(b)).qty, 9.125);
    assert.deepEqual(await position(c), { qty: 2, value: 8 });
  });
});
