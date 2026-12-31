/**
 * اختبارات شاملة لمحرك كشف حركة صنف مخزني (Inventory Item Ledger).
 * تشغيل: tsx --tsconfig tsconfig.json src/lib/reports/__tests__/inventory-ledger.test.ts
 *
 * تغطي: الكميات، الاتجاه الفعلي الموقّع، التحويلات، وحدات القياس التاريخية،
 * الرصيد التراكمي عبر المستودعات والصفحات، التكلفة التاريخية وإخفاءها حسب الصلاحية،
 * ربط المستندات والقيود، تنسيق التاريخ بتوقيت المنشأة، الفلاتر المركبة، والأداء (12,000 حركة).
 */
import assert from "node:assert/strict";
import {
  buildInventoryLedger,
  computeOpeningBalanceFromMovements,
  type InventoryLedgerRawMovement,
} from "../inventory-ledger-engine";
import {
  describeMovementDocument,
  documentStatusLabelAr,
  documentTypeLabelAr,
  isCancelledDocumentStatus,
  parseTechnicalReference,
} from "../inventory-ledger-documents";
import { formatBusinessDateTime } from "../../time/business-date";
import { applyCostVisibility } from "../cost-visibility";
import { mapDbMovementTypeToKind, resolveMovementDirection } from "../rules";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const PROD = "11111111-1111-4111-8111-111111111111";
const WH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_1 = "22222222-2222-4222-8222-222222222222";
const USER_2 = "33333333-3333-4333-8333-333333333333";

function mv(
  overrides: Partial<InventoryLedgerRawMovement> & {
    id: string;
    created_at: string;
    movement_type: string;
    quantity: number;
  },
): InventoryLedgerRawMovement {
  return {
    product_id: PROD,
    warehouse_id: WH_A,
    warehouse_name: "المستودع الرئيسي",
    warehouse_name_ar: "المستودع الرئيسي",
    base_uom_name: "Piece",
    base_uom_name_ar: "حبة",
    ...overrides,
  };
}

console.log("════════════════════════════════════════════════════════");
console.log("  اختبارات كشف حركة صنف مخزني (Inventory Item Ledger)");
console.log("════════════════════════════════════════════════════════");

console.log("▶ 1) اختبارات الكميات والاتجاه الفعلي والرصيد الافتتاحي:");

check("شراء ثم بيع ثم مرتجع شراء ثم مرتجع بيع", () => {
  const res = buildInventoryLedger({
    openingBalance: 100,
    rawMovements: [
      mv({
        id: "m1",
        created_at: "2026-12-01T09:00:00Z",
        movement_type: "purchase",
        source_type: "purchase_invoice",
        quantity: 50,
        unit_cost: 10,
        total_cost: 500,
      }),
      mv({
        id: "m2",
        created_at: "2026-12-02T09:00:00Z",
        movement_type: "sale",
        source_type: "sales_invoice",
        quantity: -20,
        unit_cost: 10,
        total_cost: 200,
      }),
      mv({
        id: "m3",
        created_at: "2026-12-03T09:00:00Z",
        movement_type: "purchase_return",
        source_type: "purchase_return",
        quantity: -5,
        unit_cost: 10,
        total_cost: 50,
      }),
      mv({
        id: "m4",
        created_at: "2026-12-04T09:00:00Z",
        movement_type: "sale_return",
        source_type: "sales_return",
        quantity: 3,
        unit_cost: 10,
        total_cost: 30,
      }),
    ],
  });
  assert.deepEqual(
    res.filteredRows.map((r) => r.running_balance),
    [150, 130, 125, 128],
  );
  assert.equal(res.metrics.totalInbound, 53);
  assert.equal(res.metrics.totalOutbound, 25);
  assert.equal(res.metrics.netMovement, 28);
  assert.equal(res.metrics.closingBalance, 128);
});

