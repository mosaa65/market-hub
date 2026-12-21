import { useState } from "react";
import { Coins, Loader2, RefreshCw, Save, Star } from "lucide-react";
import { SettingsPanel } from "@/components/settings/settings-blocks";
import {
  useCurrencies,
  useUpdateCurrency,
  useCreateCurrency,
  useSetBaseCurrency,
  type CurrencyRow,
} from "@/hooks/use-currencies";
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
  const createCurrency = useCreateCurrency();
  const setBaseCurrency = useSetBaseCurrency();
  const [newCurrency, setNewCurrency] = useState({
    code: "",
    name_ar: "",
    name_en: "",
    symbol: "",
    decimal_places: 2,
  });

  const submitNewCurrency = async () => {
    const code = newCurrency.code.trim().toUpperCase();
    if (
      !/^[A-Z]{3}$/.test(code) ||
      !newCurrency.name_ar.trim() ||
      !newCurrency.name_en.trim() ||
      !newCurrency.symbol.trim()
    ) {
      toast.error(
        isAr ? "أكمل رمز العملة والاسم والرمز" : "Complete the currency code, names, and symbol",
      );
      return;
    }
    try {
      await createCurrency.mutateAsync({
        ...newCurrency,
        code,
        name_ar: newCurrency.name_ar.trim(),
        name_en: newCurrency.name_en.trim(),
        symbol: newCurrency.symbol.trim(),
      });
      setNewCurrency({ code: "", name_ar: "", name_en: "", symbol: "", decimal_places: 2 });
      toast.success(isAr ? "تمت إضافة العملة" : "Currency added");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : isAr ? "تعذر إضافة العملة" : "Could not add currency",
      );
    }
  };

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

      {canEdit && (
        <div className="mb-3 grid grid-cols-1 gap-2 rounded-xl border border-border/60 bg-muted/20 p-3 sm:grid-cols-2 lg:grid-cols-6">
          <Input
            placeholder="ISO"
            maxLength={3}
            value={newCurrency.code}
            onChange={(e) => setNewCurrency((v) => ({ ...v, code: e.target.value.toUpperCase() }))}
          />
          <Input
            placeholder={isAr ? "الاسم العربي" : "Arabic name"}
            value={newCurrency.name_ar}
            onChange={(e) => setNewCurrency((v) => ({ ...v, name_ar: e.target.value }))}
          />
          <Input
            placeholder={isAr ? "الاسم الإنجليزي" : "English name"}
            value={newCurrency.name_en}
            onChange={(e) => setNewCurrency((v) => ({ ...v, name_en: e.target.value }))}
          />
          <Input
            placeholder={isAr ? "الرمز" : "Symbol"}
            value={newCurrency.symbol}
            onChange={(e) => setNewCurrency((v) => ({ ...v, symbol: e.target.value }))}
          />
          <QuantityInput
            value={newCurrency.decimal_places}
            onValueChange={(value) => setNewCurrency((v) => ({ ...v, decimal_places: value ?? 2 }))}
            decimals={0}
            min={0}
            max={6}
          />
          <Button onClick={() => void submitNewCurrency()} disabled={createCurrency.isPending}>
            {isAr ? "إضافة عملة" : "Add currency"}
          </Button>
        </div>
      )}

      {canEdit && currencies.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border/60 px-3 py-2 text-sm">
          <span className="font-semibold">
            {isAr ? "تغيير العملة الأساسية:" : "Change base currency:"}
          </span>
          <select
            value={baseCurrency}
            onChange={(e) =>
              void setBaseCurrency
                .mutateAsync(e.target.value)
                .then(() =>
                  toast.success(isAr ? "تم تغيير العملة الأساسية" : "Base currency changed"),
                )
                .catch((err) => toast.error(err instanceof Error ? err.message : "Update failed"))
            }
            disabled={setBaseCurrency.isPending}
            className="h-9 rounded-md border border-border bg-background px-2 font-mono"
          >
            {currencies
              .filter((c) => c.is_active)
              .map((currency) => (
                <option key={currency.code} value={currency.code}>
                  {currency.code}
                </option>
              ))}
          </select>
          <span className="text-xs text-muted-foreground">
            {isAr ? "يؤثر على العمليات الجديدة فقط" : "Affects new operations only"}
          </span>
        </div>
      )}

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
