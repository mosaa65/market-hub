import { useMemo, useState } from "react";
import { Printer, Receipt, Search } from "lucide-react";
import { Ltr } from "@/components/ltr-value";
import { IconButton } from "@/components/ui/icon-button";
import { StatusBadge } from "@/components/ui/status-badge";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { PersonalLedgerVoucher } from "@/lib/personal-ledger/types";
import {
  personalMoney,
  personalMovementLabel,
  personalVoucherMethodLabel,
  personalVoucherTypeLabel,
} from "../personal-ledger-utils";

type FilterKind = "all" | "RECEIPT" | "PAYMENT" | "OPENING" | "REVERSED";

export function PersonalPartyActivityLedger({
  vouchers,
  currencyCode,
  isAr,
  loading,
  onPrint,
}: {
  vouchers: PersonalLedgerVoucher[];
  currencyCode: string;
  isAr: boolean;
  loading?: boolean;
  onPrint?: (voucher: PersonalLedgerVoucher) => void;
}) {
  const [filter, setFilter] = useState<FilterKind>("all");
  const [query, setQuery] = useState("");

  const inCurrency = useMemo(
    () =>
      vouchers
        .filter((v) => v.currency_code === currencyCode)
        .sort(
          (a, b) =>
            b.voucher_date.localeCompare(a.voucher_date) ||
            b.created_at.localeCompare(a.created_at),
        ),
    [vouchers, currencyCode],
  );

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return inCurrency.filter((v) => {
      if (filter === "REVERSED" && v.status !== "REVERSED") return false;
      if (filter !== "all" && filter !== "REVERSED" && v.voucher_type !== filter) return false;
      if (!q) return true;
      return [v.voucher_number, v.description, v.notes, v.reference_no, v.payment_method_name]
        .filter(Boolean)
        .some((val) => String(val).toLocaleLowerCase().includes(q));
    });
  }, [inCurrency, filter, query]);

  const counts = useMemo(
    () => ({
      all: inCurrency.length,
      RECEIPT: inCurrency.filter((v) => v.voucher_type === "RECEIPT").length,
      PAYMENT: inCurrency.filter((v) => v.voucher_type === "PAYMENT").length,
      OPENING: inCurrency.filter((v) => v.voucher_type === "OPENING").length,
      REVERSED: inCurrency.filter((v) => v.status === "REVERSED").length,
    }),
    [inCurrency],
  );

  return (
    <div className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm">
      <div className="flex flex-col gap-3 border-b border-border/60 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <div className="grid size-8 place-items-center rounded-xl bg-primary/10 text-primary">
            <Receipt className="size-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-foreground">
              {isAr ? "سجل الحركات والسندات" : "Movements & Vouchers"}
            </h2>
            <p className="text-[11px] text-muted-foreground">
              {toSystemDigits(String(visible.length))} {isAr ? "حركة" : "movements"} ·{" "}
              {currencyCode}
            </p>
          </div>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isAr ? "بحث برقم السند أو البيان..." : "Search voucher # or notes..."}
            className="h-9 w-full rounded-xl border border-border/80 bg-background ps-9 pe-3 text-xs outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-border/60 px-4 py-2.5 scrollbar-x-none">
        {(
          [
            { id: "all", label: isAr ? "الكل" : "All", count: counts.all },
            { id: "RECEIPT", label: isAr ? "قبض" : "Receipts", count: counts.RECEIPT },
            { id: "PAYMENT", label: isAr ? "صرف" : "Payments", count: counts.PAYMENT },
            ...(counts.OPENING
              ? [
                  {
                    id: "OPENING" as const,
                    label: isAr ? "افتتاحي" : "Opening",
                    count: counts.OPENING,
                  },
                ]
              : []),
            ...(counts.REVERSED
              ? [
                  {
                    id: "REVERSED" as const,
                    label: isAr ? "معكوس" : "Reversed",
                    count: counts.REVERSED,
                  },
                ]
              : []),
          ] as Array<{ id: FilterKind; label: string; count: number }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={cn(
              "flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold transition",
              filter === item.id
                ? "border-primary bg-primary text-primary-foreground shadow-xs"
                : "border-border/70 bg-surface/60 text-muted-foreground hover:bg-primary/10 hover:text-primary",
            )}
          >
            <span>{item.label}</span>
            <span
              className={cn(
                "rounded-full px-1.5 font-mono text-[10px]",
                filter === item.id ? "bg-white/20 text-white" : "bg-muted text-muted-foreground",
              )}
            >
              {toSystemDigits(String(item.count))}
            </span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-2 p-4">
          <div className="h-12 animate-pulse rounded-xl bg-muted/60" />
          <div className="h-12 animate-pulse rounded-xl bg-muted/60" />
          <div className="h-12 animate-pulse rounded-xl bg-muted/60" />
        </div>
      ) : visible.length === 0 ? (
        <div className="p-10 text-center text-xs text-muted-foreground">
          {isAr ? "لا توجد حركات مطابقة بهذه العملة." : "No matching movements in this currency."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-xs">
            <thead className="bg-muted/30 text-[11px] text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 text-start font-bold">{isAr ? "السند" : "Voucher"}</th>
                <th className="px-3 py-2.5 text-start font-bold">{isAr ? "التاريخ" : "Date"}</th>
                <th className="px-3 py-2.5 text-start font-bold">
                  {isAr ? "طريقة الدفع" : "Method"}
                </th>
                <th className="px-3 py-2.5 text-start font-bold">
                  {isAr ? "البيان" : "Description"}
                </th>
                <th className="px-3 py-2.5 text-end font-bold">{isAr ? "المبلغ" : "Amount"}</th>
                {onPrint ? (
                  <th className="px-4 py-2.5 text-end font-bold">{isAr ? "إجراء" : "Action"}</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {visible.map((v) => (
                <tr key={v.id} className="transition hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-bold text-primary">
                        {toSystemDigits(v.voucher_number)}
                      </span>
                      {v.status === "REVERSED" ? (
                        <StatusBadge tone="danger" className="px-1.5 py-0 text-[10px]">
                          {isAr ? "معكوس" : "Reversed"}
                        </StatusBadge>
                      ) : null}
                    </div>
                    <span className="text-[10px] text-muted-foreground">
                      {personalVoucherTypeLabel(v.voucher_type, isAr)}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono text-[11px] text-muted-foreground">
                    <Ltr>{toSystemDigits(v.voucher_date)}</Ltr>
                  </td>
                  <td className="px-3 py-3">
                    <span className="whitespace-nowrap rounded-lg border border-border/70 bg-surface-2/60 px-2 py-0.5 text-[10px] text-muted-foreground">
                      {v.voucher_type === "OPENING"
                        ? personalMovementLabel(v, isAr)
                        : personalVoucherMethodLabel(v, isAr)}
                    </span>
                  </td>
                  <td className="max-w-[220px] truncate px-3 py-3 text-muted-foreground">
                    {v.description || v.notes || "—"}
                  </td>
                  <td className="px-3 py-3 text-end">
                    <span
                      className={cn(
                        "font-mono font-black tabular-nums",
                        v.status === "REVERSED"
                          ? "text-muted-foreground line-through"
                          : v.voucher_type === "RECEIPT"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : v.voucher_type === "PAYMENT"
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-foreground",
                      )}
                    >
                      {v.voucher_type === "RECEIPT"
                        ? "+ "
                        : v.voucher_type === "PAYMENT"
                          ? "− "
                          : ""}
                      <Ltr>{personalMoney(v.amount, v.currency_code)}</Ltr>
                    </span>
                  </td>
                  {onPrint ? (
                    <td className="px-4 py-3 text-end">
                      <IconButton
                        size="sm"
                        variant="ghost"
                        tooltip
                        round
                        ariaLabel={isAr ? "طباعة السند" : "Print voucher"}
                        icon={<Printer className="size-3.5" />}
                        onClick={() => onPrint(v)}
                      />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