check("التسوية بالزيادة والعجز والإنتاج الوارد واستهلاك المواد", () => {
  const res = buildInventoryLedger({
    openingBalance: 100,
    rawMovements: [
      mv({
        id: "a1",
        created_at: "2026-12-01T08:00:00Z",
        movement_type: "adjustment",
        source_type: "stock_adjustment",
        quantity: 10,
      }),
      mv({
        id: "a2",
        created_at: "2026-12-01T09:00:00Z",
        movement_type: "adjustment",
        source_type: "stock_adjustment",
        quantity: -5,
      }),
      mv({
        id: "p1",
        created_at: "2026-12-01T10:00:00Z",
        movement_type: "production_in",
        source_type: "production_output",
        quantity: 30,
      }),
      mv({
        id: "p2",
        created_at: "2026-12-01T11:00:00Z",
        movement_type: "production_out",
        source_type: "production_material",
        quantity: -12,
      }),
    ],
  });
  assert.deepEqual(
    res.filteredRows.map((r) => r.direction),
    ["IN", "OUT", "IN", "OUT"],
  );
  assert.deepEqual(
    res.filteredRows.map((r) => r.running_balance),
    [110, 105, 135, 123],
  );
  assert.equal(res.metrics.closingBalance, 123);
});

check("رصيد أول المدة يحترم الإشارة الفعلية (تسوية عجز + صرف إنتاج + عكس رصيد افتتاحي)", () => {
  const opening = computeOpeningBalanceFromMovements([
    { movement_type: "opening", source_type: "opening_balance", quantity: 100 },
    { movement_type: "opening", source_type: "opening_balance_reversal", quantity: -20 },
    { movement_type: "adjustment", source_type: "stock_adjustment", quantity: -15 },
    { movement_type: "production_out", source_type: "production_material", quantity: -10 },
    { movement_type: "production_in", source_type: "production_output", quantity: 25 },
    {
      movement_type: "purchase",
      source_type: "purchase_invoice",
      quantity: 50,
      document_status: "cancelled",
    },
  ]);
  assert.equal(opening, 80); // 100 - 20 - 15 - 10 + 25 = 80 (cancelled +50 excluded!)
  assert.equal(
    mapDbMovementTypeToKind("opening", -20, "opening_balance_reversal"),
    "opening_reversal",
  );
  assert.equal(resolveMovementDirection("sale", 5, "sales_invoice_edit_reversal").direction, "IN");
});

check("تحويل بين مستودعين لا يغيّر إجمالي مخزون المؤسسة ويوحّد الرصيد التراكمي", () => {
  const res = buildInventoryLedger({
    openingBalance: 100,
    rawMovements: [
      mv({
        id: "t1",
        created_at: "2026-12-05T10:00:00Z",
        warehouse_id: WH_A,
        movement_type: "transfer_out",
        source_type: "stock_transfer",
        quantity: -40,
      }),
      mv({
        id: "t2",
        created_at: "2026-12-05T10:00:01Z",
        warehouse_id: WH_B,
        warehouse_name_ar: "مستودع الفرع",
        movement_type: "transfer_in",
        source_type: "stock_transfer",
        quantity: 40,
      }),
      mv({
        id: "t3",
        created_at: "2026-12-06T10:00:00Z",
        warehouse_id: WH_A,
        movement_type: "transfer_out",
        source_type: "stock_transfer",
        quantity: -15,
      }), // تحويل جزئي
      mv({
        id: "t4",
        created_at: "2026-12-06T10:00:01Z",
        warehouse_id: WH_B,
        movement_type: "transfer_in",
        source_type: "stock_transfer",
        quantity: 15,
      }),
    ],
  });
  assert.deepEqual(
    res.filteredRows.map((r) => r.running_balance),
    [60, 100, 85, 100],
  );
  assert.equal(res.metrics.netMovement, 0);
  assert.equal(res.metrics.closingBalance, 100);
});

