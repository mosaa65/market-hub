/**
 * Use Case: balance_and_post_return — نُقل من القاعدة إلى الباك اند (كان في
 * 009_accounting_ledger.sql، أزيل من المِجرى).
 *
 * مطابق للدالة الأصلية حرفيًا:
 *  - يجمع الأطراف المدينة والدائنة ويعادل الفرق إلى منزلتين.
 *  - فرق الهامش (سعر البيع مقابل التكلفة) في المرتجع يُكتب على 5911 —
 *    الحساب المخصص للتسويات في الدليل — فيظهر في ميزان المراجعة ولا يُخفى:
 *    فرق موجب ⇒ دائن 5911، سالب ⇒ مدين 5911، مع ملاحظة "فارق قيمة المرتجع".
 *  - ثم إنشاء القيد عبر create_journal_entry بمنطقه المنقول (isSystem = true).
 */
import type { PoolClient } from "pg";
import type { ServerSession } from "@/server/shared/auth/session";
import { createJournalEntryInner } from "./accounting.usecases";

export interface ReturnPostingLine {
  account_code: string;
  debit?: number;
  credit?: number;
  partner_type?: string | null;
  partner_id?: string | null;
  memo?: string | null;
}

export interface BalanceAndPostReturnInput {
  memo: string;
  entryDate?: string | null;
  sourceType: string;
  sourceId: string;
  lines: ReturnPostingLine[];
}

const CLEARING_ACCOUNT_CODE = "5911";
const CLEARING_MEMO = "فارق قيمة المرتجع";

export async function balanceAndPostReturnInner(
  tx: PoolClient,
  session: ServerSession,
  input: BalanceAndPostReturnInput,
): Promise<string | null> {
  let debits = 0;
  let credits = 0;
  for (const line of input.lines) {
    debits += line.debit ?? 0;
    credits += line.credit ?? 0;
  }

  const diff = Math.round((debits - credits) * 100) / 100;
  const lines: ReturnPostingLine[] = [...input.lines];
  if (diff !== 0) {
    if (diff > 0) {
      lines.push({
        account_code: CLEARING_ACCOUNT_CODE,
        credit: diff,
        memo: CLEARING_MEMO,
      });
    } else {
      lines.push({
        account_code: CLEARING_ACCOUNT_CODE,
        debit: -diff,
        memo: CLEARING_MEMO,
      });
    }
  }

  const entryId = await createJournalEntryInner(tx, session, {
    memo: input.memo,
    entryDate: input.entryDate ?? null,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    isSystem: true,
    lines: lines as never,
  });
  return entryId;
}
