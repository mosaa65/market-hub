import type { PoolClient } from "pg";
import { BusinessRuleError, ValidationError } from "../errors/domain-error";

/**
 * منطق تسوية المرتجعات المشترك بين المبيعات والمشتريات.
 * المرجع: docs/returns/RETURNS_LOGIC_AUDIT.md (القسم 5).
 *
 *   open   = إجمالي الفاتورة − المسدد عليها
 *   party  = min(إجمالي المرتجع, open)   ← يُخصم من ذمة الطرف أولاً
 *   excess = إجمالي المرتجع − party      ← زائد يُرد نقداً أو يبقى رصيداً للطرف
 *
 * عند اختيار «آجل/رصيد» يذهب كل المرتجع إلى حساب الطرف ولا يمر شيء بالصندوق.
 * فاتورة آجل غير مسددة لا يمكن أن تُنتج صرفاً نقدياً مهما كانت طريقة الاسترداد.
 */
export interface ReturnSettlement {
  /** ما يُخفّض من متبقي الفاتورة (يُضاف إلى paid). */
  invoiceReduction: number;
  /** ما يُسوّى على حساب الطرف في الأستاذ والكشف (تخفيض ذمة + رصيد دائن). */
  partySettled: number;
  /** ما يمر فعلياً عبر الصندوق/البنك. */
  cashRefund: number;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function computeReturnSettlement(args: {
  returnTotal: number;
  invoiceTotal: number;
  invoicePaid: number;
  toPartyCredit: boolean;
}): ReturnSettlement {
  const total = r2(args.returnTotal);
  const open = Math.max(0, r2(args.invoiceTotal - args.invoicePaid));
  const invoiceReduction = r2(Math.min(total, open));
  if (args.toPartyCredit) {
    return { invoiceReduction, partySettled: total, cashRefund: 0 };
  }
  return {
    invoiceReduction,
    partySettled: invoiceReduction,
    cashRefund: r2(total - invoiceReduction),
  };
}

/**
 * الحساب الذي يمر عبره الجزء النقدي: حساب الصندوق أو الحساب البنكي المختار
 * أولاً (هو المكان الفعلي للنقد)، ثم حساب طريقة الدفع كبديل.
 */
export async function resolveRefundAccountCode(
  tx: PoolClient,
  opts: { refundMethod: string; cashboxId?: string | null; bankAccountId?: string | null },
): Promise<string> {
  if (opts.cashboxId) {
    const { rows } = await tx.query<{ code: string }>(
      `SELECT a.code FROM public.cashboxes cb
         JOIN public.accounts a ON a.id = cb.account_id
        WHERE cb.id = $1::uuid AND a.is_active AND a.is_postable LIMIT 1`,
      [opts.cashboxId],
    );
    if (!rows[0]) throw new BusinessRuleError("الصندوق المختار غير موجود أو غير مربوط بحساب فعّال");
    return rows[0].code;
  }
  if (opts.bankAccountId) {
    const { rows } = await tx.query<{ code: string }>(
      `SELECT a.code FROM public.company_bank_accounts b
         JOIN public.accounts a ON a.id = b.account_id
        WHERE b.id = $1::uuid AND a.is_active AND a.is_postable LIMIT 1`,
      [opts.bankAccountId],
    );
    if (!rows[0])
      throw new BusinessRuleError("الحساب البنكي المختار غير موجود أو غير مربوط بحساب فعّال");
    return rows[0].code;
  }
  const { rows } = await tx.query<{ code: string | null }>(
    "SELECT public.payment_method_ledger_account($1) AS code",
    [opts.refundMethod],
  );
  const code = rows[0]?.code ?? null;
  if (!code) throw new BusinessRuleError("لا يوجد حساب محاسبي لطريقة الاسترداد المختارة");
  return code;
}

/** تاريخ المرتجع لا يسبق تاريخ الفاتورة الأصلية. */
export function assertReturnDateNotBeforeInvoice(
  returnDate: string | null | undefined,
  invoiceDate: string | null | undefined,
): void {
  if (!returnDate || !invoiceDate) return;
  if (returnDate < invoiceDate.slice(0, 10)) {
    throw new ValidationError(
      `تاريخ المرتجع (${returnDate}) لا يمكن أن يسبق تاريخ الفاتورة (${invoiceDate.slice(0, 10)})`,
    );
  }
}

/**
 * هل أُرجعت كل كميات الفاتورة؟ الحالة `returned` تعني إرجاعاً كاملاً للأصناف،
 * لا مجرد تغطية المتبقي المالي.
 */
export async function isInvoiceFullyReturned(
  tx: PoolClient,
  kind: "sales" | "purchase",
  invoiceId: string,
): Promise<boolean> {
  const items = kind === "sales" ? "sales_invoice_items" : "purchase_invoice_items";
  const rItems = kind === "sales" ? "sales_return_items" : "purchase_return_items";
  const rets = kind === "sales" ? "sales_returns" : "purchase_returns";
  const { rows } = await tx.query<{ open_lines: string }>(
    `SELECT count(*)::text AS open_lines
       FROM public.${items} ii
      WHERE ii.invoice_id = $1::uuid
        AND ii.product_id IS NOT NULL
        AND ii.quantity > coalesce((
              SELECT sum(ri.quantity)
                FROM public.${rItems} ri
                JOIN public.${rets} r ON r.id = ri.return_id
               WHERE r.invoice_id = ii.invoice_id AND ri.invoice_item_id = ii.id
            ), 0) + 0.000001`,
    [invoiceId],
  );
  return Number(rows[0]?.open_lines ?? 1) === 0;
}
