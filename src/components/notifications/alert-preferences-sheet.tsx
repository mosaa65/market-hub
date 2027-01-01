import { RotateCcw, SlidersHorizontal, ShieldAlert } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import {
  ALERT_CATEGORY_KEYS,
  type AlertCategoryKey,
  type AlertPreferences,
  clampAlertThresholds,
} from "@/lib/notifications/alert-preferences";

const CATEGORY_LABELS: Record<AlertCategoryKey, { ar: string; en: string; descAr: string; descEn: string }> = {
  stock: {
    ar: "نواقص المخزون",
    en: "Stock warnings",
    descAr: "الأرصدة السالبة، النفاد، وتحت حد الأمان",
    descEn: "Negative, out of stock, and low safety levels",
  },
  expiry: {
    ar: "صلاحية الدفعات",
    en: "Batch expiry",
    descAr: "الدفعات المنتهية أو القريبة من الانتهاء",
    descEn: "Expired and soon-to-expire batches",
  },
  stagnant: {
    ar: "الأصناف الراكدة",
    en: "Stagnant items",
    descAr: "الأصناف المتوفرة دون حركة لفترة طويلة",
    descEn: "In-stock items without movement beyond threshold",
  },
  debts: {
    ar: "الذمم والديون",
    en: "Debts & payables",
    descAr: "مستحقات العملاء والموردين وتجاوز حد الائتمان",
    descEn: "Customer receivables, credit limits, and supplier payables",
  },
  cash: {
    ar: "الصناديق والجلسات",
    en: "Cashboxes & sessions",
    descAr: "فروقات جرد جلسات الكاشير وانخفاض أرصدة الصناديق",
    descEn: "Cashier session variances and low/negative cashboxes",
  },
  audit: {
    ar: "تدقيق الفواتير",
    en: "Invoice audit",
    descAr: "التعديلات والإلغاءات الحساسة على الفواتير والمرتجعات",
    descEn: "Sensitive edits and cancellations on invoices and returns",
  },
  backup: {
    ar: "النسخ الاحتياطي",
    en: "Backups",
    descAr: "تأخر أو فشل عامل النسخ الاحتياطي المحلي",
    descEn: "Overdue or failed local backup worker alerts",
  },
};

const ROLE_LABELS: Record<string, { ar: string; en: string }> = {
  owner: { ar: "مالك", en: "Owner" },
  manager: { ar: "مدير", en: "Manager" },
  accountant: { ar: "محاسب", en: "Accountant" },
  cashier: { ar: "كاشير", en: "Cashier" },
  warehouse: { ar: "أمين مستودع", en: "Warehouse" },
};

export interface AlertPreferencesSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preferences: AlertPreferences;
  roles: readonly string[];
  isAr: boolean;
  onChange: (next: AlertPreferences) => void;
  onResetDefaults: () => void;
}

