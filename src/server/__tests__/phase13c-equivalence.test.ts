/**
 * اختبار تكافؤ المرحلة 13.2 (جزء 2-ج) — الطحن والعهدة (نطاق 012).
 *
 * يغطي ما نُقل حرفيًا:
 *  • استلام أمانة مفرد + متعدد الأصناف (أرقام CI، سطور ledger، رصيد مشتق).
 *  • طحن أمانة (صادر حبوب + وارد نواتج) ورفض تجاوز الرصيد بنفس الرسالة.
 *  • تسليم أمانة ورفض تجاوز الرصيد (check_violation).
 *  • تعديل جردي (سبب إلزامي + منع السالب).
 *  • مستند خدمة الطحن: فاتورة أجور واحدة + أسطر أمانة مربوطة بالمستند.
 *  • نقطة الإقفال: صفر سطح RPC عام (rpc_allowlist فارغة وanon بلا تنفيذ).
 *
 * كل شيء داخل معاملة مُرجَعة — لا أثر على قاعدة البذور.
 * تشغيل: npm run test:server:phase13c
 */
import assert from "node:assert/strict";
import net from "node:net";
process.env.SERVER_DATABASE_URL =
  process.env.SERVER_DATABASE_URL ??
  "postgresql://postgres:bbb1750d085fc3323699002b7a61d4a3@127.0.0.1:5433/postgres";
import { closePool, getPool } from "@/server/shared/db/pool";
import { withTransaction } from "@/server/shared/db/transaction";
import {
  custodyAdjustmentInner,
  custodyDeliveryInner,
  custodyIntakeInner,
  custodyIntakeMultiInner,
  custodyMillingInner,
  createMillingServiceDocumentInner,
} from "@/server/domains/milling/application/custody.usecases";