check("الرصيد التراكمي الموحّد عبر مستودعين (إصلاح الخطأ القديم)", () => {
  const res = buildInventoryLedger({
    openingBalance: 0,
    rawMovements: [
      mv({
        id: "w1",
        created_at: "2026-12-01T08:00:00Z",
        warehouse_id: WH_A,
        movement_type: "purchase",
        quantity: 100,
      }),
      mv({
        id: "w2",
        created_at: "2026-12-01T09:00:00Z",
        warehouse_id: WH_B,
        movement_type: "purchase",
        quantity: 50,
      }),
    ],
  });
  // سابقًا كان الصف الثاني يعرض 50 بدل 150!
  assert.equal(res.filteredRows[0].running_balance, 100);
  assert.equal(res.filteredRows[1].running_balance, 150);
  assert.equal(res.metrics.closingBalance, 150);
});

check("حركات متعددة بنفس التوقيت + حركة بتاريخ سابق + أرصدة سالبة وشراء لاحق", () => {
  const res = buildInventoryLedger({
    openingBalance: 10,
    rawMovements: [
      mv({
        id: "z-same",
        created_at: "2026-12-02T12:00:00Z",
        movement_type: "purchase",
        quantity: 30,
      }),
      mv({
        id: "a-same",
        created_at: "2026-12-02T12:00:00Z",
        movement_type: "sale",
        quantity: -25,
      }),
      mv({
        id: "backdated",
        created_at: "2026-12-01T08:00:00+03:00",
        movement_type: "sale",
        quantity: -15,
      }), // يصبح 2026-12-01T05:00:00Z أولاً!
    ],
  });
  // backdated (10 - 15 = -5), then a-same (-5 - 25 = -30), then z-same (-30 + 30 = 0)
  assert.deepEqual(
    res.filteredRows.map((r) => r.id),
    ["backdated", "a-same", "z-same"],
  );
  assert.deepEqual(
    res.filteredRows.map((r) => r.running_balance),
    [-5, -30, 0],
  );
});

check("استبعاد المستندات الملغاة والمعكوسة من الرصيد النهائي", () => {
  assert.equal(isCancelledDocumentStatus("cancelled"), true);
  assert.equal(isCancelledDocumentStatus("superseded"), true);
  assert.equal(isCancelledDocumentStatus("posted"), false);
  const res = buildInventoryLedger({
    openingBalance: 50,
    rawMovements: [
      mv({
        id: "c1",
        created_at: "2026-12-01T09:00:00Z",
        movement_type: "purchase",
        quantity: 20,
        document_status: "cancelled",
      }),
      mv({
        id: "c2",
        created_at: "2026-12-02T09:00:00Z",
        movement_type: "sale",
        quantity: -10,
        document_status: "completed",
      }),
    ],
  });
  assert.equal(res.filteredRows.length, 1);
  assert.equal(res.metrics.excludedCancelledCount, 1);
  assert.equal(res.metrics.closingBalance, 40);
});

console.log("▶ 2) اختبارات وحدات القياس ومعاملات التحويل التاريخية والكسور:");

check("حفظ معامل التحويل التاريخي ودقة الكسور العشرية دون إعادة حساب بمعامل حالي", () => {
  const res = buildInventoryLedger({
    openingBalance: 0,
    rawMovements: [
      mv({
        id: "u1",
        created_at: "2026-12-01T10:00:00Z",
        movement_type: "purchase",
        quantity: 60, // 5 كراتين × 12
        entered_quantity: 5,
        uom_conversion_factor: 12,
        uom: { name: "Carton", name_ar: "كرتون", short_name: "CTN" },
      }),
      mv({
        id: "u2",
        created_at: "2026-12-02T10:00:00Z",
        movement_type: "purchase",
        quantity: 12.345678,
        entered_quantity: 1.028806,
        uom_conversion_factor: 12.0000005, // معامل بدقة > 6 منازل محفوظ بالكامل
        uom: { name: "Carton", name_ar: "كرتون", short_name: "CTN" },
      }),
    ],
  });
  assert.equal(res.filteredRows[0].movement_unit_name_ar, "كرتون");
  assert.equal(res.filteredRows[0].movement_unit_factor, 12);
  assert.equal(res.filteredRows[0].movement_unit_quantity, 5);
  assert.equal(res.filteredRows[0].inbound_quantity, 60);
  assert.equal(res.filteredRows[1].movement_unit_factor, 12.0000005);
  assert.equal(res.metrics.closingBalance, 72.345678);
});