export function AlertPreferencesSheet({
  open,
  onOpenChange,
  preferences,
  roles,
  isAr,
  onChange,
  onResetDefaults,
}: AlertPreferencesSheetProps) {
  const roleNames = roles
    .map((r) => {
      const label = ROLE_LABELS[r.toLowerCase()];
      return label ? (isAr ? label.ar : label.en) : r;
    })
    .filter(Boolean);

  const toggleCategory = (key: AlertCategoryKey, checked: boolean) => {
    onChange({
      ...preferences,
      enabledCategories: {
        ...preferences.enabledCategories,
        [key]: checked,
      },
    });
  };

  const updateThreshold = (
    field: "batchWarningDays" | "stagnantDays" | "cashLowThreshold",
    raw: string,
  ) => {
    const next = clampAlertThresholds({
      batchWarningDays: field === "batchWarningDays" ? Number(raw) : preferences.batchWarningDays,
      stagnantDays: field === "stagnantDays" ? Number(raw) : preferences.stagnantDays,
      cashLowThreshold: field === "cashLowThreshold" ? Number(raw) : preferences.cashLowThreshold,
    });
    onChange({ ...preferences, ...next });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <button
          type="button"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border/80 bg-card px-3 text-xs font-semibold text-foreground shadow-xs hover:bg-surface-2 transition"
        >
          <SlidersHorizontal className="size-3.5 text-primary" />
          <span>{isAr ? "تخصيص" : "Customize"}</span>
        </button>
      </SheetTrigger>
      <SheetContent side={isAr ? "left" : "right"} className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader className="text-start">
          <SheetTitle className="flex items-center gap-2">
            <SlidersHorizontal className="size-4 text-primary" />
            <span>{isAr ? "تخصيص الإشعارات والعتبات" : "Alert Preferences"}</span>
          </SheetTitle>
          <SheetDescription>
            {isAr
              ? "اختر فئات التنبيهات التي تهم عملك واضبط العتبات المناسبة. تُحفظ الإعدادات لحسابك تلقائياً."
              : "Choose which alert categories to display and adjust thresholds. Saved automatically for your account."}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-5 space-y-5">
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-border/70 bg-surface-2/50 px-3.5 py-2.5">
            <div className="text-xs">
              <span className="text-muted-foreground">{isAr ? "دورك الحالي: " : "Your role: "}</span>
              <span className="font-bold text-foreground">
                {roleNames.length > 0
                  ? roleNames.join(isAr ? "، " : ", ")
                  : isAr
                    ? "افتراضي (الكل)"
                    : "Default (All)"}
              </span>
            </div>
            <button
              type="button"
              onClick={onResetDefaults}
              className="inline-flex items-center gap-1 rounded-xl border border-border/80 bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-surface-2 transition"
            >
              <RotateCcw className="size-3" />
              <span>{isAr ? "افتراضي الدور" : "Role default"}</span>
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/25 bg-rose-500/5 px-3.5 py-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <div>
                <div className="text-xs font-bold text-foreground">
                  {isAr ? "التنبيهات الحرجة فقط" : "Critical alerts only"}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {isAr
                    ? "إخفاء التنبيهات التحذيرية والمعلوماتية والتركيز على العاجل فقط"
                    : "Hide warning and info items to focus solely on urgent alerts"}
                </p>
              </div>
            </div>
            <Switch
              checked={preferences.onlyCritical}
              onCheckedChange={(checked) => onChange({ ...preferences, onlyCritical: checked })}
            />
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-bold text-muted-foreground">
              {isAr ? "فئات التنبيهات المعروضة" : "Visible alert categories"}
            </h3>
            <div className="divide-y divide-border/60 rounded-2xl border border-border/80 bg-card">
              {ALERT_CATEGORY_KEYS.map((key) => {
                const info = CATEGORY_LABELS[key];
                return (
                  <div key={key} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-foreground">
                        {isAr ? info.ar : info.en}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {isAr ? info.descAr : info.descEn}
                      </p>
                    </div>
                    <Switch
                      checked={preferences.enabledCategories[key]}
                      onCheckedChange={(checked) => toggleCategory(key, checked)}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-bold text-muted-foreground">
              {isAr ? "عتبات التنبيه الذكية" : "Smart alert thresholds"}
            </h3>
            <div className="grid gap-3 rounded-2xl border border-border/80 bg-card p-3.5">
              <label className="flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold text-foreground">
                  {isAr ? "أيام التنبيه قبل انتهاء الصلاحية" : "Expiry warning days"}
                </span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={preferences.batchWarningDays}
                  onChange={(e) => updateThreshold("batchWarningDays", e.target.value)}
                  className="h-8 w-24 rounded-xl border border-border/80 bg-surface-2/60 px-2.5 text-center font-mono text-xs font-bold text-foreground focus:border-primary focus:outline-none"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold text-foreground">
                  {isAr ? "أيام عدم الحركة لاعتبار الصنف راكداً" : "Stagnant item days"}
                </span>
                <input
                  type="number"
                  min={7}
                  max={365}
                  value={preferences.stagnantDays}
                  onChange={(e) => updateThreshold("stagnantDays", e.target.value)}
                  className="h-8 w-24 rounded-xl border border-border/80 bg-surface-2/60 px-2.5 text-center font-mono text-xs font-bold text-foreground focus:border-primary focus:outline-none"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold text-foreground">
                  {isAr ? "حد التنبيه لانخفاض رصيد الصندوق" : "Low cashbox balance limit"}
                </span>
                <input
                  type="number"
                  min={0}
                  step="50"
                  value={preferences.cashLowThreshold}
                  onChange={(e) => updateThreshold("cashLowThreshold", e.target.value)}
                  className="h-8 w-24 rounded-xl border border-border/80 bg-surface-2/60 px-2.5 text-center font-mono text-xs font-bold text-foreground focus:border-primary focus:outline-none"
                />
              </label>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
