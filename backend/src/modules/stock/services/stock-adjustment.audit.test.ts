/**
 * سيناريوهات التسوية الجردية S1–S11 بعد الإصلاح — تشغّل الخدمة الحقيقية
 * StockService.postStockAdjustment مع محرك المخزون الحقيقي StockEngine فوق مستودع بيانات
 * في الذاكرة يحاكي: أقفال المعاملة الاستشارية، والتراجع الكامل عند الخطأ.
 *
 * كل سيناريو يتحقق من ثلاث طبقات معاً: رصيد/طبقة التكلفة، ومستند التسوية وبنوده،
 * والقيد المحاسبي — وأن القيم الثلاث متطابقة (لا يكفي أن يتوازن القيد).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { StockEngine } from "../domain/stock-engine";
import { StockService } from "./stock.service";
import { roundN } from "../infrastructure/stock.repository";
import { stockAdjustmentSchema } from "../dto/stock.dto";
import { businessTodayKey } from "../../../core/database/business-time";

const WH = "22222222-2222-4222-8222-222222222222";
const P = "11111111-1111-4111-8111-111111111111";
const Q = "33333333-3333-4333-8333-333333333333";

type Pos = { qty: number; layerQty: number; layerVal: number; lastUnitCost: number | null };

function fixture(
  init: Record<string, Partial<Pos> & { cost?: number | null }>,
  opts: { roles?: string[] } = {},
) {
  const roles = new Set(opts.roles ?? ["owner"]);
  let pos = new Map<string, Pos>();
  let cost = new Map<string, number | null>();
  for (const [id, v] of Object.entries(init)) {
    pos.set(id, {
      qty: v.qty ?? 0,
      layerQty: v.layerQty ?? v.qty ?? 0,
      layerVal: v.layerVal ?? 0,
      lastUnitCost: v.lastUnitCost ?? null,
    });
    cost.set(id, v.cost === undefined ? 10 : v.cost);
  }
  let docs: any[] = [];
  let items: any[] = [];
  let movements: any[] = [];
  let journals: any[] = [];
  const g = (id: string) => pos.get(id)!;

  // أقفال استشارية حقيقية بين المعاملات المتزامنة (تحاكي pg_advisory_xact_lock).
  const lockTails = new Map<string, Promise<void>>();
  const repo: any = {
    companyCostingMethod: async () => "MOVING_AVERAGE",
    companyAllowsNegativeSales: async () => false,
    companyAllowsNegativeMillingFuel: async () => false,
    itemNatureAndPolicy: async () => ({ nature: "GOOD", policy: "TRACKED" }),
    lockInventoryQty: async (_t: any, k: any) => g(k.productId).qty,
    upsertInventory: async (_t: any, k: any, q: number) => (g(k.productId).qty = q),
    lockCostLayer: async (_t: any, k: any) => ({
      qty: g(k.productId).layerQty,
      value: g(k.productId).layerVal,
    }),
    costLayerValue: async (_t: any, k: any) => g(k.productId).layerVal,
    costLayerLastUnitCost: async (_t: any, k: any) => g(k.productId).lastUnitCost,
    upsertCostLayer: async (_t: any, k: any, d: any) => {
      g(k.productId).layerQty = d.qty1;
      // numeric في القاعدة يُقرأ لاحقًا كرقم؛ المحرك يكتب نصًا دقيقًا.
      g(k.productId).layerVal = Number(d.val1);
      g(k.productId).lastUnitCost = Number(d.lastUnitCost);
    },
    productCostPrice: async (_t: any, id: string) => cost.get(id) ?? null,
    productDisplayNames: async (_t: any, ids: string[]) =>
      new Map(ids.map((id) => [id, `صنف-${id.slice(0, 4)}`])),
    setStockEngine: async () => {},
    insertStockMovement: async (_t: any, a: any) => {
      movements.push({ ...a });
      return `m${movements.length}`;
    },
    updateMovementCosts: async (_t: any, id: string, totalCost: number, unitCost: number) => {
      const m = movements[Number(id.slice(1)) - 1];
      m.totalCost = Number(totalCost);
      m.unitCostActual = unitCost;
    },
    insertCostTransaction: async () => {},
    insertCostAudit: async () => {},
    nextStockAdjustmentNumber: async () => `ADJ-${docs.length + 1}`,
    lockAdjustmentIdempotencyKey: async (t: any, key: string) => {
      const prev = lockTails.get(key) ?? Promise.resolve();
      let release!: () => void;
      const mine = new Promise<void>((r) => (release = r));
      lockTails.set(
        key,
        prev.then(() => mine),
      );
      await prev;
      t.releases.push(release);
    },
    findStockAdjustmentByIdempotencyKey: async (_t: any, key: string) => {
      const d = docs.find((x) => x.idempotencyKey === key);
      return d ? { id: d.id, documentNumber: d.documentNumber, requestHash: d.requestHash } : null;
    },
    insertStockAdjustment: async (_t: any, a: any) => {
      const id = `adj${docs.length + 1}`;
      docs.push({ ...a, id, total_value: 0 });
      return id;
    },
    insertStockAdjustmentItem: async (_t: any, a: any) => {
      if (items.some((i) => i.adjustmentId === a.adjustmentId && i.productId === a.productId)) {
        throw new Error("ux_stock_adjustment_items_product_per_document");
      }
      if (a.countedQty !== null && roundN(a.countedQty - a.systemQty, 3) !== a.quantity) {
        throw new Error("stock_adjustment_items_count_consistency_check");
      }
      items.push({ ...a });
    },
    updateStockAdjustmentTotal: async (_t: any, id: string, v: number) =>
      (docs.find((d) => d.id === id).total_value = v),
    stockItemClassCode: async () => "1313",
  };

  const snapshot = () => ({
    pos: new Map([...pos].map(([k, v]) => [k, { ...v }])),
    cost: new Map(cost),
    docs: docs.map((d) => ({ ...d })),
    items: items.map((i) => ({ ...i })),
    movements: movements.map((m) => ({ ...m })),
    journals: [...journals],
  });
  const restore = (s: ReturnType<typeof snapshot>) => {
    pos = s.pos;
    cost = s.cost;
    docs = s.docs;
    items = s.items;
    movements = s.movements;
    journals = s.journals;
  };
  const txRunner = {
    withTransaction: async (fn: any) => {
      const tx: any = {
        releases: [] as Array<() => void>,
        query: async (sql: string, params: any[]) => {
          if (sql.includes("FROM public.item_cost_layers")) {
            const p = pos.get(params[0])!;
            return {
              rows: [{ avg_cost: p.layerQty > 0 ? String(p.layerVal / p.layerQty) : null }],
            };
          }
          if (sql.includes("UPDATE public.products")) cost.set(params[1], Number(params[0]));
          return { rows: [] };
        },
      };
      // يأخذ الأقفال أولاً ثم يلتقط الحالة (كما يرى PostgreSQL الصفوف بعد القفل).
      let snap: ReturnType<typeof snapshot> | null = null;
      const origLock = repo.lockAdjustmentIdempotencyKey;
      try {
        snap = snapshot();
        tx.afterLock = () => (snap = snapshot());
        return await fn(tx);
      } catch (e) {
        if (snap) restore(snap);
        throw e;
      } finally {
        repo.lockAdjustmentIdempotencyKey = origLock;
        tx.releases.forEach((r: () => void) => r());
      }
    },
  };
  const realLock = repo.lockAdjustmentIdempotencyKey;
  repo.lockAdjustmentIdempotencyKey = async (t: any, key: string) => {
    await realLock(t, key);
    t.afterLock?.();
  };

  const service = new StockService(
    txRunner as any,
    repo,
    new StockEngine(repo),
    { hasRole: async (_t: any, _u: string, r: string) => roles.has(r) } as any,
    {
      createJournalEntryInner: async (_t: any, _s: any, e: any) => {
        const d = roundN(
          e.lines.reduce((s: number, l: any) => s + (l.debit ?? 0), 0),
          2,
        );
        const c = roundN(
          e.lines.reduce((s: number, l: any) => s + (l.credit ?? 0), 0),
          2,
        );
        assert.equal(d, c, "journal must balance");
        journals.push(e);
        return { entryId: "je", entryNumber: "JE" };
      },
    } as any,
  );

  /** يمر بالتحقق نفسه الذي يطبقه الـ controller (zod) ثم يستدعي الخدمة. */
  const post = async (lines: any[], extra: any = {}) => {
    const parsed = stockAdjustmentSchema.parse({
      warehouseId: WH,
      reason: "stocktake",
      items: lines,
      ...extra,
    });
    return service.postStockAdjustment({ userId: "u" } as any, parsed as any);
  };
  /** يتجاوز التحقق عمداً لاختبار دفاعات الخدمة نفسها. */
  const postRaw = (body: any) =>
    service.postStockAdjustment(
      { userId: "u" } as any,
      {
        warehouseId: WH,
        reason: "stocktake",
        ...body,
      } as any,
    );
  const sum = (code: string) =>
    roundN(
      journals
        .flatMap((j) => j.lines)
        .filter((l: any) => l.account_code === code)
        .reduce((s: number, l: any) => s + (l.debit ?? 0) - (l.credit ?? 0), 0),
      2,
    );

  /** مطابقة المستند ↔ الحركات ↔ الأستاذ: الكميات والقيم. */
  const reconcile = () => {
    for (const d of docs) {
      const dItems = items.filter((i) => i.adjustmentId === d.id);
      const dMoves = movements.filter((m) => m.sourceId === d.id);
      assert.equal(dItems.length, dMoves.length, "سطر لكل حركة");
      for (const it of dItems) {
        const m = dMoves.find((x) => x.productId === it.productId)!;
        assert.equal(m.signedQty, it.quantity, "كمية الحركة = كمية البند");
        assert.equal(roundN(m.totalCost, 9), roundN(it.totalCost, 9), "قيمة الحركة = قيمة البند");
      }
      const itemsTotal = roundN(
        dItems.reduce((s, i) => s + i.totalCost, 0),
        9,
      );
      assert.equal(roundN(d.total_value, 9), itemsTotal, "إجمالي المستند = مجموع البنود");
      const je = journals.find((j) => j.sourceId === d.id);
      const signedValue = dItems.reduce(
        (s, i) => s + (i.quantity > 0 ? roundN(i.totalCost, 2) : -roundN(i.totalCost, 2)),
        0,
      );
      const inv = je
        ? je.lines
            .filter((l: any) => l.account_code === "1313")
            .reduce((s: number, l: any) => s + (l.debit ?? 0) - (l.credit ?? 0), 0)
        : 0;
      assert.equal(roundN(inv, 2), roundN(signedValue, 2), "حساب المخزون = قيمة البنود");
      if (je) assert.equal(je.entryDate, d.effectiveDate, "تاريخ القيد = تاريخ المستند");
    }
  };
  return {
    post,
    postRaw,
    get pos() {
      return pos;
    },
    get cost() {
      return cost;
    },
    get docs() {
      return docs;
    },
    get items() {
      return items;
    },
    get movements() {
      return movements;
    },
    get journals() {
      return journals;
    },
    sum,
    reconcile,
  };
}