console.log("▶ 3) اختبارات التكلفة التاريخية وإخفاء التكلفة حسب الصلاحية:");

check(
  "الحفاظ على التكلفة التاريخية وعدم استخدام تكلفة المنتج الحالية + إرجاع null عند غياب التكلفة",
  () => {
    const res = buildInventoryLedger({
      openingBalance: 0,
      openingInventoryValue: 0,
      rawMovements: [
        mv({
          id: "k1",
          created_at: "2026-12-01T10:00:00Z",
          movement_type: "purchase",
          quantity: 10,
          unit_cost: 100,
          total_cost: 1000,
          valuation_method: "MOVING_AVERAGE",
          cost_tx_id: "tx-11111111-1111-4111-8111-111111111111",
        }),
        mv({
          id: "k2",
          created_at: "2026-12-02T10:00:00Z",
          movement_type: "purchase",
          quantity: 10,
          unit_cost: 200,
          total_cost: 2000,
          valuation_method: "MOVING_AVERAGE",
          cost_tx_id: "tx-22222222-2222-4222-8222-222222222222",
        }),
        mv({
          id: "k3",
          created_at: "2026-12-03T10:00:00Z",
          movement_type: "sale",
          quantity: -5,
          unit_cost: 150, // المتوسط المرجح الفعلي وقت الحركة (3000 / 20)
          total_cost: 750,
          valuation_method: "MOVING_AVERAGE",
        }),
        mv({
          id: "k4",
          created_at: "2026-12-04T10:00:00Z",
          movement_type: "adjustment",
          quantity: 2,
          unit_cost: null,
          total_cost: null, // حركة بلا تكلفة: تبقى null ولا تتحول لصفر!
        }),
      ],
    });
    assert.equal(res.filteredRows[0].unit_cost, 100);
    assert.equal(res.filteredRows[1].unit_cost, 200);
    assert.equal(res.filteredRows[2].total_cost, 750);
    assert.equal(res.filteredRows[3].unit_cost, null);
    assert.equal(res.filteredRows[3].total_cost, null);
    assert.equal(res.metrics.totalInboundValue, 3000);
    assert.equal(res.metrics.totalOutboundValue, 750);
    assert.equal(res.metrics.uncostedMovementsCount, 1);
    // عند وجود حركة غير مسعرة لا نخترع قيمة ختامية للمخزون
    assert.equal(res.metrics.closingInventoryValue, null);
  },
);

check("حجب جميع الحقول المالية عن المستخدم غير المصرح برؤية التكلفة", () => {
  const hidden = applyCostVisibility(false, {
    rows: [
      {
        id: "1",
        unit_cost: 100,
        total_cost: 500,
        inbound_value: 500,
        outbound_value: null,
        cost_layer_ref: "abc",
        running_balance: 5,
      },
    ],
    metrics: {
      openingBalance: 0,
      closingBalance: 5,
      totalInboundValue: 500,
      totalOutboundValue: 0,
      closingInventoryValue: 500,
    },
    meta: {},
  });
  assert.equal("unit_cost" in hidden.rows[0], false);
  assert.equal("total_cost" in hidden.rows[0], false);
  assert.equal("inbound_value" in hidden.rows[0], false);
  assert.equal("cost_layer_ref" in hidden.rows[0], false);
  assert.equal("totalInboundValue" in hidden.metrics, false);
  assert.equal("closingInventoryValue" in hidden.metrics, false);
  assert.equal(hidden.meta.costHidden, true);
});

