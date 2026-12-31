import { withCurrencySymbol } from "@/lib/format";
import * as React from "react";
import { CalendarDays, History, Loader2, Save, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useCreateExchangeRate, type CurrencyRow } from "@/hooks/use-currencies";
import { AmountInput } from "@/components/ui/amount-input";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { CurrencyFlag } from "@/components/currency/currency-flag";
import { toSystemDigits } from "@/lib/format-preferences";
import { formatFxRate } from "@/lib/currency/format-rate";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";

/**
 * محرر سريع لسعر صرف اليوم داخل قائمة العملات.
 *
 * يلتزم بقواعد سجل الأسعار نفسها في الإعدادات:
 * - يُضاف سعر جديد بتاريخ اليوم (سجل ملحق فقط، لا يُعدَّل القديم).
 * - الزوج دائمًا: العملة الأجنبية ← العملة الأساسية.
 * - سعر واحد لكل زوج في اليوم؛ إن سُجّل سعر اليوم فالتصحيح من شاشة أسعار الصرف.
 * - الصلاحية (المالك/المدير) والتحقق النهائي في الخادم.
 */
export function CurrencyRateQuickEditor({
  currency,
  baseCurrency,
  onDone,
  onCancel,
}: {
  currency: CurrencyRow;
  baseCurrency: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const qc = useQueryClient();
  const createRate = useCreateExchangeRate();
  const today = todayKey();
  const hasTodayRate = currency.last_rate_date === today && Number(currency.last_rate) > 0;
  const [rate, setRate] = React.useState<number | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (!hasTodayRate) window.setTimeout(() => inputRef.current?.focus(), 40);
  }, [hasTodayRate]);

  const lastRate = Number(currency.last_rate);
  const change =
    rate && lastRate > 0 ? Math.round(((rate - lastRate) / lastRate) * 10000) / 100 : null;

  const submit = async () => {
    if (!(rate && rate > 0)) {
      toast.error("أدخل سعر صرف أكبر من صفر");
      inputRef.current?.focus();
      return;
    }
    try {
      await createRate.mutateAsync({
        from_currency: currency.code,
        to_currency: baseCurrency,
        rate,
        effective_date: today,
        source: "MANUAL",
      });
      // يحدّث السعر الفعّال في الفواتير والسندات المفتوحة فورًا.
      await qc.invalidateQueries({ queryKey: ["currency"] });
      toast.success(
        `تم تسجيل سعر اليوم: 1 ${currency.code} = ${withCurrencySymbol(formatFxRate(rate), baseCurrency)}`,
      );
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر حفظ سعر الصرف");
    }
  };

  return (
    <div
      className="border-t border-border/70 bg-gradient-to-b from-primary/[0.05] to-transparent px-3 pb-3 pt-2.5"
      onKeyDown={(event) => {
        // لا تصل أسهم/Enter إلى قائمة الأوامر خلف المحرر.
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <div className="mb-2 flex items-center gap-2">
        <CurrencyFlag code={currency.code} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-black text-foreground">
            سعر صرف اليوم — {currency.name_ar}
          </p>
          <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <CalendarDays className="size-3" />
            <span className="font-mono tabular-nums [unicode-bidi:isolate]">
              {toSystemDigits(today)}
            </span>
            <span>· يُضاف للسجل ولا يُغيّر الأسعار السابقة</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label="إغلاق محرر السعر"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {hasTodayRate ? (
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] px-3 py-2 text-[11px] text-emerald-800 dark:text-emerald-200">
          <p className="font-bold">
            سعر اليوم مسجّل: 1 {currency.code} ={" "}
            <span className="font-mono tabular-nums [unicode-bidi:isolate]">
              {withCurrencySymbol(formatFxRate(lastRate), baseCurrency)}
            </span>
          </p>
          <p className="mt-0.5 text-[10px] opacity-80">
            يُسجَّل سعر واحد لكل يوم. لتصحيحه افتح الإعدادات ← العملات وأسعار الصرف.
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <span className="shrink-0 rounded-lg bg-muted px-2 py-1.5 font-mono text-[11px] font-black text-foreground/80">
              1 {currency.code} =
            </span>
            <AmountInput
              ref={inputRef}
              value={rate}
              onValueChange={setRate}
              decimals={6}
              min={0}
              showInWords={false}
              currencySymbol={baseCurrency}
              placeholder={lastRate > 0 ? String(lastRate) : "0"}
              aria-label={`سعر 1 ${currency.code} بالعملة ${baseCurrency}`}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submit();
                }
              }}
              containerClassName="min-w-0 flex-1"
              className="h-9 rounded-xl text-sm font-black"
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1 truncate">
              <History className="size-3 shrink-0" />
              {lastRate > 0 ? (
                <>
                  آخر سعر{" "}
                  <span className="font-mono tabular-nums [unicode-bidi:isolate]">
                    {formatFxRate(lastRate)}
                  </span>
                  {currency.last_rate_date && (
                    <span className="font-mono tabular-nums [unicode-bidi:isolate]">
                      · {toSystemDigits(currency.last_rate_date)}
                    </span>
                  )}
                </>
              ) : (
                "لا يوجد سعر سابق لهذه العملة"
              )}
            </span>
            {change !== null && change !== 0 && (
              <span
                className={cn(
                  "shrink-0 rounded-md px-1.5 py-0.5 font-mono font-bold tabular-nums [unicode-bidi:isolate]",
                  change > 0
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
                )}
              >
                {change > 0 ? "+" : ""}
                {toSystemDigits(change)}%
              </span>
            )}
          </div>
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              size="sm"
              className="h-8 flex-1 gap-1.5 rounded-xl text-xs font-bold"
              disabled={createRate.isPending || !(rate && rate > 0)}
              onClick={() => void submit()}
            >
              {createRate.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Save className="size-3.5" />
              )}
              حفظ سعر اليوم
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 rounded-xl text-xs"
              onClick={onCancel}
            >
              إلغاء
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