/* ───────────────────────────── S1 (سليم ويجب أن يبقى) */

test("S1 عجز طبيعي: معدود 5 من 10 بمتوسط 10 → صرف 50 على 5921", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  const r = await f.post([{ productId: P, countedQty: 5, expectedQty: 10 }]);
  assert.equal(f.pos.get(P)!.qty, 5);
  assert.equal(f.pos.get(P)!.layerVal, 50);
  assert.equal(f.sum("1313"), -50);
  assert.equal(f.sum("5921"), 50);
  assert.equal(f.sum("5112"), 0);
  assert.equal(r.totalValue, 50);
  assert.equal(f.items[0].quantity, -5);
  assert.equal(f.items[0].systemQty, 10);
  assert.equal(f.items[0].countedQty, 5);
  assert.equal(f.items[0].valuationSource, "LAYER_AVERAGE");
  f.reconcile();
});

/* ───────────────────────────── S2 */

test("S2 تكلفة العجز من الطبقة لا من العميل: المستند = الحركة = القيد", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  // حقل unitCost القديم يُتجاهل (zod يحذف الحقول غير المعرفة)
  await f.post([{ productId: P, countedQty: 5, expectedQty: 10, unitCost: 2 }]);
  assert.equal(f.sum("1313"), -50);
  assert.equal(f.sum("5921"), 50);
  assert.equal(f.sum("5112"), 0, "لا فروق تقييم وهمية");
  assert.equal(f.docs[0].total_value, 50);
  assert.equal(f.items[0].unitCost, 10);
  f.reconcile();
});

