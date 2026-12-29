/**
 * Y7: فحص كفاية رصيد الوعاء لكل (وعاء، عملة) من الأستاذ العام.
 *
 * الصندوق متعدد العملات (النموذج B): الرصيد يُحسب لكل (حساب الوعاء، العملة)
 * من original_debit − original_credit في journal_lines، لا مجموعاً بالأساسي.
 * يُقفل صف الوعاء وصف الحساب أولاً (FOR UPDATE) كي لا ينجح سحبان متزامنان
 * يتجاوز مجموعهما الرصيد.
 *
 * مشترك بين الخزينة والمصروفات (كلاهما ملك يونس في الخطة).
 */
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { roundMoney } from "../../../common/money";

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/** السماح بالسحب بالسالب افتراضياً في جميع الصناديق والبنوك والمحافظ — قابل للتغيير بمتغيرات البيئة. */
export type NegativeBalancePolicy = "block" | "warn" | "allow";

export function negativeBalancePolicy(kind: "cashbox" | "bank"): NegativeBalancePolicy {
  const raw = (
    kind === "cashbox"
      ? process.env.TREASURY_NEGATIVE_BALANCE_POLICY_CASHBOX
      : process.env.TREASURY_NEGATIVE_BALANCE_POLICY_BANK
  )
    ?.trim()
    .toLowerCase();
  if (raw === "block" || raw === "warn" || raw === "allow") return raw;
  return "allow";
}

export interface VesselBalanceTarget {
  cashboxId?: string | null;
  bankAccountId?: string | null;
  accountCode: string;
  currencyCode: string;
}

/** يقفل الوعاء والحساب ثم يقرأ رصيد العملة الأصلي من القيود المرحّلة. */
export async function lockAndReadVesselCurrencyBalance(
  tx: Queryable,
  o: VesselBalanceTarget,
): Promise<number> {
  if (o.cashboxId) {
    await tx.query("SELECT id FROM public.cashboxes WHERE id = $1::uuid FOR UPDATE", [o.cashboxId]);
  } else if (o.bankAccountId) {
    await tx.query("SELECT id FROM public.company_bank_accounts WHERE id = $1::uuid FOR UPDATE", [
      o.bankAccountId,
    ]);
  }
  await tx.query("SELECT id FROM public.accounts WHERE code = $1 FOR UPDATE", [o.accountCode]);
  const { rows } = await tx.query(
    `SELECT coalesce(sum(jl.original_debit - jl.original_credit), 0)::text AS balance
       FROM public.journal_lines jl
       JOIN public.accounts a ON a.id = jl.account_id
       JOIN public.journal_entries je ON je.id = jl.entry_id
      WHERE a.code = $1
        AND jl.currency_code = $2::char(3)
        AND je.status IN ('POSTED', 'REVERSED')`,
    [o.accountCode, o.currencyCode],
  );
  return roundMoney(Number(rows?.[0]?.balance ?? 0));
}

export interface VesselBalanceWarning {
  cashboxId: string | null;
  bankAccountId: string | null;
  accountCode: string;
  currencyCode: string;
  available: number;
  required: number;
  context: string;
  message: string;
}

/**
 * يمنع (أو يحذّر من) خروج مبلغ يتجاوز رصيد الوعاء بعملة الحركة.
 * `amount` بعملة الحركة (الأصلي). لا يُطبَّق إن لم يُحدَّد وعاء.
 * عند التحذير يستدعي onWarn لتسجيل أثر قابل للمراجعة.
 */
export async function assertSufficientVesselBalance(
  tx: Queryable,
  o: VesselBalanceTarget & { amount: number; context: string },
  onWarn?: (w: VesselBalanceWarning) => Promise<void>,
): Promise<void> {
  if (!o.cashboxId && !o.bankAccountId) return;
  const kind = o.cashboxId ? "cashbox" : "bank";
  const policy = negativeBalancePolicy(kind);
  if (policy === "allow") return;
  const required = roundMoney(o.amount);
  if (!(required > 0)) return;
  const available = await lockAndReadVesselCurrencyBalance(tx, o);
  if (required <= available + 0.005) return;
  const message =
    `${o.context}: رصيد ${kind === "cashbox" ? "الصندوق" : "الحساب"} بعملة ${o.currencyCode} ` +
    `(${available}) لا يكفي لصرف ${required}`;
  if (policy === "block") throw new BusinessRuleError(message);
  console.warn(`[treasury] ${message}`);
  if (onWarn) {
    await onWarn({
      cashboxId: o.cashboxId ?? null,
      bankAccountId: o.bankAccountId ?? null,
      accountCode: o.accountCode,
      currencyCode: o.currencyCode,
      available,
      required,
      context: o.context,
      message,
    });
  }
}
