/**
 * لوحة إعدادات وشرح تقريري صحة المخزون (المنتهية والمنخفضة + الراكدة):
 * عتبات قابلة للتعديل تُحفظ في الرابط والتقرير المحفوظ، وشرح التعريفات والافتراضات،
 * ورابط للتقرير المرتبط بنفس الفلاتر، وأعلى الأصناف والمستودعات قيمةً مجمّدة.
 */
import { withCurrencySymbol } from "@/lib/format";
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeftRight, Info, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QuantityInput } from "@/components/ui/quantity-input";
import { Label } from "@/components/ui/label";

export interface HealthSettingSpec {
  key: string;
  label: string;
  placeholder?: string;
}

interface RankedValue {
  label: string;
  value: number;
}

interface InventoryHealthPanelProps {
  settings: HealthSettingSpec[];
  values: Record<string, number>;
  onApply: (params: Record<string, number>) => void;
  notes: string[];
  meta?: {
    asOf?: string;
    thresholds?: Record<string, number>;
    topItems?: RankedValue[];
    topWarehouses?: RankedValue[];
  };
  canViewCost: boolean;
  currencySymbol: string;
  related?: { reportId: string; label: string };
}

const fmt = (value: number) =>
  value.toLocaleString("ar-EG", { maximumFractionDigits: 2, minimumFractionDigits: 0 });

function toDraft(settings: HealthSettingSpec[], values: Record<string, number>) {
  return Object.fromEntries(
    settings.map((spec) => [spec.key, values[spec.key] != null ? String(values[spec.key]) : ""]),
  );
}

export function InventoryHealthPanel({
  settings,
  values,
  onApply,
  notes,
  meta,
  canViewCost,
  currencySymbol,
  related,
}: InventoryHealthPanelProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>(() => toDraft(settings, values));
  useEffect(() => setDraft(toDraft(settings, values)), [settings, values]);

  const apply = () => {
    const next: Record<string, number> = { ...values };
    for (const spec of settings) {
      const raw = (draft[spec.key] ?? "").trim();
      const num = Number(raw);
      if (raw === "" || !Number.isFinite(num) || num < 0) delete next[spec.key];
      else next[spec.key] = num;
    }
    onApply(next);
  };
  const reset = () => {
    const next = { ...values };
    for (const spec of settings) delete next[spec.key];
    onApply(next);
  };
  const customized = settings.some((spec) => values[spec.key] != null);
  const ranked =
    canViewCost && ((meta?.topItems?.length ?? 0) > 0 || (meta?.topWarehouses?.length ?? 0) > 0);

  return (
    <div className="mb-3 space-y-2 print:hidden" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={customized ? "default" : "outline"}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          <SlidersHorizontal className="ms-1 h-4 w-4" />
          إعدادات الاحتساب{customized ? " (معدّلة)" : ""}
        </Button>
        {related ? (
          <Button asChild size="sm" variant="outline">
            <Link
              to="/reports/inventory"
              search={(prev: Record<string, unknown>) => ({
                ...prev,
                report: related.reportId,
                status: undefined,
                rp: undefined,
              })}
            >
              <ArrowLeftRight className="ms-1 h-4 w-4" />
              {related.label}
            </Link>
          </Button>
        ) : null}
        {meta?.asOf ? (
          <span className="text-xs text-muted-foreground">تاريخ الاحتساب: {meta.asOf}</span>
        ) : null}
      </div>

      {open ? (
        <div className="rounded-md border bg-muted/30 p-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {settings.map((spec) => (
              <div key={spec.key} className="space-y-1">
                <Label htmlFor={`hs-${spec.key}`} className="text-xs">
                  {spec.label}
                </Label>
                <QuantityInput
                  id={`hs-${spec.key}`}
                  min={0}
                  decimals={0}
                  value={draft[spec.key] ? Number(draft[spec.key]) : null}
                  placeholder={spec.placeholder}
                  onValueChange={(value) =>
                    setDraft((current) => ({
                      ...current,
                      [spec.key]: value == null ? "" : String(value),
                    }))
                  }
                  onKeyDown={(e) => e.key === "Enter" && apply()}
                />
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Button type="button" size="sm" onClick={apply}>
              تطبيق
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={reset} disabled={!customized}>
              القيم الافتراضية
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            الحقل الفارغ يعني القيمة الافتراضية. الإعدادات تُحفظ في الرابط ومع التقرير المحفوظ.
          </p>
        </div>
      ) : null}

      <details className="rounded-md border px-3 py-2 text-sm">
        <summary className="flex cursor-pointer items-center gap-1 font-medium">
          <Info className="h-4 w-4" /> كيف يُحسب هذا التقرير
        </summary>
        <ul className="mt-2 list-disc space-y-1 pe-5 text-muted-foreground">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </details>

      {ranked ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            { title: "أعلى الأصناف قيمةً مجمّدة", items: meta?.topItems ?? [] },
            { title: "المستودعات حسب القيمة المجمّدة", items: meta?.topWarehouses ?? [] },
          ].map((box) =>
            box.items.length ? (
              <div key={box.title} className="rounded-md border p-3">
                <div className="mb-1 text-xs font-medium text-muted-foreground">{box.title}</div>
                <ol className="space-y-0.5 text-sm">
                  {box.items.map((item) => (
                    <li key={item.label} className="flex justify-between gap-2">
                      <span className="truncate">{item.label}</span>
                      <span className="tabular-nums">
                        {withCurrencySymbol(fmt(item.value), currencySymbol)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null,
          )}
        </div>
      ) : null}
    </div>
  );
}