test("S2 متوسط كسري: قيمة البند بدقة 9 منازل تطابق الحركة، والقيد بدقة العملة", async () => {
  const f = fixture({ [P]: { qty: 3, layerVal: 10 } });
  await f.post([{ productId: P, countedQty: 2, expectedQty: 3 }]);
  assert.equal(f.items[0].totalCost, 3.333333333);
  assert.equal(f.movements[0].totalCost, 3.333333333);
  assert.equal(f.pos.get(P)!.layerVal, 6.666666667);
  assert.equal(f.sum("1313"), -3.33);
  f.reconcile();
});

test("S2 عجز حتى الصفر: يُصرف كامل قيمة الطبقة بلا بواقٍ", async () => {
  const f = fixture({ [P]: { qty: 3, layerVal: 10 } });
  await f.post([{ productId: P, countedQty: 0, expectedQty: 3 }]);
  assert.equal(f.pos.get(P)!.qty, 0);
  assert.equal(f.pos.get(P)!.layerVal, 0);
  assert.equal(f.items[0].totalCost, 10);
  assert.equal(f.sum("1313"), -10);
  f.reconcile();
});

/* ───────────────────────────── S3 */

test("S3 زيادة جرد تُقيَّم بمتوسط المستودع فلا يتغير المتوسط", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await f.post([{ productId: P, countedQty: 11, expectedQty: 10 }]);
  assert.equal(f.pos.get(P)!.qty, 11);
  assert.equal(f.pos.get(P)!.layerVal, 110);
  assert.equal(roundN(f.pos.get(P)!.layerVal / f.pos.get(P)!.qty, 9), 10, "المتوسط ثابت");
  assert.equal(f.cost.get(P), 10);
  assert.equal(f.sum("1313"), 10);
  assert.equal(f.sum("5911"), -10);
  assert.equal(f.items[0].valuationSource, "LAYER_AVERAGE");
  f.reconcile();
});

