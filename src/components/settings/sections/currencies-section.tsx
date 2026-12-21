import { useState } from "react";
import { Coins, Loader2, RefreshCw, Save, Star } from "lucide-react";
import { SettingsPanel } from "@/components/settings/settings-blocks";
import { useCurrencies, useUpdateCurrency, type CurrencyRow } from "@/hooks/use-currencies";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { toast } from "@/components/ui/sonner";

interface CurrenciesSectionProps {
  canEdit: boolean;
  lang: string;
}

function CurrencyEditor({
  row,
  baseCurrency,
  canEdit,
  isAr,
}: {
  row: CurrencyRow;
  baseCurrency: string;
  canEdit: boolean;
  isAr: boolean;
}) {
  const update = useUpdateCurrency();
  const [nameAr, setNameAr] = useState(row.name_ar);
  const [symbol, setSymbol] = useState(row.symbol);
  const [decimals, setDecimals] = useState<number | null>(row.decimal_places);
  const [active, setActive] = useState(row.is_active);

  const isBase = row.code === baseCurrency;
  const dirty =
    nameAr.trim() !== row.name_ar ||
    symbol.trim() !== row.symbol ||
    (decimals ?? -1) !== row.decimal_places ||
    active !== row.is_active;

  const save = async () => {
    const decimalsNum = decimals ?? 0;
    if (!Number.isInteger(decimalsNum) || decimalsNum < 0 || decimalsNum > 6) {
      toast.error(isAr ? "عدد الكسور العشرية يجب أن يكون بين 0 و6" : "Decimal places must be 0–6");
      return;
    }
    if (!nameAr.trim()) {
      toast.error(isAr ? "الاسم مطلوب" : "Name is required");
      return;
    }
    try {
      await update.mutateAsync({
        code: row.code,
        name_ar: nameAr.trim(),
        symbol: symbol.trim(),
        decimal_places: decimalsNum,
        is_active: active,
      });
      toast.success(isAr ? "تم تحديث العملة" : "Currency updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : isAr ? "تعذر التحديث" : "Update failed");
    }
  };

  return (
    <tr className="border-b border-border/40 text-[12.5px]">
      <td className="px-3 py-2 font-mono font-semibold">
        {row.code}
        {isBase && (
          <span className="ms-1.5 inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            <Star className="size-3" />
            {isAr ? "أساسية" : "base"}
          </span>
        )}
      </td>
      <td className="px-3 py-2">
        {canEdit ? (
          <Input
            value={nameAr}
            onChange={(e) => setNameAr(e.target.value)}
            className="h-8 w-40 text-[12.5px]"
            aria-label={isAr ? "اسم العملة" : "Currency name"}
          />
        ) : (
          <span>{isAr ? row.name_ar : row.name_en}</span>
        )}
      </td>
      <td className="px-3 py-2">
        {canEdit ? (
          <Input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="h-8 w-16 text-center text-[12.5px]"
            aria-label={isAr ? "رمز العرض" : "Display symbol"}
          />
        ) : (
          <span>{row.symbol}</span>
        )}
      </td>
      <td className="px-3 py-2">
        {canEdit ? (
          <QuantityInput
            value={decimals}
            onValueChange={setDecimals}
            decimals={0}
            min={0}
            max={6}
            className="h-8 w-16 text-center text-[12.5px]"
            aria-label={isAr ? "الكسور العشرية" : "Decimal places"}
          />
        ) : (
          <span>{row.decimal_places}</span>
        )}
      </td>
      <td className="px-3 py-2 text-center">
        {canEdit ? (
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            aria-label={isAr ? "نشطة" : "Active"}
          />
        ) : (
          <span>{row.is_active ? "✓" : "—"}</span>
        )}
      </td>
      <td className="px-3 py-2 text-end font-mono">
        {row.last_rate != null ? row.last_rate.toLocaleString("en-US") : "—"}
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">{row.last_rate_date ?? "—"}</td>
      <td className="px-3 py-2">
        {canEdit ? (
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1"
            disabled={!dirty || update.isPending}
            onClick={save}
          >
            {update.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Save className="size-3.5" />
            )}
            {isAr ? "حفظ" : "Save"}
          </Button>
        ) : null}
      </td>
    </tr>
  );
}

export function CurrenciesSection({ canEdit, lang }: CurrenciesSectionProps) {
  const isAr = lang === "ar";
  const { currencies, baseCurrency, isLoading, error, refetch } = useCurrencies();

  return (
    <SettingsPanel
      icon={<Coins />}
      title={isAr ? "العملات" : "Currencies"}
      description={
        isAr
          ? "كتالوج العملات: الرمز ورمز العرض والكسور العشرية والتفعيل، والعملة الأساسية للمنشأة."
          : "Currency catalogue: ISO code, symbol, decimals, activation, and the company base currency."
      }
      meta={
        <Button
          size="sm"
          variant="ghost"
          className="h-8 gap-1"
          onClick={() => void refetch()}
          aria-label={isAr ? "تحديث" : "Refresh"}
        >
          <RefreshCw className="size-3.5" />
        </Button>
      }
      className="mb-3"
    >
      <div className="mb-2 flex items-center gap-2 rounded-lg bg-primary/5 px-3 py-2 text-[12.5px]">
        <Star className="size-4 text-primary" />
        <span>
          {isAr ? "العملة الأساسية للمنشأة:" : "Company base currency:"}{" "}
          <strong className="font-mono">{baseCurrency}</strong>
        </span>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 px-3 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {isAr ? "جارٍ تحميل العملات…" : "Loading currencies…"}
        </div>
      ) : error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-3 text-sm text-destructive">
          {isAr ? "تعذر تحميل العملات: " : "Could not load currencies: "}
          {error.message}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-start">
            <thead>
              <tr className="border-b border-border/60 text-[11.5px] text-muted-foreground">
                <th className="px-3 py-2 text-start">{isAr ? "الرمز" : "ISO"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "الاسم" : "Name"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "الرمز" : "Symbol"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "الكسور" : "Decimals"}</th>
                <th className="px-3 py-2 text-center">{isAr ? "نشطة" : "Active"}</th>
                <th className="px-3 py-2 text-end">
                  {isAr ? `آخر سعر (مقابل ${baseCurrency})` : `Last rate (vs ${baseCurrency})`}
                </th>
                <th className="px-3 py-2 text-start">{isAr ? "تاريخ" : "Date"}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {currencies.map((row) => (
                <CurrencyEditor
                  key={row.code}
                  row={row}
                  baseCurrency={baseCurrency}
                  canEdit={canEdit}
                  isAr={isAr}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsPanel>
  );
}
