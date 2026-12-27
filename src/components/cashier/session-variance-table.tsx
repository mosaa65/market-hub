/**
 * تقرير الجلسة لكل عملة (E8): العهدة، المتوقع، المعدود، الفرق. لا صف «إجمالي»
 * لأن جمع مبالغ عملات مختلفة غير جائز.
 */
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { sessionCurrencies, varianceKind, type CashierSession } from "@/lib/cashier/sessions";

export function SessionVarianceTable({
  session,
  baseCurrency,
  isAr,
}: {
  session: CashierSession;
  baseCurrency: string;
  isAr: boolean;
}) {
  const varianceBy = new Map(session.variances.map((v) => [v.currency_code, v]));
  const lineBy = new Map(session.lines.map((l) => [l.currency_code, l]));
  const currencies = Array.from(
    new Set([
      ...sessionCurrencies(session, baseCurrency),
      ...session.variances.map((v) => v.currency_code),
    ]),
  );
  const fmt = (v: number | null | undefined) => (v == null ? "—" : toSystemDigits(money(v)));

  return (
    <div className="overflow-x-auto rounded-xl border border-border/80">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="bg-muted text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-start">{isAr ? "العملة" : "Currency"}</th>
            <th className="px-3 py-2 text-end">{isAr ? "العهدة" : "Float"}</th>
            <th className="px-3 py-2 text-end">{isAr ? "المتوقع" : "Expected"}</th>
            <th className="px-3 py-2 text-end">{isAr ? "المعدود" : "Counted"}</th>
            <th className="px-3 py-2 text-end">{isAr ? "الفرق" : "Variance"}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {currencies.map((ccy) => {
            const line = lineBy.get(ccy);
            const v = varianceBy.get(ccy);
            const kind = v ? varianceKind(v.variance) : null;
            return (
              <tr key={ccy}>
                <td className="px-3 py-2 font-mono font-bold">{ccy}</td>
                <td className="px-3 py-2 text-end font-mono tabular-nums">
                  {fmt(line?.opening_float ?? null)}
                </td>
                <td className="px-3 py-2 text-end font-mono tabular-nums">{fmt(v?.expected)}</td>
                <td className="px-3 py-2 text-end font-mono tabular-nums">
                  {fmt(v?.counted ?? line?.counted_qty)}
                </td>
                <td
                  className={cn(
                    "px-3 py-2 text-end font-mono font-bold tabular-nums",
                    kind === "shortage" && "text-rose-600 dark:text-rose-400",
                    kind === "overage" && "text-amber-600 dark:text-amber-400",
                    kind === "balanced" && "text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {v ? fmt(v.variance) : "—"}
                  {kind && kind !== "balanced" && (
                    <span className="ms-1 font-sans text-[10px] font-semibold">
                      {kind === "shortage" ? (isAr ? "عجز" : "short") : isAr ? "زيادة" : "over"}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {session.status === "OPEN" && (
        <p className="border-t border-border/60 px-3 py-2 text-[11px] text-muted-foreground">
          {isAr
            ? "المتوقع والفرق يُحسبان عند إغلاق الجلسة."
            : "Expected and variance are computed when the session is closed."}
        </p>
      )}
    </div>
  );
}