test("S3 تكلفة يدوية مرفوضة لصنف له تكلفة نظامية ولا أثر لأي شيء", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await assert.rejects(
    () => f.post([{ productId: P, countedQty: 11, expectedQty: 10, manualUnitCost: 1000 }]),
    /لا تُقبل تكلفة يدوية/,
  );
  assert.equal(f.pos.get(P)!.qty, 10);
  assert.equal(f.pos.get(P)!.layerVal, 100);
  assert.equal(f.docs.length, 0);
  assert.equal(f.journals.length, 0);
});

test("S3 زيادة لصنف رصيده صفر: آخر تكلفة في المستودع ثم متوسط الشركة", async () => {
  const a = fixture({ [P]: { qty: 0, layerVal: 0, lastUnitCost: 12, cost: 9 } });
  await a.post([{ productId: P, countedQty: 2, expectedQty: 0 }]);
  assert.equal(a.items[0].valuationSource, "LAST_UNIT_COST");
  assert.equal(a.pos.get(P)!.layerVal, 24);
  a.reconcile();

  const b = fixture({ [P]: { qty: 0, layerVal: 0, lastUnitCost: null, cost: 9 } });
  await b.post([{ productId: P, countedQty: 2, expectedQty: 0 }]);
  assert.equal(b.items[0].valuationSource, "COMPANY_AVERAGE");
  assert.equal(b.pos.get(P)!.layerVal, 18);
  b.reconcile();
});

test("S3 تكلفة يدوية لصنف بلا أي تكلفة: للمالك/المحاسب فقط", async () => {
  const denied = fixture({ [P]: { qty: 0, cost: null } }, { roles: ["warehouse"] });
  await assert.rejects(
    () => denied.post([{ productId: P, countedQty: 4, expectedQty: 0, manualUnitCost: 7.5 }]),
    /مقصور على المالك أو المحاسب/,
  );
  assert.equal(denied.pos.get(P)!.qty, 0);

  const ok = fixture({ [P]: { qty: 0, cost: null } }, { roles: ["accountant"] });
  await ok.post([{ productId: P, countedQty: 4, expectedQty: 0, manualUnitCost: 7.5 }]);
  assert.equal(ok.items[0].valuationSource, "MANUAL");
  assert.equal(ok.pos.get(P)!.layerVal, 30);
  assert.equal(ok.sum("1313"), 30);
  ok.reconcile();
});

/* ───────────────────────────── S4 */

