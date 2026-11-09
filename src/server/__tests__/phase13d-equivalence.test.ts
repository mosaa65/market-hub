/**
 * اختبار تكافؤ المرحلة 13د (ADR-006): استخدامات الباك اند المنقولة
 * (approve_item_policy_change و save_product_uom_settings) مقابل دوال القاعدة
 * القديمة. لكل جانب: إنشاء صنف اختبار منسوخ (تنفيذ فعلي)، تطبيق العملية،
 * التقاط الحالة (products السياسية + product_uoms + الأسعار + الباركودات)،
 * ثم تنظيف كامل — لا تسريب صفوف. جانب القاعدة القديمة يُتخطى بعد إزالة
 * التعريفات من المِجرى (fnExists يكشف).
 *
 * تشغيل (npm run test:server:phase13d) — يتطلب SERVER_DATABASE_URL لقاعدة البذور 5433.
 */
import assert from "node:assert/strict";
import net from "node:net";
process.env.SERVER_DATABASE_URL =
  process.env.SERVER_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:5433/postgres";
import { closePool, getPool } from "@/server/shared/db/pool";
import { withTransaction } from "@/server/shared/db/transaction";
import { approveItemPolicyChange as newApprove } from "@/server/domains/inventory/application/approve-policy-change.usecase";
import { saveProductUomSettings as newUom } from "@/server/domains/inventory/application/product-uom-settings.usecase";

let failures = 0;
async function run(name: string, fn: (() => Promise<void>) | null) {
  if (!fn) {
    console.log(`⏭ ${name} (دالة القاعدة مُزالة)`);
    return;
  }
  try {
    await fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    failures++;
    console.error(`✗ ${name}\n  ${(err as Error).stack ?? err}`);
  }
}

function tcpAlive(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 1500 });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function fnExists(name: string): Promise<boolean> {
  const pool = getPool();
  const { rows } = await pool.query<{ n: string }>(
    "SELECT count(*)::text AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=$1",
    [name],
  );
  return Number(rows[0].n) > 0;
}

/** لقطة الحالة ذات الصلة لصنف. */
async function snapshot(productId: string) {
  const pool = getPool();
  const { rows: product } = await pool.query(
    `SELECT item_nature::text, inventory_policy::text, costing_method::text, tracking::text,
            base_uom_id::text, unit_id::text, sales_uom_id::text, purchase_uom_id::text
       FROM public.products WHERE id = $1::uuid`,
    [productId],
  );
  const { rows: uoms } = await pool.query(
    `SELECT unit_id::text, factor_to_base::text, conversion_basis::text, conversion_note,
            quantity_increment::text, can_sell, can_purchase,
            is_default_sale, is_default_purchase, is_base, is_active
       FROM public.product_uoms WHERE product_id = $1::uuid ORDER BY unit_id`,
    [productId],
  );
  const { rows: prices } = await pool.query(
    `SELECT company_id::text, product_uom_id::text, sale_price::text, purchase_price::text
       FROM public.product_uom_prices WHERE product_id = $1::uuid ORDER BY product_uom_id`,
    [productId],
  );
  const { rows: barcodes } = await pool.query(
    `SELECT company_id::text, barcode, is_primary, is_active
       FROM public.product_uom_barcodes WHERE product_id = $1::uuid ORDER BY barcode`,
    [productId],
  );
  return { product, uoms, prices, barcodes };
}