console.log("▶ 4) اختبارات المستندات والتاريخ والفلاتر المركبة والترقيم:");

check("تحويل المرجع التقني production_output:UUID إلى وصف عربي ورابط فعلي", () => {
  const ref = "production_output:550e8400-e29b-41d4-a716-446655440000";
  assert.deepEqual(parseTechnicalReference(ref), {
    type: "production_output",
    id: "550e8400-e29b-41d4-a716-446655440000",
  });
  const desc = describeMovementDocument({
    source_type: null,
    source_id: null,
    production_order_id: "550e8400-e29b-41d4-a716-446655440000",
    reference: ref,
    movement_type: "production_in",
  });
  assert.equal(desc.typeLabelAr, "إنتاج وارد");
  assert.equal(desc.table, "production_orders");
  assert.equal(desc.link?.to, "/production/orders");
  assert.equal(documentTypeLabelAr("sales_invoice"), "فاتورة بيع");
  assert.equal(documentStatusLabelAr("completed"), "مكتملة");
});

check("تنسيق التاريخ والوقت بتوقيت المنشأة (Asia/Aden = UTC+3) بدون تحويل مزدوج", () => {
  // 2026-12-22T13:58:59Z === 2026-12-22 16:58:59 Asia/Aden (04:58:59 م)
  const formatted = formatBusinessDateTime("2026-12-22T13:58:59Z");
  assert.equal(formatted.full, "22/12/2026 - 04:58:59 م");
  // صباحًا: 2026-12-22T06:05:07Z === 09:05:07 ص
  const morning = formatBusinessDateTime("2026-12-22T06:05:07Z");
  assert.equal(morning.full, "22/12/2026 - 09:05:07 ص");
});

check("الترقيم المستمر لا يعيد ضبط الرصيد التراكمي عند الانتقال للصفحة الثانية", () => {
  const rows = Array.from({ length: 12 }, (_, i) =>
    mv({
      id: `pg-${String(i + 1).padStart(3, "0")}`,
      created_at: new Date(Date.UTC(2026, 11, 1, i)).toISOString(),
      movement_type: "purchase",
      quantity: 10,
    }),
  );
  const page1 = buildInventoryLedger({
    openingBalance: 100,
    rawMovements: rows,
    page: 1,
    pageSize: 5,
  });
  const page2 = buildInventoryLedger({
    openingBalance: 100,
    rawMovements: rows,
    page: 2,
    pageSize: 5,
  });
  assert.equal(page1.pageRows.at(-1)!.running_balance, 150);
  assert.equal(page2.pageRows[0].running_balance, 160);
  assert.equal(page2.pageRows.at(-1)!.running_balance, 200);
});

check("الفلاتر المركبة (المستخدم + نوع المستند + نطاق البحث برقم المستند)", () => {
  const raw = [
    mv({
      id: "f1",
      created_at: "2026-12-01T08:00:00Z",
      movement_type: "purchase",
      source_type: "purchase_invoice",
      document_number: "PI-2026-001",
      created_by: USER_1,
      quantity: 50,
      note: "دفعة أولى",
    }),
    mv({
      id: "f2",
      created_at: "2026-12-02T08:00:00Z",
      movement_type: "sale",
      source_type: "sales_invoice",
      document_number: "SI-2026-002",
      created_by: USER_2,
      quantity: -10,
      note: "فاتورة عميل",
    }),
    mv({
      id: "f3",
      created_at: "2026-12-03T08:00:00Z",
      movement_type: "purchase",
      source_type: "purchase_invoice",
      document_number: "PI-2026-003",
      created_by: USER_1,
      quantity: 20,
      note: "توريد مستودع",
    }),
  ];
  const filtered = buildInventoryLedger({
    openingBalance: 10,
    rawMovements: raw,
    filters: {
      documentType: "purchase_invoice",
      createdBy: USER_1,
      search: "003",
      searchScope: "document_number",
    },
  });
  assert.equal(filtered.filteredRows.length, 1);
  assert.equal(filtered.filteredRows[0].document_number, "PI-2026-003");
  assert.equal(filtered.metrics.totalInbound, 20);
  assert.equal(filtered.metrics.closingBalance, 30);
});

