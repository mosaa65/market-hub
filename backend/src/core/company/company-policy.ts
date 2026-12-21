/**
 * سياسة الشركة لعزل أسعار الصرف (المرحلة 10 — الاستعداد لتعدد الشركات).
 *
 * - `SHARED` (الافتراضي): الأسعار التي تحمل company_id = NULL مشتركة بين الشركات،
 *   ويُسمح بإضافة أسعار خاصة بشركة (company_id = معرّف الشركة) تُفضَّل عليها.
 * - `ISOLATED`: كل شركة ترى أسعارها الخاصة فقط؛ الأسعار المشتركة غير مرئية.
 *
 * التخزين: `company_settings.fx_rate_sharing` (نص: 'SHARED' | 'ISOLATED').
 * القاعدة: متسامحة إلى الأمام — إن غاب العمود أو القيمة أو فشل الاستعلام نعود
 * للافتراضي SHARED (السلوك الأحادي الحالي) دون كسر أي عملية.
 */
import type { PoolClient } from "pg";

export const FX_RATE_SHARING_POLICY = {
  SHARED: "SHARED",
  ISOLATED: "ISOLATED",
} as const;

export type FxRateSharing = (typeof FX_RATE_SHARING_POLICY)[keyof typeof FX_RATE_SHARING_POLICY];

/** استخراج قيمة السياسة من صف الإعدادات، مع القبول الصارم للقيمتين فقط. */
function parsePolicy(rows: Array<{ fx_rate_sharing: string | null }>): FxRateSharing {
  const raw = (rows?.[0]?.fx_rate_sharing ?? "").trim().toUpperCase();
  return raw === FX_RATE_SHARING_POLICY.ISOLATED
    ? FX_RATE_SHARING_POLICY.ISOLATED
    : FX_RATE_SHARING_POLICY.SHARED;
}

/**
 * يقرأ سياسة تشارك أسعار الصرف من إعدادات المنشأة (احتياط آمن = SHARED).
 * يُقرأ العمود اختيارياً عبر `to_jsonb(company_settings)` ليكون متسامحاً مع
 * عدم وجود الترحيل بعد، دون إفشال أي مسار قديم.
 */
export async function getFxRateSharingPolicy(tx: PoolClient): Promise<FxRateSharing> {
  if (typeof (tx as { query?: unknown })?.query !== "function") {
    return FX_RATE_SHARING_POLICY.SHARED;
  }
  try {
    const { rows } = await tx.query<{ fx_rate_sharing: string | null }>(
      "SELECT to_jsonb(cs)->>'fx_rate_sharing' AS fx_rate_sharing FROM public.company_settings cs WHERE cs.id = 1",
    );
    return parsePolicy(rows ?? []);
  } catch {
    // العمود غير موجود بعد الترحيل أو مستودع اختبار جزئي → الافتراضي المشترك.
    return FX_RATE_SHARING_POLICY.SHARED;
  }
}

/** هل الأسعار تعزل كل شركة عن الأخرى؟ */
export async function isFxRateIsolated(tx: PoolClient): Promise<boolean> {
  return (await getFxRateSharingPolicy(tx)) === FX_RATE_SHARING_POLICY.ISOLATED;
}