test("S4 تغيّر الرصيد بين الجرد والاعتماد: رفض كامل برسالة واضحة دون أي أثر", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  // المستخدم رأى 10 وعدّ 8، ثم بيعت 3 وحدات قبل الاعتماد.
  f.pos.get(P)!.qty = 7;
  f.pos.get(P)!.layerQty = 7;
  f.pos.get(P)!.layerVal = 70;
  await assert.rejects(
    () => f.post([{ productId: P, countedQty: 8, expectedQty: 10 }]),
    (e: any) => {
      assert.equal(e.code, "CONFLICT");
      assert.match(e.message, /تغيّر رصيد النظام منذ الجرد/);
      assert.match(e.message, /كان 10 وأصبح 7/);
      return true;
    },
  );
  assert.equal(f.pos.get(P)!.qty, 7);
  assert.equal(f.docs.length, 0);
  assert.equal(f.journals.length, 0);
});

test("S4 بعد تحديث الرصيد: الرصيد النهائي = الكمية المعدودة بالضبط", async () => {
  const f = fixture({ [P]: { qty: 7, layerVal: 70 } });
  await f.post([{ productId: P, countedQty: 8, expectedQty: 7 }]);
  assert.equal(f.pos.get(P)!.qty, 8);
  assert.equal(f.items[0].quantity, 1);
  f.reconcile();
});

test("S4 مستند متعدد الأسطر: تعارض سطر واحد يرفض المستند كله (ذري)", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 }, [Q]: { qty: 5, layerVal: 50 } });
  f.pos.get(Q)!.qty = 4;
  await assert.rejects(() =>
    f.post([
      { productId: P, countedQty: 9, expectedQty: 10 },
      { productId: Q, countedQty: 3, expectedQty: 5 },
    ]),
  );
  assert.equal(f.pos.get(P)!.qty, 10);
  assert.equal(f.movements.length, 0);
});

/* ───────────────────────────── S5 */

test("S5 تكرار الصنف: يرفضه التحقق برسالة تحدد السطرين", () => {
  const r = stockAdjustmentSchema.safeParse({
    warehouseId: WH,
    reason: "stocktake",
    items: [
      { productId: P, countedQty: 8, expectedQty: 10 },
      { productId: P, countedQty: 8, expectedQty: 10 },
    ],
  });
  assert.equal(r.success, false);
  assert.match(r.error!.issues[0].message, /الصنف مكرر في التسوية \(السطران 1 و2\)/);
});

test("S5 تكرار الصنف: ترفضه الخدمة أيضاً لو تجاوز أحدٌ التحقق", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await assert.rejects(
    () =>
      f.postRaw({
        items: [
          { productId: P, countedQty: 8, expectedQty: 10 },
          { productId: P, countedQty: 8, expectedQty: 10 },
        ],
      }),
    /الصنف مكرر/,
  );
  assert.equal(f.pos.get(P)!.qty, 10);
  assert.equal(f.docs.length, 0);
});

/* ───────────────────────────── S6 */

test("S6 عجز لصنف قيمته صفر: تتحدث الكمية بلا قيد وهمي ولا فروق تقييم", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 0, cost: 0 } });
  await f.post([{ productId: P, countedQty: 5, expectedQty: 10 }]);
  assert.equal(f.pos.get(P)!.qty, 5);
  assert.equal(f.pos.get(P)!.layerVal, 0);
  assert.equal(f.journals.length, 0, "لا قيد بمبلغ صفري أو بين حسابي مصروف");
  assert.equal(f.sum("5112"), 0);
  assert.equal(f.items[0].totalCost, 0);
  assert.equal(f.items[0].valuationSource, "ZERO");
  f.reconcile();
});

test("S6 زيادة لصنف بلا أي تكلفة: تتحدث الكمية بقيمة صفر بلا قيد", async () => {
  const f = fixture({ [P]: { qty: 0, layerVal: 0, cost: null } });
  await f.post([{ productId: P, countedQty: 3, expectedQty: 0 }]);
  assert.equal(f.pos.get(P)!.qty, 3);
  assert.equal(f.journals.length, 0);
  assert.equal(f.items[0].valuationSource, "ZERO");
  f.reconcile();
});