check("المطابقة التلقائية مع رصيد جدول المخزون الحالي واكتشاف الفروقات", () => {
  const matched = buildInventoryLedger({
    openingBalance: 100,
    rawMovements: [
      mv({ id: "r1", created_at: "2026-12-01T10:00:00Z", movement_type: "purchase", quantity: 25 }),
    ],
    isOpenEnd: true,
    reconciledInventoryQty: 125,
  });
  assert.equal(matched.metrics.isReconciled, true);
  assert.equal(matched.metrics.reconciliationDiff, 0);

  const mismatch = buildInventoryLedger({
    openingBalance: 100,
    rawMovements: [
      mv({ id: "r2", created_at: "2026-12-01T10:00:00Z", movement_type: "purchase", quantity: 25 }),
    ],
    isOpenEnd: true,
    reconciledInventoryQty: 120,
  });
  assert.equal(mismatch.metrics.isReconciled, false);
  assert.equal(mismatch.metrics.reconciliationDiff, 5);
});

console.log("▶ 5) اختبارات الأداء والتصدير الكامل (1,500 و12,000 حركة):");

check("معالجة 1,500 حركة مخزنية (تجاوز حد PostgREST 1,000) وتصدير كامل متطابق", () => {
  const rows = Array.from({ length: 1500 }, (_, i) =>
    mv({
      id: `b-${String(i).padStart(5, "0")}`,
      created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
      movement_type: i % 2 === 0 ? "purchase" : "sale",
      quantity: i % 2 === 0 ? 10 : -4,
      unit_cost: 5,
      total_cost: i % 2 === 0 ? 50 : 20,
    }),
  );
  const res = buildInventoryLedger({
    openingBalance: 100,
    openingInventoryValue: 500,
    rawMovements: rows,
    forExport: true,
  });
  assert.equal(res.pageRows.length, 1500);
  assert.equal(res.metrics.totalInbound, 7500);
  assert.equal(res.metrics.totalOutbound, 3000);
  assert.equal(res.metrics.closingBalance, 4600);
  assert.equal(res.metrics.closingInventoryValue, 23000);
});

check("أداء 12,000 حركة مع ترقيم الصفحات ومعادلة المطابقة", () => {
  const rows = Array.from({ length: 12000 }, (_, i) =>
    mv({
      id: `perf-${String(i).padStart(6, "0")}`,
      created_at: new Date(Date.UTC(2025, 0, 1, 0, 0, i * 60)).toISOString(),
      movement_type: i % 3 === 0 ? "purchase" : "sale",
      quantity: i % 3 === 0 ? 9 : -3,
      unit_cost: 2,
      total_cost: i % 3 === 0 ? 18 : 6,
    }),
  );
  const t0 = performance.now();
  const res = buildInventoryLedger({
    openingBalance: 50,
    rawMovements: rows,
    page: 120,
    pageSize: 50,
  });
  const elapsed = performance.now() - t0;
  assert.equal(res.pageRows.length, 50);
  assert.equal(
    res.metrics.closingBalance,
    res.metrics.openingBalance + res.metrics.totalInbound - res.metrics.totalOutbound,
  );
  assert.equal(res.metrics.closingBalance, 50 + 4000 * 9 - 8000 * 3);
  console.log(`    ⚡ تمت معالجة 12,000 حركة في ${elapsed.toFixed(1)} مللي ثانية`);
});

console.log("════════════════════════════════════════════════════════");
console.log(`  🎉 نجاح جميع اختبارات كشف حركة الصنف (${passed}/${passed})!`);
console.log("════════════════════════════════════════════════════════");
