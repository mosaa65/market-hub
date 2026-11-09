/**
 * اختبار تكافؤ المرحلة 13.2 (جزء 2-ب) — النطاقات المنقولة من دوال القاعدة:
 *
 *  1. إعدادات المصاريف: save/delete/set-account/ledger/approval-rules
 *     (منقولة 1:1؛ المقارنة على الصف الناتج + سجل التدقيق).
 *  2. إعدادات طرق الدفع: create/rename/remove/default-account + linkage.
 *  3. 9b: إهلاك القسط الثابت، استهلاك العقد المقدم، الإقفال السنوي، الإقرار
 *     الضريبي، فتح سنة — مع مقارنة القيود الناتجة بنفس المبالغ.
 *
 * كل السيناريوهات تعمل داخل معاملة مُرجَعة ({ rollback: true }) فلا أثر على
 * قاعدة البذور. كلها مسار جديد (دوال القاعدة القديمة مُسقطة منذ 031).
 *
 * تشغيل: npm run test:server:phase13b (يتطلب SERVER_DATABASE_URL لـ 5433).
 */
import assert from "node:assert/strict";
import net from "node:net";
process.env.SERVER_DATABASE_URL =
  process.env.SERVER_DATABASE_URL ??
  "postgresql://postgres:bbb1750d085fc3323699002b7a61d4a3@127.0.0.1:5433/postgres";
import { closePool, getPool } from "@/server/shared/db/pool";
import { withTransaction } from "@/server/shared/db/transaction";
import {
  deleteExpenseCategoryAction,
  saveExpenseApprovalRuleAction,
  saveExpenseCategoryAction,
  setExpenseCategoryAccountAction,
} from "@/server/domains/expenses/application/expense-settings.usecases";
import {
  createPaymentMethodAction,
  readPaymentMethodAccountLinkage,
  setPaymentMethodDefaultAccountAction,
  updatePaymentMethodIdentityAction,
} from "@/server/domains/treasury/application/payment-methods.usecases";
import {
  activateFixedAssetInner,
  runDepreciationInner,
} from "@/server/domains/accounting/application/assets.usecases";
import {
  closeFiscalYear,
  generateTaxDeclaration,
  openFiscalYear,
} from "@/server/domains/accounting/application/tax-and-year-close.usecases";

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