test("S6 مستند مختلط (صنف بقيمة وصنف بصفر): القيد بالصنف ذي القيمة فقط", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 }, [Q]: { qty: 4, layerVal: 0, cost: 0 } });
  await f.post([
    { productId: P, countedQty: 9, expectedQty: 10 },
    { productId: Q, countedQty: 2, expectedQty: 4 },
  ]);
  assert.equal(f.pos.get(Q)!.qty, 2);
  assert.equal(f.sum("1313"), -10);
  assert.equal(f.journals[0].lines.length, 2);
  f.reconcile();
});

/* ───────────────────────────── S7 */

test("S7 زيادة تغطي رصيداً سالباً: التقييم بالمتوسط المؤقت ولا إعادة تقييم وهمية", async () => {
  const f = fixture({ [P]: { qty: -5, layerQty: -5, layerVal: -50 } });
  await f.post([{ productId: P, countedQty: 3, expectedQty: -5 }]);
  assert.equal(f.pos.get(P)!.qty, 3);
  assert.equal(f.pos.get(P)!.layerVal, 30);
  assert.equal(roundN(f.pos.get(P)!.layerVal / f.pos.get(P)!.qty, 9), 10);
  assert.equal(f.sum("1313"), 80);
  assert.equal(f.sum("5911"), -80);
  assert.equal(f.items[0].valuationSource, "NEGATIVE_LAYER_AVERAGE");
  f.reconcile();
});

test("S7 تغطية الرصيد السالب حتى الصفر بالضبط", async () => {
  const f = fixture({ [P]: { qty: -4, layerQty: -4, layerVal: -48 } });
  await f.post([{ productId: P, countedQty: 0, expectedQty: -4 }]);
  assert.equal(f.pos.get(P)!.qty, 0);
  assert.equal(f.pos.get(P)!.layerVal, 0);
  assert.equal(f.sum("1313"), 48);
  f.reconcile();
});

/* ───────────────────────────── S8 (سليم ويجب أن يبقى) */

test("S8 لا يمكن أن يتجاوز العجز الرصيد: الكمية المعدودة السالبة مرفوضة", async () => {
  const f = fixture({ [P]: { qty: 3, layerVal: 30 } });
  await assert.rejects(
    () => f.post([{ productId: P, countedQty: -2, expectedQty: 3 }]),
    /لا يمكن أن تكون سالبة/,
  );
  assert.equal(f.pos.get(P)!.qty, 3);
});

test("S8 المحرك ما زال يرفض صرفاً يتجاوز الرصيد (حماية المسارات الأخرى)", async () => {
  const f = fixture({ [P]: { qty: 3, layerVal: 30 } });
  const repo: any = {
    companyCostingMethod: async () => "MOVING_AVERAGE",
    companyAllowsNegativeSales: async () => false,
    itemNatureAndPolicy: async () => ({ nature: "GOOD", policy: "TRACKED" }),
    lockInventoryQty: async () => 3,
    setStockEngine: async () => {},
  };
  await assert.rejects(() =>
    new StockEngine(repo).postStockDelta(
      {} as any,
      {
        productId: P,
        warehouseId: WH,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -5,
        unitCost: null,
        movementKind: "ADJUSTMENT",
        sourceType: "stock_adjustment",
        sourceId: "x",
        note: "x",
        actorId: "u",
        movementTypeLegacy: "adjustment",
      } as any,
    ),
  );
  assert.equal(f.pos.get(P)!.qty, 3);
});

/* ───────────────────────────── S9 */

test("S9 الدقة: أكثر من 3 منازل يُرفض في التحقق برسالة عربية واضحة", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await assert.rejects(
    () => f.post([{ productId: P, countedQty: 9.9995, expectedQty: 10 }]),
    /ثلاث منازل عشرية كحد أقصى/,
  );
  assert.equal(f.movements.length, 0);
});

test("S9 الدقة: 3 منازل وضجيج الأعداد العشرية مقبولان ويُقرَّبان بدقة", async () => {
  const f = fixture({ [P]: { qty: 10.3, layerVal: 103 } });
  await f.post([{ productId: P, countedQty: 0.1 + 0.2, expectedQty: 10.3 }]);
  assert.equal(f.items[0].countedQty, 0.3);
  assert.equal(f.items[0].quantity, -10);
  assert.equal(f.pos.get(P)!.qty, 0.3);
  f.reconcile();
});

