import type { PoolClient } from "pg";

/** أنواع مستندات الموارد البشرية المسجّلة في محرك الترقيم المركزي. */
export type HrDocumentType =
  | "hr_advance"
  | "hr_salary_payment"
  | "hr_loan"
  | "hr_bonus"
  | "hr_deduction"
  | "hr_payroll_payment";

/**
 * يخصّص رقم مستند HR عبر `fn_next_document_number` (ذري ومتوافق مع إعدادات
 * ترقيم المستندات). الشهر/السنة في الرقم يتبعان تاريخ المستند نفسه.
 *
 * يعمل داخل SAVEPOINT: إن لم يُطبّق ترحيل الترقيم بعد على قاعدة البيانات
 * تُعاد `null` دون إفساد المعاملة، ليستخدم المستدعي الترقيم القديم.
 */
export async function allocateHrDocumentNumber(
  tx: PoolClient,
  documentType: HrDocumentType,
  documentDate?: string | null,
): Promise<string | null> {
  await tx.query("SAVEPOINT hr_document_number");
  try {
    const { rows } = await tx.query<{ n: string | null }>(
      `SELECT public.fn_next_document_number(
                $1, NULL::uuid, NULL::uuid, NULL::uuid,
                public.business_timestamp(COALESCE($2::date, CURRENT_DATE), NULL)
              ) AS n`,
      [documentType, documentDate ?? null],
    );
    await tx.query("RELEASE SAVEPOINT hr_document_number");
    return rows[0]?.n?.trim() || null;
  } catch {
    await tx.query("ROLLBACK TO SAVEPOINT hr_document_number");
    return null;
  }
}