/** نسخة اختبار منفصلة للصنف المرجعي (تنفيذ فعلي، تُنظَّف بعد كل سيناريو). */
async function createTestClone(sourceId: string): Promise<string> {
  const pool = getPool();
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO public.products
       (name, name_ar, sku, barcode, category_id, brand_id, unit_id, base_uom_id,
        sales_uom_id, purchase_uom_id, cost_price, sale_price, tax_rate, min_stock,
        item_nature, inventory_policy, costing_method, tracking,
        is_sellable, is_purchasable, is_active, track_expiry, created_at, updated_at)
     SELECT 'TEST-13d-' || $2, 'TEST-13d-' || $2, 'TST-' || $2, NULL, NULL, NULL,
            p.unit_id, p.base_uom_id, p.sales_uom_id, p.purchase_uom_id,
            p.cost_price, p.sale_price, p.tax_rate, p.min_stock,
            p.item_nature, p.inventory_policy, p.costing_method, p.tracking,
            p.is_sellable, p.is_purchasable, true, p.track_expiry, now(), now()
       FROM public.products p WHERE p.id = $1::uuid
     RETURNING id::text AS id`,
    [sourceId, suffix],
  );
  return rows[0].id;
}

/** تنظيف كامل لصنف اختبار (الترتيب: الأبناء أولًا). */
async function cleanupTestProduct(productId: string): Promise<void> {
  const pool = getPool();
  await pool.query("DELETE FROM public.product_uom_barcodes WHERE product_id = $1::uuid", [
    productId,
  ]);
  await pool.query("DELETE FROM public.product_uom_prices WHERE product_id = $1::uuid", [
    productId,
  ]);
  await pool.query("DELETE FROM public.product_uoms WHERE product_id = $1::uuid", [productId]);
  await pool.query("DELETE FROM public.audit_logs WHERE entity_id = $1::uuid", [productId]);
  await pool.query("DELETE FROM public.products WHERE id = $1::uuid", [productId]);
}

interface UomPayloadUnit {
  unitId: string;
  factorToBase: number;
  canSell: boolean;
  canPurchase: boolean;
  defaultSale: boolean;
  defaultPurchase: boolean;
  isBase: boolean;
}

async function main() {
  if (!(await tcpAlive("127.0.0.1", 5433))) {
    console.log("⏭ قاعدة خط الأساس غير عاملة (5433) — تُتخطى اختبارات التكافؤ.");
    return;
  }
  const pool = getPool();

  const oldApproveExists = await fnExists("approve_item_policy_change");
  const oldUomExists = await fnExists("save_product_uom_settings");

  const { rows: ownerRows } = await pool.query<{ id: string }>(
    "SELECT user_id::text AS id FROM public.user_roles WHERE role='owner'::public.app_role LIMIT 1",
  );
  assert.ok(ownerRows[0]?.id, "يوجد مالك");
  const OWNER = ownerRows[0].id;
  const session = { userId: OWNER, claims: { sub: OWNER, role: "authenticated" } };

  // صنف مرجعي: سلعة متتبعة بلا حركات مخزنية، بوحدة أساس معروفة.
  const { rows: prodRows } = await pool.query<{ id: string; unit: string | null }>(
    `SELECT p.id::text AS id, p.unit_id::text AS unit
       FROM public.products p
      WHERE p.item_nature = 'GOOD'
        AND p.inventory_policy = 'TRACKED'
        AND p.unit_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.stock_movements sm WHERE sm.product_id = p.id)
      ORDER BY p.created_at DESC
      LIMIT 1`,
  );
  assert.ok(prodRows[0]?.id, "يوجد صنف متتبع بلا حركات");
  const SOURCE = prodRows[0].id;
  const BASE_UNIT = prodRows[0].unit!;

  const unitsPayload: UomPayloadUnit[] = [
    {
      unitId: BASE_UNIT,
      factorToBase: 1,
      canSell: true,
      canPurchase: true,
      defaultSale: true,
      defaultPurchase: true,
      isBase: true,
    },
  ];

  // ── 1) اعتماد تغيير سياسة: مقارنة الحالة النهائية للصنف
  await run(
    "[تكافؤ] اعتماد تغيير سياسة إلى UNTRACKED: حالة الصنف متطابقة",
    oldApproveExists
      ? async () => {
          // الجانب القديم (RPC داخل معاملة معطارة — دلالات الـ RPC القديمة)
          let oldSnap: Awaited<ReturnType<typeof snapshot>> | null = null;
          const oldId = await createTestClone(SOURCE);
          try {
            await withTransaction({ rollback: true }, async (tx) => {
              await tx.query(
                "SELECT public.approve_item_policy_change($1::uuid, 'GOOD', 'UNTRACKED', 'NONE', 'NONE', 'سبب اختبار تكافؤ')",
                [oldId],
              );
            });
            oldSnap = await snapshot(oldId);
          } finally {
            await cleanupTestProduct(oldId);
          }

          // الجانب الجديد (usecase بمعاملته الخاصة)
          const newId = await createTestClone(SOURCE);
          try {
            await newApprove(session, {
              itemId: newId,
              itemNature: "GOOD",
              inventoryPolicy: "UNTRACKED",
              costingMethod: "NONE",
              tracking: "NONE",
              reason: "سبب اختبار تكافؤ",
            });
            const newSnap = await snapshot(newId);
            assert.deepEqual(newSnap.product, oldSnap!.product);
          } finally {
            await cleanupTestProduct(newId);
          }
        }
      : null,
  );

  // ── 2) رفض القواعد: رسائل القاعدة المعتمدة
  await run("[رفض] اعتماد تغيير سياسة: SERVICE مع غير UNTRACKED", async () => {
    const newId = await createTestClone(SOURCE);
    try {
      await assert.rejects(
        () =>
          newApprove(session, {
            itemId: newId,
            itemNature: "SERVICE",
            inventoryPolicy: "TRACKED",
            costingMethod: "NONE",
            tracking: "NONE",
            reason: "سبب",
          }),
        /A SERVICE can only be UNTRACKED/,
      );
    } finally {
      await cleanupTestProduct(newId);
    }
  });

  await run("[رفض] اعتماد تغيير سياسة: سبب فارغ", async () => {
    const newId = await createTestClone(SOURCE);
    try {
      await assert.rejects(
        () =>
          newApprove(session, {
            itemId: newId,
            itemNature: "GOOD",
            inventoryPolicy: "UNTRACKED",
            costingMethod: "NONE",
            tracking: "NONE",
            reason: "   ",
          }),
        /A written reason is required for every policy change/,
      );
    } finally {
      await cleanupTestProduct(newId);
    }
  });

  // ── 3) حفظ وحدات الصنف (الأساس فقط): مقارنة كاملة للحالة
  await run(
    "[تكافؤ] حفظ وحدات الصنف (الأساس فقط): الحالة متطابقة",
    oldUomExists
      ? async () => {
          let oldSnap: Awaited<ReturnType<typeof snapshot>> | null = null;
          const oldId = await createTestClone(SOURCE);
          try {
            await withTransaction({ rollback: true }, async (tx) => {
              await tx.query(
                "SELECT public.save_product_uom_settings($1::uuid, $2::jsonb, '[]'::jsonb, 1)",
                [oldId, JSON.stringify(unitsPayload)],
              );
            });
            oldSnap = await snapshot(oldId);
          } finally {
            await cleanupTestProduct(oldId);
          }

          const newId = await createTestClone(SOURCE);
          try {
            await newUom(session, {
              productId: newId,
              units: unitsPayload,
              barcodes: [],
              companyId: 1,
            });
            const newSnap = await snapshot(newId);
            assert.deepEqual(newSnap.uoms, oldSnap!.uoms);
            assert.deepEqual(newSnap.prices, oldSnap!.prices);
            assert.deepEqual(newSnap.product, oldSnap!.product);
          } finally {
            await cleanupTestProduct(newId);
          }
        }
      : null,
  );

  // ── 4) رفض تركيبة: تكرار الوحدة وأساس مزدوج
  await run("[رفض] حفظ وحدات الصنف: تكرار الوحدة/أساس مزدوج", async () => {
    const newId = await createTestClone(SOURCE);
    try {
      await assert.rejects(
        () =>
          newUom(session, {
            productId: newId,
            units: [...unitsPayload, ...unitsPayload],
            barcodes: [],
            companyId: 1,
          }),
        /Configure one base unit and at most one default per transaction direction/,
      );
    } finally {
      await cleanupTestProduct(newId);
    }
  });

  // ── 5) رفض سياق منشأة مختلف
  await run("[رفض] حفظ وحدات الصنف: سياق منشأة غير مدعوم", async () => {
    const newId = await createTestClone(SOURCE);
    try {
      await assert.rejects(
        () =>
          newUom(session, {
            productId: newId,
            units: unitsPayload,
            barcodes: [],
            companyId: 2,
          }),
        /This database currently has one active company context/,
      );
    } finally {
      await cleanupTestProduct(newId);
    }
  });

  await closePool();
  if (failures > 0) {
    console.error(`\n${failures} سيناريو فاشل في تكافؤ 13د.`);
    process.exit(1);
  }
  console.log("\nتكافؤ 13د: كل السيناريوهات ناجحة (أو مُتخطاة غياب القديمة).");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