let failures = 0;
async function run(name: string, fn: () => Promise<void>) {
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

async function main() {
  if (!(await tcpAlive("127.0.0.1", 5433))) {
    console.log("⏭ قاعدة خط الأساس غير عاملة (5433) — تُتخطى اختبارات التكافؤ.");
    return;
  }
  const pool = getPool();
  const { rows: ownerRows } = await pool.query<{ id: string }>(
    "SELECT user_id::text AS id FROM public.user_roles WHERE role='owner'::public.app_role LIMIT 1",
  );
  const OWNER = ownerRows[0].id;
  const session = { userId: OWNER, claims: { sub: OWNER, role: "authenticated" } };

  // الاستلام المتعدد يتطلب is_custody_item (قاعدة الأصل نفسها) — نفضّل نوعاً
  // مُعلماً كأمانة، ونرجع لأي حبوب خام إن لم يوجد.
  const { rows: custodyGrain } = await pool.query<{ id: string }>(
    `SELECT id::text FROM public.products
      WHERE item_class='RAW_MATERIAL' AND is_active AND is_custody_item
      ORDER BY created_at LIMIT 1`,
  );
  let grainRows = custodyGrain;
  if (!grainRows[0]) {
    const fallback = await pool.query<{ id: string }>(
      `SELECT id::text FROM public.products
        WHERE item_class='RAW_MATERIAL' AND is_active ORDER BY created_at LIMIT 1`,
    );
    grainRows = fallback.rows;
  }
  const { rows: outRows } = await pool.query<{ id: string }>(
    `SELECT id::text FROM public.products
      WHERE item_class IN ('FINISHED_GOOD','BY_PRODUCT') AND is_active ORDER BY created_at LIMIT 1`,
  );
  const { rows: custRows } = await pool.query<{ id: string }>(
    "SELECT id::text FROM public.customers WHERE is_active AND is_system IS NOT TRUE ORDER BY created_at LIMIT 1",
  );
  const { rows: whRows } = await pool.query<{ id: string }>(
    "SELECT id::text FROM public.warehouses WHERE is_active ORDER BY created_at LIMIT 1",
  );

  await run("[13c] استلام أمانة: سطر INTAKE برقم CI + رصيد مشتق", async () => {
    assert.ok(grainRows[0] && custRows[0] && whRows[0], "بذور الطحن متاحة");
    await withTransaction({ rollback: true }, async (tx) => {
      const entryId = await custodyIntakeInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        itemId: grainRows[0].id,
        bags: 10,
        kg: 500,
      });
      const { rows } = await tx.query<{ doc_number: string; bags_in: string; kg_in: string }>(
        "SELECT doc_number, bags_in::text, kg_in::text FROM public.custody_ledger WHERE id=$1::uuid",
        [entryId],
      );
      assert.match(rows[0].doc_number, /^CI-\d{6}-\d{4}$/);
      assert.equal(Number(rows[0].bags_in), 10);
      assert.equal(Number(rows[0].kg_in), 500);

      const { rows: bal } = await tx.query<{ bags: string; kg: string }>(
        `SELECT coalesce(sum(bags_in-bags_out),0)::text AS bags,
                coalesce(sum(kg_in-kg_out),0)::text AS kg
           FROM public.custody_ledger
          WHERE customer_id=$1::uuid AND warehouse_id=$2::uuid AND item_id=$3::uuid`,
        [custRows[0].id, whRows[0].id, grainRows[0].id],
      );
      assert.equal(Number(bal[0].bags), 10);
      assert.equal(Number(bal[0].kg), 500);
    });
  });

  await run("[13c] استلام متعدد الأصناف: سند واحد ورقم واحد", async () => {
    const { rows: isCustody } = await pool.query<{ ok: boolean }>(
      "SELECT coalesce(is_custody_item,false) AS ok FROM public.products WHERE id=$1::uuid",
      [grainRows[0].id],
    );
    if (!isCustody[0]?.ok) {
      console.log("   (لا يوجد صنف حبوب مُعلَّم كأمانة في البذور — تُتخطى)");
      return;
    }
    await withTransaction({ rollback: true }, async (tx) => {
      const docNumber = await custodyIntakeMultiInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        lines: [
          { item_id: grainRows[0].id, bags: 2, kg: 100 },
          { item_id: grainRows[0].id, bags: 3, kg: 150 },
        ],
      });
      const { rows } = await tx.query<{ n: string; total: string }>(
        `SELECT count(*)::text AS n, sum(bags_in)::text AS total
           FROM public.custody_ledger WHERE doc_number=$1`,
        [docNumber],
      );
      assert.equal(Number(rows[0].n), 2);
      assert.equal(Number(rows[0].total), 5);
    });
  });

  await run("[13c] طحن: صادر حبوب + وارد نواتج + رفض تجاوز الرصيد", async () => {
    assert.ok(outRows[0], "يوجد ناتج");
    await withTransaction({ rollback: true }, async (tx) => {
      await custodyIntakeInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        itemId: grainRows[0].id,
        bags: 5,
        kg: 250,
      });
      const docNumber = await custodyMillingInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        grainItemId: grainRows[0].id,
        bagsOut: 5,
        kgOut: 250,
        outputs: [{ item_id: outRows[0].id, bags: 4, kg: 200 }],
      });
      assert.match(docNumber, /^CM-/);

      const { rows } = await tx.query<{ out_bags: string; in_bags: string }>(
        `SELECT coalesce(sum(bags_out),0)::text AS out_bags,
                coalesce(sum(bags_in),0)::text  AS in_bags
           FROM public.custody_ledger WHERE doc_number=$1`,
        [docNumber],
      );
      assert.equal(Number(rows[0].out_bags), 5);
      assert.equal(Number(rows[0].in_bags), 4);

      await assert.rejects(
        () =>
          custodyMillingInner(tx, session, {
            customerId: custRows[0].id,
            warehouseId: whRows[0].id,
            grainItemId: grainRows[0].id,
            bagsOut: 99,
            kgOut: 0,
            outputs: [{ item_id: outRows[0].id, bags: 1, kg: 0 }],
          }),
        /Grain bags balance .* is less than the requested milling amount/,
      );
    });
  });

  await run("[13c] تسليم: DELIVERY ثم سلوك تجاوز الرصيد حسب إعداد المنشأة", async () => {
    await withTransaction({ rollback: true }, async (tx) => {
      await custodyIntakeInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        itemId: grainRows[0].id,
        bags: 3,
        kg: 150,
      });
      const docNumber = await custodyDeliveryInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        lines: [{ item_id: grainRows[0].id, bags: 1, kg: 50 }],
      });
      assert.match(docNumber, /^CD-/);

      // سلوك الأصل: allow_negative_custody_delivery من إعدادات المنشأة يحكم
      // الفحص. نتحقق من الفرعين معاً بنفس الشرط instead of assuming false.
      const { rows: cfg } = await tx.query<{ allow: boolean }>(
        "SELECT coalesce(allow_negative_custody_delivery,false) AS allow FROM public.company_settings WHERE id=1",
      );
      if (cfg[0]?.allow) {
        // مسموح: التسليم يتجاوز الرصيد ويُسجَّل كما هو (لا رفض).
        const overdraftDoc = await custodyDeliveryInner(tx, session, {
          customerId: custRows[0].id,
          warehouseId: whRows[0].id,
          lines: [{ item_id: grainRows[0].id, bags: 100, kg: 0 }],
        });
        assert.match(overdraftDoc, /^CD-/);
      } else {
        await assert.rejects(
          () =>
            custodyDeliveryInner(tx, session, {
              customerId: custRows[0].id,
              warehouseId: whRows[0].id,
              lines: [{ item_id: grainRows[0].id, bags: 100, kg: 0 }],
            }),
          /Custody balance for item .* is less than the requested delivery/,
        );
      }
    });
  });

  await run("[13c] تعديل جردي: سبب إلزامي + سطر ADJUSTMENT", async () => {
    await withTransaction({ rollback: true }, async (tx) => {
      await assert.rejects(
        () =>
          custodyAdjustmentInner(tx, session, {
            customerId: custRows[0].id,
            warehouseId: whRows[0].id,
            itemId: grainRows[0].id,
            bagsDelta: 1,
            kgDelta: 0,
            reason: "   ",
          }),
        /A reason is required/,
      );

      await custodyIntakeInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        itemId: grainRows[0].id,
        bags: 2,
        kg: 100,
      });
      const entryId = await custodyAdjustmentInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        itemId: grainRows[0].id,
        bagsDelta: -1,
        kgDelta: 0,
        reason: "تسوية جرد",
      });
      const { rows } = await tx.query<{ entry_type: string; bags_out: string; notes: string }>(
        "SELECT entry_type, bags_out::text, notes FROM public.custody_ledger WHERE id=$1::uuid",
        [entryId],
      );
      assert.equal(rows[0].entry_type, "ADJUSTMENT");
      assert.equal(Number(rows[0].bags_out), 1);
      assert.match(rows[0].notes, /سبب التعديل: تسوية جرد/);
    });
  });

  await run("[13c] مستند خدمة الطحن: فاتورة أجور واحدة + أمانة مربوطة", async () => {
    const { rows: svcRows } = await pool.query<{ id: string }>(
      `SELECT p.id::text FROM public.products p
        WHERE p.item_class='SERVICE' AND p.is_active AND p.is_sellable
        ORDER BY p.created_at LIMIT 1`,
    );
    if (!svcRows[0]) {
      console.log("   (لا يوجد صنف خدمة قابل للبيع — تُتخطى)");
      return;
    }
    await withTransaction({ rollback: true }, async (tx) => {
      const created = await createMillingServiceDocumentInner(tx, session, {
        customerId: custRows[0].id,
        warehouseId: whRows[0].id,
        grains: [{ item_id: grainRows[0].id, bags: 10, kg: 500 }],
        serviceItemId: svcRows[0].id,
        serviceTotal: 500,
        discount: 0,
        paymentMethod: "cash",
        paid: 500,
        paymentSplits: null,
        notes: "تكافؤ 13c",
        billingBasis: "PER_BAG",
        feeQuantity: 10,
      });
      assert.ok(created.document_id && created.invoice_id);
      assert.equal(created.billing_basis, "PER_BAG");
      assert.equal(created.fee_per_unit, 50);

      const { rows: inv } = await tx.query<{ total: string; paid: string; status: string }>(
        "SELECT total::text, paid::text, status FROM public.sales_invoices WHERE id=$1::uuid",
        [created.invoice_id],
      );
      assert.equal(Number(inv[0].total), 500);
      assert.equal(Number(inv[0].paid), 500);

      const { rows: ledger } = await tx.query<{ n: string; bags: string }>(
        `SELECT count(*)::text AS n, sum(bags_in)::text AS bags
           FROM public.custody_ledger
          WHERE milling_document_id=$1::uuid AND entry_type='INTAKE'`,
        [created.document_id],
      );
      assert.equal(Number(ledger[0].n), 1);
      assert.equal(Number(ledger[0].bags), 10);
    });
  });

  await run("[13c/إقفال] صفر سطح RPC عام: allowlist فارغة وanon بلا تنفيذ", async () => {
    const { rows: al } = await pool.query<{ len: number | null }>(
      "SELECT array_length(public.rpc_allowlist(),1) AS len",
    );
    assert.equal(al[0].len, null, "rpc_allowlist فارغة");

    const { rows: anon } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pg_proc p
         JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname='public' AND p.prokind='f'
          AND has_function_privilege('anon', p.oid, 'EXECUTE')`,
    );
    assert.equal(Number(anon[0].n), 0, "anon بلا أي تنفيذ");

    const { rows: milling } = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM pg_proc p
        WHERE p.pronamespace='public'::regnamespace
          AND p.proname IN ('custody_intake','custody_milling','create_milling_service_document_multi_priced')`,
    );
    assert.equal(Number(milling[0].n), 0, "دوال الطحن مُسقطة");
  });

  await closePool();
  if (failures > 0) {
    console.error(`\n${failures} فشل`);
    process.exitCode = 1;
  } else {
    console.log("\nكل اختبارات 13.2ج خضراء.");
  }
}

main().catch(async (err) => {
  console.error(err);
  await closePool();
  process.exitCode = 1;
});
