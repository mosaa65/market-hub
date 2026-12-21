/**
 * اختبارات تدقيق تسوية المخزون (سيناريوهات محاسبية) — تشغّل الخدمة الحقيقية
 * StockService.postStockAdjustment مع محرك المخزون الحقيقي فوق مستودع بيانات في الذاكرة.
 * كل اختبار يطبع النتيجة ويثبت السلوك الحالي، والملاحظات (FINDING) تشير إلى ثغرات.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { StockEngine } from "../domain/stock-engine";
import { StockService } from "./stock.service";
import { roundN } from "../infrastructure/stock.repository";

const WH = "22222222-2222-4222-8222-222222222222";
const P = "11111111-1111-4111-8111-111111111111";

type Pos = { qty: number; layerQty: number; layerVal: number };

function fixture(init: Record<string, Partial<Pos> & { cost?: number; itemClass?: string }>) {
  const pos = new Map<string, Pos>();
  const cost = new Map<string, number>();
  for (const [id, v] of Object.entries(init)) {
    pos.set(id, { qty: v.qty ?? 0, layerQty: v.layerQty ?? v.qty ?? 0, layerVal: v.layerVal ?? 0 });
    cost.set(id, v.cost ?? 10);
  }
  const docs: any[] = [];
  const items: any[] = [];
  const movements: any[] = [];
  const journals: any[] = [];
  const g = (id: string) => pos.get(id)!;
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
    upsertCostLayer: async (_t: any, k: any, d: any) => {
      g(k.productId).layerQty = d.qty1;
      g(k.productId).layerVal = d.val1;
    },
    productCostPrice: async (_t: any, id: string) => cost.get(id) ?? null,
    setStockEngine: async () => {},
    insertStockMovement: async (_t: any, a: any) => {
      movements.push(a);
      return `m${movements.length}`;
    },
    updateMovementCosts: async () => {},
    insertCostTransaction: async () => {},
    insertCostAudit: async () => {},
    nextStockAdjustmentNumber: async () => `ADJ-${docs.length + 1}`,
    insertStockAdjustment: async (_t: any, a: any) => {
      docs.push({ ...a, id: `adj${docs.length + 1}` });
      return `adj${docs.length}`;
    },
    insertStockAdjustmentItem: async (_t: any, a: any) => items.push(a),
    updateStockAdjustmentTotal: async (_t: any, id: string, v: number) =>
      (docs.find((d) => d.id === id).total_value = v),
    stockItemClassCode: async () => "1313",
  };
  const tx: any = {
    query: async (sql: string, params: any[]) => {
      if (sql.includes("FROM public.item_cost_layers")) {
        const p = pos.get(params[0])!;
        return { rows: [{ avg_cost: p.layerQty > 0 ? String(p.layerVal / p.layerQty) : null }] };
      }
      if (sql.includes("UPDATE public.products")) cost.set(params[1], Number(params[0]));
      return { rows: [] };
    },
  };
  const service = new StockService(
    { withTransaction: (fn: any) => fn(tx) } as any,
    repo,
    new StockEngine(repo),
    { hasRole: async () => true } as any,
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
  const post = (lines: any[], extra: any = {}) =>
    service.postStockAdjustment(
      { userId: "u" } as any,
      {
        warehouseId: WH,
        reason: "shortfall",
        items: lines,
        ...extra,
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
  return { post, pos, cost, docs, items, movements, journals, sum };
}

test("S1 عجز طبيعي: 5 وحدات بتكلفة المتوسط 10", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await f.post([{ productId: P, quantity: -5, unitCost: 10 }]);
  assert.equal(f.pos.get(P)!.qty, 5);
  assert.equal(f.sum("1313"), -50);
  assert.equal(f.sum("5911"), 50);
  assert.equal(f.sum("5112"), 0);
});

test("S2 FINDING: تكلفة العجز يرسلها العميل فتعيد توزيع الخسارة بين 5911 و5112 ويُسجَّل مستند بقيمة خاطئة", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await f.post([{ productId: P, quantity: -5, unitCost: 2 }]);
  console.log("S2", {
    inv: f.sum("1313"),
    x5911: f.sum("5911"),
    x5112: f.sum("5112"),
    docValue: f.docs[0].total_value,
  });
  assert.equal(f.sum("1313"), -50); // المخزون صُرف بالمتوسط الحقيقي
  assert.equal(f.sum("5911"), 10); // لكن فروق الجرد سُجلت 10 فقط
  assert.equal(f.sum("5112"), 40); // والباقي إلى فروق التقييم
  assert.equal(f.docs[0].total_value, 10); // قيمة المستند لا تطابق الأستاذ (50)
});

test("S3 FINDING: زيادة جرد بتكلفة مُدخلة من العميل تضخم المخزون والربح", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await f.post([{ productId: P, quantity: 1, unitCost: 1000 }], { reason: "surplus" });
  console.log("S3", { inv: f.sum("1313"), gain5911: f.sum("5911"), newAvg: f.cost.get(P) });
  assert.equal(f.sum("1313"), 1000);
  assert.equal(f.sum("5911"), -1000); // دائن 1000 = تخفيض مصروف/ربح وهمي
  assert.ok(f.cost.get(P)! > 99); // متوسط التكلفة قفز من 10 إلى ~100
});

test("S4 FINDING: فرق متقادم — العميل يرسل الفرق لا الكمية المعدودة", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  // المستخدم رأى 10 وعدّ 8 => يرسل -2. قبل الاعتماد بيعت 3 وحدات.
  f.pos.get(P)!.qty = 7;
  f.pos.get(P)!.layerQty = 7;
  f.pos.get(P)!.layerVal = 70;
  await f.post([{ productId: P, quantity: -2, unitCost: 10 }]);
  console.log("S4 final qty", f.pos.get(P)!.qty, "but counted 8");
  assert.equal(f.pos.get(P)!.qty, 5); // الرصيد النهائي 5 بينما الجرد الفعلي 8
});

test("S5 FINDING: تكرار نفس الصنف في سطرين يُقبل ويضاعف الفرق", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await f.post([
    { productId: P, quantity: -2, unitCost: 10 },
    { productId: P, quantity: -2, unitCost: 10 },
  ]);
  assert.equal(f.pos.get(P)!.qty, 6);
});

test("S6 FINDING: عجز لصنف قيمة طبقته صفر يولد قيداً بين حسابي مصروف دون أثر على المخزون", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 0, cost: 0 } });
  await f.post([{ productId: P, quantity: -5, unitCost: 10 }]);
  console.log("S6", f.journals[0]?.lines);
  assert.equal(f.sum("1313"), 0);
  assert.equal(f.sum("5911"), 50);
  assert.equal(f.sum("5112"), -50);
});

test("S7 زيادة على رصيد سالب: التقييم والقيد متوازنان", async () => {
  const f = fixture({ [P]: { qty: -5, layerQty: -5, layerVal: -50 } });
  await f.post([{ productId: P, quantity: 8, unitCost: 12 }], { reason: "surplus" });
  console.log(
    "S7",
    f.journals[0].lines.map((l: any) => [l.account_code, l.debit ?? 0, l.credit ?? 0]),
  );
  assert.equal(f.pos.get(P)!.qty, 3);
  assert.equal(f.pos.get(P)!.layerVal, 36);
});

test("S8 العجز أكبر من الرصيد يُرفض (سليم)", async () => {
  const f = fixture({ [P]: { qty: 3, layerVal: 30 } });
  await assert.rejects(() => f.post([{ productId: P, quantity: -5, unitCost: 10 }]));
});

test("S9 FINDING: كمية بأكثر من 3 منازل عشرية تفشل في المحرك وليس في التحقق", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await assert.rejects(
    () => f.post([{ productId: P, quantity: -0.0005, unitCost: 10 }]),
    /precision/,
  );
});

test("S10 FINDING: لا يوجد مفتاح منع التكرار — نفس الطلب مرتين يرحل تسويتين", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  const body = [{ productId: P, quantity: -2, unitCost: 10 }];
  await f.post(body);
  await f.post(body);
  assert.equal(f.docs.length, 2);
  assert.equal(f.pos.get(P)!.qty, 6);
});

test("S11 FINDING: تاريخ مستقبلي أو قديم يُقبل؛ الحركة المخزنية تبقى بتاريخ اليوم", async () => {
  const f = fixture({ [P]: { qty: 10, layerVal: 100 } });
  await f.post([{ productId: P, quantity: -1, unitCost: 10 }], { effectiveDate: "2030-01-01" });
  assert.equal(f.journals[0].entryDate, "2030-01-01");
  assert.equal("occurredAt" in f.movements[0], false);
});