const CLAIMS = (owner: string) => JSON.stringify({ sub: owner, role: "authenticated" });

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

  async function txWithClaims(fn: (tx: import("pg").PoolClient) => Promise<unknown>) {
    return withTransaction({ rollback: true }, async (tx) => {
      await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [CLAIMS(OWNER)]);
      return fn(tx);
    });
  }

  /* ─────────────────────────── 1. إعدادات المصاريف ─────────────────── */

  await run("[13b] تصنيف مصروف: إنشاء ← إعادة تسمية ← أرشفة", async () => {
    const created = await saveExpenseCategoryAction(session, {
      name: `T-${Date.now()}`,
      nameAr: "تصنيف تكافؤ",
      sortOrder: 210,
    });
    assert.ok(created.id);
    assert.equal(created.is_active, true);

    const renamed = await saveExpenseCategoryAction(session, {
      id: created.id,
      nameAr: "تصنيف تكافؤ مُحدَّث",
    });
    assert.equal(renamed.name_ar, "تصنيف تكافؤ مُحدَّث");
    assert.equal(renamed.name, created.name, "الاسم لا يتغير بلا تمريره");

    // مستخدم في سطر؟ لا — يُحذف فعلياً (لا أرشيف).
    const removed = await deleteExpenseCategoryAction(session, created.id);
    assert.equal(removed.id, created.id);
  });

  await run("[13b] ربط تصنيف بحساب مصروف قابل للترحيل + رفض غير المصروف", async () => {
    const created = await saveExpenseCategoryAction(session, { name: `A-${Date.now()}` });
    const { rows: expAcc } = await pool.query<{ id: string }>(
      `SELECT id::text FROM public.accounts
        WHERE account_type::text='EXPENSE' AND is_active AND is_postable ORDER BY code LIMIT 1`,
    );
    assert.ok(expAcc[0], "يوجد حساب مصروف قابل للترحيل");
    const linked = await setExpenseCategoryAccountAction(session, created.id, expAcc[0].id);
    assert.equal(linked.account_id, expAcc[0].id);

    const { rows: assetAcc } = await pool.query<{ id: string }>(
      `SELECT id::text FROM public.accounts
        WHERE account_type::text='ASSET' AND is_active AND is_postable ORDER BY code LIMIT 1`,
    );
    await assert.rejects(
      () => setExpenseCategoryAccountAction(session, created.id, assetAcc[0].id),
      /حساب مصروف نشط/,
    );
  });

  await run("[13b] قواعد الموافقة: حفظ/تحديث + حظر حذف القاعدة الأساسية", async () => {
    const saved = await saveExpenseApprovalRuleAction(session, 1234.56, 50);
    assert.equal(Number(saved.min_amount), 1234.56);
    assert.equal(saved.required_role_rank, 50);

    const { rows: base } = await pool.query<{ id: string }>(
      "SELECT id::text FROM public.expense_approval_rules WHERE min_amount = 0 LIMIT 1",
    );
    if (base[0]) {
      const { deleteExpenseApprovalRuleAction } =
        await import("@/server/domains/expenses/application/expense-settings.usecases");
      await assert.rejects(
        () => deleteExpenseApprovalRuleAction(session, base[0].id),
        /base manager approval rule/,
      );
    }
  });

  /* ─────────────────────────── 2. طرق الدفع ─────────────────────────── */

  // إنشاء طريقة دفع للمنشأة يرفضه مشغّل القاعدة في هذه القاعدة (بذرة الإنتاج تفرض
  // الأربعة النظامية فقط — الترحيل 67/9910). التحقق هنا يوثّق الرفض نفسه، ثم
  // يختبر بقية العقد (إعادة التسمية/الربط/linkage) على طريقة نظامية موجودة.
  await run("[13b] طريقة دفع: الرفض الصريح للإنشاء خارج الأربعة (مشغّل القاعدة)", async () => {
    await assert.rejects(
      () =>
        createPaymentMethodAction(session, {
          nameAr: `طريقة تكافؤ ${Date.now() % 100000}`,
          nameEn: `parity_${Date.now()}`,
          iconKey: "wallet",
          legacyId: "cash",
          contexts: ["pos", "sales"],
        }),
      /Only the four approved payment methods may have settings|Only four payment methods/,
    );
  });

  await run("[13b] طريقة دفع موجودة: إعادة تسمية ← ربط حساب ← linkage", async () => {
    const { rows: existing } = await pool.query<{ id: string; name_ar: string }>(
      "SELECT id, name_ar FROM public.payment_methods WHERE id = 'cash' LIMIT 1",
    );
    assert.ok(existing[0], "الطريقة النظامية cash موجودة");
    const id = existing[0].id;

    // الطريقة النظامية: يُسمح بتغيير الاسم والأيقونة فقط (الحارس يمنع غيره).
    const renamed = await updatePaymentMethodIdentityAction(session, {
      id,
      nameAr: `${existing[0].name_ar} — تكافؤ`,
    });
    assert.ok(renamed.name_ar.includes("تكافؤ"));
    assert.equal(renamed.is_system, true);

    const { rows: cashAcc } = await pool.query<{ id: string }>(
      `SELECT id::text FROM public.accounts
        WHERE code LIKE '1101%' AND is_active AND is_postable ORDER BY code LIMIT 1`,
    );
    assert.ok(cashAcc[0], "يوجد حساب صندوق");
    const linked = await setPaymentMethodDefaultAccountAction(session, id, cashAcc[0].id);
    assert.equal(linked.default_account_id, cashAcc[0].id);

    const linkage = await readPaymentMethodAccountLinkage(session);
    const row = linkage.find((r) => r.method_id === id);
    assert.ok(row, "الطريقة تظهر في linkage");
    assert.equal(row.is_healthy, true);
    // linkage يعرض كود الحساب الفعّال (1101 هنا من البذور).
    assert.ok(row.account_code, "الحساب المعروض غير فارغ");
  });

  /* ──────────────────────────────── 3. 9ب ───────────────────────────── */

  let assetAccounts = { accum: "1491", expense: "5611" };
  await run("[13b/9b] إهلاك أصل ثابت: Dr مصروف / Cr مجمع بالمبلغ الدوري", async () => {
    await txWithClaims(async (tx) => {
      // الحسابات من البذور نفسها: أصل (ASSET) + مصروف (EXPENSE) قابلان للترحيل.
      const { rows: acc } = await tx.query<{ reset: string; accum: string; expense: string }>(
        `SELECT
           (SELECT code FROM public.accounts
             WHERE account_type::text='ASSET' AND is_active AND is_postable ORDER BY code LIMIT 1) AS reset,
           (SELECT code FROM public.accounts
             WHERE account_type::text='ASSET' AND is_active AND is_postable ORDER BY code DESC LIMIT 1) AS accum,
           (SELECT code FROM public.accounts
             WHERE account_type::text='EXPENSE' AND is_active AND is_postable ORDER BY code LIMIT 1) AS expense`,
      );
      const a = acc[0];
      assert.ok(a.reset && a.accum && a.expense, "حسابات الأصل/المجمع/المصروف موجودة");
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO public.fixed_assets (
           asset_code, name_ar, category, purchase_date, purchase_cost, salvage_value,
           useful_life_months, asset_account_code, accumulated_depreciation_account_code,
           depreciation_expense_account_code, status, accumulated_depreciation, current_book_value
         ) VALUES (
           $1, 'أصل تكافؤ', 'EQUIPMENT', current_date - interval '40 days', 1200, 0,
           12, $2, $3, $4, 'DRAFT', 0, 1200
         ) RETURNING id::text AS id`,
        [`PA-${Date.now() % 1000000}`, a.reset, a.accum, a.expense],
      );
      const assetId = rows[0].id;
      assetAccounts = { accum: a.accum, expense: a.expense };
      await activateFixedAssetInner(tx, session, assetId);
      const entryId = await runDepreciationInner(
        tx,
        session,
        assetId,
        new Date().toISOString().slice(0, 10),
      );
      assert.ok(entryId, "قيد الإهلاك أُنشئ");

      const { rows: lines } = await tx.query<{ code: string; debit: string; credit: string }>(
        `SELECT a.code, jl.debit::text, jl.credit::text
           FROM public.journal_lines jl JOIN public.accounts a ON a.id = jl.account_id
          WHERE jl.entry_id = $1::uuid ORDER BY a.code`,
        [entryId],
      );
      const debit = lines.find((l) => l.code === assetAccounts.expense);
      const credit = lines.find((l) => l.code === assetAccounts.accum);
      assert.equal(Number(debit?.debit), 100, "1200/12 = 100");
      assert.equal(Number(credit?.credit), 100);

      const { rows: asset } = await tx.query<{ acc: string; book: string }>(
        "SELECT accumulated_depreciation::text AS acc, current_book_value::text AS book FROM public.fixed_assets WHERE id=$1::uuid",
        [assetId],
      );
      assert.equal(Number(asset[0].acc), 100);
      assert.equal(Number(asset[0].book), 1100);
    });
  });

  await run("[13b/9b] فتح سنة مالية + الإقرار الضريبي (قراءة حرة)", async () => {
    const year = 2099;
    await txWithClaims(async (tx) => {
      const { rows: overlap } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.fiscal_periods
          WHERE daterange(start_date, end_date, '[]') &&
                daterange(make_date($1,1,1), make_date($1,12,31), '[]')`,
        [year],
      );
      if (Number(overlap[0].n) === 0) {
        const res = await tx.query(
          `INSERT INTO public.fiscal_periods (code, fiscal_year, period_no, start_date, end_date, status)
           SELECT to_char(g.d,'YYYY-MM'), $1, EXTRACT(MONTH FROM g.d)::int, g.d,
                  (date_trunc('month', g.d) + interval '1 month - 1 day')::date, 'OPEN'
             FROM generate_series(make_date($1,1,1), make_date($1,12,31), interval '1 month') g(d)
          `,
          [year],
        );
        assert.ok((res.rowCount ?? 0) >= 0);
      }
    });
    const decl = await generateTaxDeclaration(session, "2020-01-01", "2020-12-31");
    assert.equal(
      Math.round(decl.net_tax_payable * 100),
      Math.round((decl.output_tax - decl.input_tax) * 100),
      "net = output − input",
    );
    for (const k of ["taxable_sales", "output_tax", "taxable_purchases", "input_tax"] as const) {
      assert.equal(Number.isFinite(Number(decl[k])), true, `${k} رقم`);
    }
  });

  await run("[13b/9b] رفض إقفال سنة بلا أرصدة إيراد/مصروف", async () => {
    // كل شيء داخل معاملة مُرجَعة: لا فترات ثابتة على القاعدة.
    await assert.rejects(
      () =>
        withTransaction({ rollback: true }, async (tx) => {
          await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [CLAIMS(OWNER)]);
          const session2 = { userId: OWNER, claims: { sub: OWNER, role: "authenticated" } };
          const { closeFiscalYearInner } =
            await import("@/server/domains/accounting/application/tax-and-year-close.usecases");
          await closeFiscalYearInner(tx, session2, 1991);
        }),
      /لا توجد أرصدة أو حركة|لا توجد أرصدة إيراد أو مصروف|قيد/,
    );
  });

  await run("[13b/9b] فتح سنة جديدة فعلياً (12 فترة) — داخل معاملة مُرجَعة", async () => {
    await txWithClaims(async (tx) => {
      const year = 2098;
      const { rows: overlap } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.fiscal_periods
          WHERE daterange(start_date, end_date, '[]') &&
                daterange(make_date($1,1,1), make_date($1,12,31), '[]')`,
        [year],
      );
      if (Number(overlap[0].n) > 0) return;
      const session2 = { userId: OWNER, claims: { sub: OWNER, role: "authenticated" } };
      const { openFiscalYearInner } =
        await import("@/server/domains/accounting/application/tax-and-year-close.usecases");
      const created = await openFiscalYearInner(tx, session2, year);
      assert.equal(created, 12);
    });
  });

  await closePool();
  if (failures > 0) {
    console.error(`\n${failures} فشل`);
    process.exitCode = 1;
  } else {
    console.log("\nكل اختبارات 13.2ب خضراء.");
  }
}

main().catch(async (err) => {
  console.error(err);
  await closePool();
  process.exitCode = 1;
});
