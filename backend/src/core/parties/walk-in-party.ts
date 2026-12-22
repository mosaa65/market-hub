import type { PoolClient } from "pg";
import { BusinessRuleError } from "../errors/domain-error";

/**
 * الاسم العابر (Walk-in name)
 * ───────────────────────────
 * اسم يُكتب على فاتورة نقدية دون فتح حساب في دليل العملاء/الموردين.
 *
 * القواعد:
 *  - يُحجز المستند دائماً على الجهة النقدية النظامية (عميل نقدي / مورد نقدي)،
 *    فالقيود والتقارير والخزينة لا تتغير، والاسم مجرد «لافتة» على المستند.
 *  - لا رصيد ولا آجل: المتبقي يجب أن يكون صفراً، وأي ذمة تحتاج جهة مسجّلة.
 *  - لا يُسمح به مع جهة مسجّلة (حتى لا يظهر اسمان لنفس المستند).
 */
export const WALK_IN_NAME_MAX = 80;

export function normalizeWalkInName(raw: string | null | undefined): string | null {
  const value = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!value) return null;
  return value.slice(0, WALK_IN_NAME_MAX);
}

type PartyTable = "customers" | "suppliers";

const LABELS: Record<PartyTable, { cash: string; registered: string }> = {
  customers: { cash: "العميل النقدي", registered: "عميل مسجّل" },
  suppliers: { cash: "المورد النقدي", registered: "مورد مسجّل" },
};

/**
 * يحسم الجهة التي يُحجز عليها مستند باسم عابر: الجهة النقدية النظامية.
 * يرجع معرّفها (يُملأ تلقائياً حين لا تُرسل الواجهة جهة).
 */
export async function resolveWalkInParty(
  tx: PoolClient,
  table: PartyTable,
  partyId: string | null | undefined,
): Promise<string> {
  const labels = LABELS[table];
  if (partyId) {
    const { rows } = await tx.query<{ is_system: boolean }>(
      `SELECT coalesce(is_system, false) AS is_system FROM public.${table} WHERE id = $1::uuid`,
      [partyId],
    );
    if (!rows[0]?.is_system) {
      throw new BusinessRuleError(
        `الاسم العابر يُستخدم مع ${labels.cash} فقط — اختر ${labels.cash} أو أزل الاسم المكتوب لاستخدام ${labels.registered}`,
      );
    }
    return partyId;
  }
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id::text AS id FROM public.${table} WHERE is_system ORDER BY created_at LIMIT 1`,
  );
  if (!rows[0]) {
    throw new BusinessRuleError(`لا توجد جهة نقدية نظامية (${labels.cash}) لحجز المستند عليها`);
  }
  return rows[0].id;
}

/** مستند الاسم العابر نقدي بالكامل: لا متبقٍ ولا آجل. */
export function assertWalkInFullyPaid(
  table: PartyTable,
  args: { remaining: number; paymentMethod: string },
): void {
  if (args.paymentMethod === "credit" || args.remaining > 0.004) {
    const labels = LABELS[table];
    throw new BusinessRuleError(
      `المستند باسم عابر نقدي فقط ولا يقبل الآجل أو المتبقي — سجّل ${labels.registered} في الدليل ليُحفظ عليه رصيد`,
    );
  }
}

const walkInColumnReady = new Set<string>();

/** هل طُبّق ترحيل الاسم العابر على هذا الجدول؟ (يُخزَّن الإيجاب فقط). */
async function hasWalkInColumn(tx: PoolClient, table: string): Promise<boolean> {
  if (walkInColumnReady.has(table)) return true;
  const { rows } = await tx.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'walk_in_name'`,
    [table],
  );
  if (rows.length > 0) walkInColumnReady.add(table);
  return rows.length > 0;
}

export async function setWalkInName(
  tx: PoolClient,
  table: "sales_invoices" | "purchase_invoices",
  invoiceId: string,
  name: string | null,
): Promise<void> {
  // اختبارات الوحدة تمرر معاملة وهمية بلا query.
  if (typeof (tx as { query?: unknown }).query !== "function") return;
  if (!(await hasWalkInColumn(tx, table))) {
    // قاعدة لم يُطبَّق عليها الترحيل: المسح لا شيء، والكتابة تُرفض بوضوح.
    if (!name) return;
    throw new BusinessRuleError(
      "ميزة الاسم العابر تحتاج تطبيق ترحيل قاعدة البيانات 20261231000015_walk_in_party_names أولاً",
    );
  }
  await tx.query(
    `UPDATE public.${table} SET walk_in_name = $2 WHERE id = $1::uuid
       AND walk_in_name IS DISTINCT FROM $2`,
    [invoiceId, name],
  );
}
