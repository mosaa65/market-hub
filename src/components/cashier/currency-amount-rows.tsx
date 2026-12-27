/**
 * صفوف «عملة + مبلغ» — تُستخدم لعهدة فتح الجلسة ولعدّ الإغلاق (E8).
 * كل عملة سطر مستقل، ولا يُعرض أي مجموع يخلط عملات مختلفة.
 */
import { Plus, Trash2 } from "lucide-react";
import { CurrencySelect } from "@/components/currency/currency-select";
import { AmountInput } from "@/components/ui/amount-input";

export interface CurrencyAmountRow {
  key: string;
  currencyCode: string | null;
  amount: number | null;
  /** عملة ثابتة من الجلسة (عدّ الإغلاق) — لا تُغيَّر ولا تُحذف. */
  locked?: boolean;
  /** يُعرض بجانب الحقل (مثل عهدة الفتح عند العدّ). */
  hint?: string | null;
}

let seq = 0;
export const nextCurrencyRowKey = () => `ccy-row-${Date.now().toString(36)}-${(seq += 1)}`;

export function CurrencyAmountRows({
  rows,
  onChange,
  baseCurrency,
  isAr,
  allowAdd = true,
  amountLabel,
}: {
  rows: CurrencyAmountRow[];
  onChange: (rows: CurrencyAmountRow[]) => void;
  baseCurrency: string;
  isAr: boolean;
  allowAdd?: boolean;
  amountLabel: string;
}) {
  const patch = (key: string, next: Partial<CurrencyAmountRow>) =>
    onChange(rows.map((r) => (r.key === key ? { ...r, ...next } : r)));

  return (
    <div className="space-y-2">
      {rows.map((row, index) => (
        <div key={row.key} className="flex items-center gap-2">
          <div className="w-28 shrink-0">
            <CurrencySelect
              value={row.currencyCode}
              baseCurrency={baseCurrency}
              disabled={row.locked}
              onChange={(code) => patch(row.key, { currencyCode: code })}
              variant="compact"
              size="sm"
              aria-label={isAr ? `عملة السطر ${index + 1}` : `Currency of row ${index + 1}`}
            />
          </div>
          <div className="min-w-0 flex-1">
            <AmountInput
              min={0}
              hideClear
              showInWords={false}
              value={row.amount}
              onValueChange={(v) => patch(row.key, { amount: v })}
              placeholder={amountLabel}
              aria-label={`${amountLabel} ${row.currencyCode ?? ""}`.trim()}
              className="h-9 text-center"
            />
            {row.hint && <p className="mt-0.5 text-[10px] text-muted-foreground">{row.hint}</p>}
          </div>
          {!row.locked && rows.length > 1 && (
            <button
              type="button"
              onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
              aria-label={isAr ? "حذف السطر" : "Remove row"}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-rose-500/10 hover:text-rose-500"
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      ))}
      {allowAdd && (
        <button
          type="button"
          onClick={() =>
            onChange([...rows, { key: nextCurrencyRowKey(), currencyCode: null, amount: null }])
          }
          className="inline-flex items-center gap-1 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:border-primary/50 hover:text-primary"
        >
          <Plus className="size-3.5" />
          {isAr ? "إضافة عملة" : "Add currency"}
        </button>
      )}
    </div>
  );
}
