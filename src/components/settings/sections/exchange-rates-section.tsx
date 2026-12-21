import { useMemo, useState } from "react";
import { ArrowRightLeft, Loader2, Plus, RefreshCw } from "lucide-react";
import { SettingsPanel } from "@/components/settings/settings-blocks";
import {
  useCreateExchangeRate,
  useCurrencies,
  useExchangeRates,
  useCurrencyAudit,
} from "@/hooks/use-currencies";
import { todayKey } from "@/lib/time/business-date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/ui/amount-input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/sonner";

interface ExchangeRatesSectionProps {
  canEdit: boolean;
  lang: string;
}

export function ExchangeRatesSection({ canEdit, lang }: ExchangeRatesSectionProps) {
  const isAr = lang === "ar";
  const { currencies, baseCurrency } = useCurrencies();
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const { rates, isLoading, error, refetch } = useExchangeRates({
    from: filterFrom || undefined,
    to: filterTo || undefined,
  });
  const { audit } = useCurrencyAudit(canEdit);

  const [from, setFrom] = useState("USD");
  const [to, setTo] = useState("");
  const [rate, setRate] = useState<number | null>(null);
  const [effectiveDate, setEffectiveDate] = useState(todayKey());
  const createRate = useCreateExchangeRate();

  const activeCurrencies = useMemo(() => currencies.filter((c) => c.is_active), [currencies]);

  const targetTo = to || baseCurrency;
  const isSamePair = from.trim().toUpperCase() === targetTo.trim().toUpperCase();

  const submit = async () => {
    const fromCode = from.trim().toUpperCase();
    const toCode = targetTo.trim().toUpperCase();
    const rateNum = rate ?? 0;
    if (!/^[A-Z]{3}$/.test(fromCode) || !/^[A-Z]{3}$/.test(toCode)) {
      toast.error(isAr ? "رمز العملة يجب أن يكون 3 أحرف" : "Currency code must be 3 letters");
      return;
    }
    if (fromCode === toCode) {
      toast.error(isAr ? "لا يمكن تعريف سعر لعملة مقابل نفسها" : "Currencies must differ");
      return;
    }
    if (!(rateNum > 0)) {
      toast.error(isAr ? "السعر يجب أن يكون أكبر من صفر" : "Rate must be greater than zero");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      toast.error(isAr ? "التاريخ غير صالح" : "Invalid date");
      return;
    }
    try {
      await createRate.mutateAsync({
        from_currency: fromCode,
        to_currency: toCode,
        rate: rateNum,
        effective_date: effectiveDate,
        source: "MANUAL",
      });
      toast.success(isAr ? "تمت إضافة سعر الصرف" : "Exchange rate added");
      setRate(null);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : isAr ? "تعذر الإضافة" : "Could not add rate",
      );
    }
  };

  return (
    <>
      {canEdit && (
        <SettingsPanel
          icon={<Plus />}
          title={isAr ? "إضافة سعر صرف جديد" : "Add a new exchange rate"}
          description={
            isAr
              ? "السجل التاريخي ملحق فقط — لا يُعدَّل السعر القديم، بل يُضاف سعر جديد بتاريخ."
              : "Rate history is append-only — old rates are never edited; add a new rate with a date."
          }
          className="mb-3"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1">
              <Label className="text-xs">{isAr ? "من عملة" : "From"}</Label>
              <select
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-[13px]"
              >
                {activeCurrencies.length === 0 && <option value={from}>{from}</option>}
                {activeCurrencies.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {isAr ? c.name_ar : c.name_en}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{isAr ? "إلى عملة" : "To"}</Label>
              <select
                value={targetTo}
                onChange={(e) => setTo(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-[13px]"
              >
                {activeCurrencies.length === 0 && <option value={targetTo}>{targetTo}</option>}
                {activeCurrencies.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {isAr ? c.name_ar : c.name_en}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{isAr ? "السعر" : "Rate"}</Label>
              <AmountInput value={rate} onValueChange={setRate} decimals={10} placeholder="2650" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{isAr ? "تاريخ السريان" : "Effective date"}</Label>
              <Input
                type="date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button
                className="h-9 w-full gap-1"
                disabled={createRate.isPending || isSamePair}
                onClick={submit}
              >
                {createRate.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
                {isAr ? "إضافة السعر" : "Add rate"}
              </Button>
            </div>
          </div>
        </SettingsPanel>
      )}

      <SettingsPanel
        icon={<ArrowRightLeft />}
        title={isAr ? "سجل أسعار الصرف" : "Exchange Rate History"}
        description={
          isAr
            ? "المعنى: 1 وحدة من العملة الأولى = السعر وحدة من العملة الثانية."
            : "Meaning: 1 unit of the first currency = rate units of the second."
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
      >
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Input
            value={filterFrom}
            onChange={(e) => setFilterFrom(e.target.value.toUpperCase())}
            placeholder={isAr ? "من (اختياري)" : "From (optional)"}
            className="h-8 w-24 text-[12.5px] font-mono"
            maxLength={3}
          />
          <Input
            value={filterTo}
            onChange={(e) => setFilterTo(e.target.value.toUpperCase())}
            placeholder={isAr ? "إلى (اختياري)" : "To (optional)"}
            className="h-8 w-24 text-[12.5px] font-mono"
            maxLength={3}
          />
        </div>

        {isLoading ? (
          <div className="flex items-center gap-2 px-3 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {isAr ? "جارٍ تحميل الأسعار…" : "Loading rates…"}
          </div>
        ) : error ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-3 text-sm text-destructive">
            {isAr ? "تعذر تحميل أسعار الصرف: " : "Could not load rates: "}
            {error.message}
          </div>
        ) : rates.length === 0 ? (
          <div className="px-3 py-6 text-center text-sm text-muted-foreground">
            {isAr ? "لا توجد أسعار صرف مسجّلة بعد." : "No exchange rates recorded yet."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse">
              <thead>
                <tr className="border-b border-border/60 text-[11.5px] text-muted-foreground">
                  <th className="px-3 py-2 text-start">{isAr ? "التاريخ" : "Date"}</th>
                  <th className="px-3 py-2 text-start">{isAr ? "من" : "From"}</th>
                  <th className="px-3 py-2 text-start">{isAr ? "إلى" : "To"}</th>
                  <th className="px-3 py-2 text-end">{isAr ? "السعر" : "Rate"}</th>
                  <th className="px-3 py-2 text-start">{isAr ? "المصدر" : "Source"}</th>
                  <th className="px-3 py-2 text-start">{isAr ? "المستخدم" : "Created by"}</th>
                </tr>
              </thead>
              <tbody>
                {rates.map((r) => (
                  <tr key={r.id} className="border-b border-border/40 text-[12.5px]">
                    <td className="px-3 py-2 font-mono">{r.effective_date}</td>
                    <td className="px-3 py-2 font-mono font-semibold">{r.from_currency}</td>
                    <td className="px-3 py-2 font-mono font-semibold">{r.to_currency}</td>
                    <td className="px-3 py-2 text-end font-mono">
                      {Number(r.rate).toLocaleString("en-US", { maximumFractionDigits: 10 })}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{r.source ?? "—"}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {r.created_by_name ?? r.created_by ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsPanel>

      {canEdit && (
        <SettingsPanel
          icon={<ArrowRightLeft />}
          title={isAr ? "سجل تدقيق تغييرات العملات" : "Currency change audit"}
          description={
            isAr
              ? "سجل غير قابل للتعديل يوضح من غيّر العملة أو أضاف سعرًا."
              : "Immutable audit trail for currency and rate changes."
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-border/60 text-muted-foreground">
                  <th className="px-3 py-2 text-start">{isAr ? "التاريخ" : "Date"}</th>
                  <th className="px-3 py-2 text-start">{isAr ? "الإجراء" : "Action"}</th>
                  <th className="px-3 py-2 text-start">{isAr ? "المستخدم" : "User"}</th>
                  <th className="px-3 py-2 text-start">{isAr ? "التفاصيل" : "Details"}</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((row) => (
                  <tr key={row.id} className="border-b border-border/40">
                    <td className="px-3 py-2 font-mono">{row.created_at}</td>
                    <td className="px-3 py-2">{row.action}</td>
                    <td className="px-3 py-2">{row.actor_name ?? "—"}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {JSON.stringify(row.payload)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SettingsPanel>
      )}
    </>
  );
}