test("S9 قيم غير صالحة: نص، لانهاية، تجاوز الحد الأقصى", () => {
  for (const countedQty of ["5", Infinity, 1e12, Number.NaN]) {
    const r = stockAdjustmentSchema.safeParse({
      warehouseId: WH,
      reason: "x",
      items: [{ productId: P, countedQty, expectedQty: 0 }],
    });
    assert.equal(r.success, false, `يجب رفض ${String(countedQty)}`);
  }
});

test("S9 لا فروق: رسالة واضحة ولا مستند فارغ", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await assert.rejects(
    () => f.post([{ productId: P, countedQty: 10, expectedQty: 10 }]),
    /لا توجد فروق/,
  );
  assert.equal(f.docs.length, 0);
});

/* ───────────────────────────── S10 */

test("S10 الطلب نفسه مرتين بنفس المفتاح: تسوية واحدة والثاني يعيد المستند الأصلي", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  const body = [{ productId: P, countedQty: 8, expectedQty: 10 }];
  const first = await f.post(body, { idempotencyKey: "key-0000000001" });
  const second = await f.post(body, { idempotencyKey: "key-0000000001" });
  assert.equal(f.docs.length, 1);
  assert.equal(f.journals.length, 1);
  assert.equal(f.movements.length, 1);
  assert.equal(f.pos.get(P)!.qty, 8);
  assert.equal(second.replayed, true);
  assert.equal(second.adjustmentId, first.adjustmentId);
  f.reconcile();
});

test("S10 طلبان متزامنان بنفس المفتاح: القفل يمنع الترحيل المزدوج", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  const body = [{ productId: P, countedQty: 8, expectedQty: 10 }];
  const [a, b] = await Promise.all([
    f.post(body, { idempotencyKey: "key-concurrent-1" }),
    f.post(body, { idempotencyKey: "key-concurrent-1" }),
  ]);
  assert.equal(f.docs.length, 1);
  assert.equal(f.pos.get(P)!.qty, 8);
  assert.equal([a.replayed, b.replayed].filter(Boolean).length, 1);
});

test("S10 المفتاح نفسه بمحتوى مختلف: تعارض صريح", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await f.post([{ productId: P, countedQty: 8, expectedQty: 10 }], {
    idempotencyKey: "key-0000000002",
  });
  await assert.rejects(
    () =>
      f.post([{ productId: P, countedQty: 7, expectedQty: 8 }], {
        idempotencyKey: "key-0000000002",
      }),
    (e: any) => e.code === "CONFLICT" && /بمحتوى مختلف/.test(e.message),
  );
  assert.equal(f.pos.get(P)!.qty, 8);
});

test("S10 إعادة محاولة بعد فشل: المفتاح لم يُستهلك لأن المعاملة تراجعت", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  f.pos.get(P)!.qty = 9; // تعارض
  await assert.rejects(() =>
    f.post([{ productId: P, countedQty: 8, expectedQty: 10 }], { idempotencyKey: "key-retry-001" }),
  );
  f.pos.get(P)!.qty = 10;
  const r = await f.post([{ productId: P, countedQty: 8, expectedQty: 10 }], {
    idempotencyKey: "key-retry-001",
  });
  assert.equal(r.replayed, false);
  assert.equal(f.docs.length, 1);
});

/* ───────────────────────────── S11 */

test("S11 تاريخ مستقبلي مرفوض", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await assert.rejects(
    () =>
      f.post([{ productId: P, countedQty: 9, expectedQty: 10 }], { effectiveDate: "2099-01-01" }),
    /تاريخ مستقبلي/,
  );
  assert.equal(f.docs.length, 0);
});

test("S11 تاريخ سابق مرفوض برسالة تشرح السياسة", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await assert.rejects(
    () =>
      f.post([{ productId: P, countedQty: 9, expectedQty: 10 }], { effectiveDate: "2020-01-01" }),
    /بتاريخ اليوم .* فقط/,
  );
});

test("S11 المستند والقيد بتاريخ اليوم التشغيلي (مع التاريخ أو بدونه)", async () => {
  const today = businessTodayKey();
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await f.post([{ productId: P, countedQty: 9, expectedQty: 10 }]);
  await f.post([{ productId: P, countedQty: 8, expectedQty: 9 }], { effectiveDate: today });
  for (const d of f.docs) assert.equal(d.effectiveDate, today);
  for (const j of f.journals) assert.equal(j.entryDate, today);
  f.reconcile();
});
