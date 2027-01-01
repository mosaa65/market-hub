/**
 * لوحة تفاصيل التنبيه: شرح السبب، مقياس المخزون، الإجراء المقترح وكل
 * الأفعال (فتح، واتساب، قراءة، تأجيل). تظهر عمودًا ثالثًا على الشاشات
 * العريضة وفي نافذة سفلية على الجوال. بدون تحديد تعرض «ملخص القناة».
 */
import { memo } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  BellOff,
  Check,
  Clock,
  Lightbulb,
  PackageSearch,
  RotateCcw,
  ShoppingCart,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { num } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import type { AlertItem, NotificationChannel } from "@/lib/notifications/notification-model";
import type { SnoozePreset } from "@/lib/notifications/alert-state";
import type { StockSignalCounts } from "@/lib/notifications/stock-signals";
import { CHANNEL_META, KIND_META, SEVERITY_META, SNOOZE_OPTIONS, TONE } from "./notification-meta";
import { StockGauge } from "./stock-gauge";

function adviceFor(alert: AlertItem, isAr: boolean): string {
  const q = alert.quantity ?? 0;
  const min = alert.minStock ?? 0;
  switch (alert.kind) {
    case "negative":
      return isAr
        ? `اشترِ ${num(Math.abs(q) + min)} على الأقل لتسوية الرصيد السالب والعودة إلى حد الأمان.`
        : `Buy at least ${Math.abs(q) + min} to settle the negative balance and reach the safety level.`;
    case "out":
      return isAr
        ? min > 0
          ? `أعد التزويد بكمية لا تقل عن ${num(min)} لتجنب فقد المبيعات.`
          : "حدّد حد أمان لهذا الصنف ليُنبهك قبل النفاد مستقبلًا."
        : min > 0
          ? `Restock at least ${min} units to avoid lost sales.`
          : "Set a safety level so you are warned before it runs out.";
    case "low":
      return isAr
        ? `المقترح: شراء ${num(Math.max(0, min * 2 - q))} لتغطية ضعف حد الأمان.`
        : `Suggested: buy ${Math.max(0, min * 2 - q)} to cover twice the safety level.`;
    case "expiry":
      return isAr
        ? "قدّم هذه الدفعة في البيع (FEFO) أو اعرضها بخصم قبل انتهاء الصلاحية."
        : "Sell this batch first (FEFO) or discount it before it expires.";
    case "stagnant":
      return isAr
        ? "راجع سعر الصنف أو اعرضه في عرض ترويجي لتحرير رأس المال المجمّد."
        : "Review pricing or promote it to free up tied capital.";
    case "debt_c":
      return alert.overLimit
        ? isAr
          ? "أوقف البيع الآجل لهذا العميل حتى يسدد جزءًا من الرصيد، وأرسل له تذكيرًا."
          : "Pause credit sales until part of the balance is paid; send a reminder."
        : isAr
          ? "أرسل تذكيرًا ودّيًا أو سجّل موعد سداد متفق عليه."
          : "Send a friendly reminder or record an agreed due date.";
    case "debt_s":
      return isAr
        ? "جدول دفعة للمورد للحفاظ على شروط الشراء."
        : "Schedule a payment to keep good purchase terms.";
    case "cash_variance":
      return isAr
        ? "راجع جلسة الكاشير وطابق الجرد مع الحركات."
        : "Review the cashier session and reconcile counts.";
    case "cash_low":
      return isAr
        ? "موّل الصندوق بتحويل من الخزينة قبل بداية الوردية."
        : "Fund the cashbox from treasury before the shift.";
    case "invoice_audit":
      return isAr
        ? "تحقق من سبب الإلغاء أو التعديل ومن صلاحيات المستخدم."
        : "Verify the reason and the user's permissions.";
    case "backup_due":
      return isAr
        ? "افتح مركز النسخ الاحتياطي وتأكد من نجاح نسخة حديثة."
        : "Open the backup center and confirm a recent backup.";
  }
}

export interface AlertInspectorProps {
  isAr: boolean;
  alert: AlertItem | null;
  read: boolean;
  snoozedUntilLabel: string | null;
  onToggleRead: (id: string) => void;
  onSnooze: (id: string, preset: SnoozePreset, label: string) => void;
  onUnsnooze: (id: string) => void;
  onWhatsApp: (alert: AlertItem) => void;
  /** ملخص القناة عند عدم تحديد تنبيه. */
  channel: NotificationChannel;
  topAlerts: AlertItem[];
  onPick: (id: string) => void;
  stockCounts: StockSignalCounts | null;
  stockLimit: number;
  className?: string;
}

export const AlertInspector = memo(function AlertInspector(props: AlertInspectorProps) {
  const { isAr, alert, className } = props;
  return (
    <aside
      className={cn(
        "min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm",
        className,
      )}
    >
      {alert ? <Detail {...props} alert={alert} /> : <ChannelSummary {...props} />}
      <span className="sr-only">{isAr ? "لوحة التفاصيل" : "Details panel"}</span>
    </aside>
  );
});

export function Detail({
  isAr,
  alert,
  read,
  snoozedUntilLabel,
  onToggleRead,
  onSnooze,
  onUnsnooze,
  onWhatsApp,
}: AlertInspectorProps & { alert: AlertItem }) {
  const kind = KIND_META[alert.kind];
  const t = TONE[kind.tone];
  const sev = SEVERITY_META[alert.severity];
  const Icon = kind.icon;
  const isStock = alert.kind === "low" || alert.kind === "out" || alert.kind === "negative";
  const isBackup = alert.kind === "backup_due";

  return (
    <div className="flex flex-col">
      <div className={cn("relative px-4 pb-4 pt-5", t.soft)}>
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "grid size-12 shrink-0 place-items-center rounded-2xl [&_svg]:size-6",
              t.icon,
            )}
          >
            <Icon aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-semibold", t.chip)}>
                {isAr ? kind.ar : kind.en}
              </span>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                  TONE[sev.tone].chip,
                )}
              >
                <span className={cn("size-1.5 rounded-full", TONE[sev.tone].dot)} />
                {isAr ? sev.ar : sev.en}
              </span>
            </div>
            <h3 className="mt-1.5 break-words text-base font-bold leading-6 text-foreground">
              {alert.title}
            </h3>
            {alert.sku ? (
              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground" dir="ltr">
                {alert.sku}
              </div>
            ) : null}
          </div>
        </div>
        {alert.meta ? (
          <div className="mt-4 rounded-xl border border-border/60 bg-card/80 px-3 py-2.5 text-center">
            <div className="text-[10.5px] text-muted-foreground">{isAr ? "القيمة" : "Value"}</div>
            <div className="mt-0.5 text-xl font-black tabular-nums text-foreground">
              {toSystemDigits(alert.meta)}
            </div>
          </div>
        ) : null}
      </div>

      <div className="space-y-4 p-4">
        <p className="text-[13px] leading-6 text-foreground/90">{toSystemDigits(alert.sub)}</p>

        {isStock && typeof alert.quantity === "number" ? (
          <div className="rounded-xl border border-border/60 p-3">
            <div className="mb-2 text-[11px] font-semibold text-muted-foreground">
              {isAr ? "مستوى المخزون" : "Stock level"}
            </div>
            <StockGauge
              size="lg"
              quantity={alert.quantity}
              minStock={alert.minStock ?? 0}
              isAr={isAr}
            />
          </div>
        ) : null}

        <div className="flex gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-3">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
              {isAr ? "الإجراء المقترح" : "Suggested action"}
            </div>
            <p className="mt-0.5 text-[12px] leading-5 text-foreground/85">
              {toSystemDigits(adviceFor(alert, isAr))}
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-2 text-[11.5px]">
          {alert.date ? (
            <div className="rounded-lg bg-muted/40 px-2.5 py-2">
              <dt className="text-muted-foreground">{isAr ? "آخر نشاط" : "Last activity"}</dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-foreground" dir="ltr">
                {toSystemDigits(alert.date)}
              </dd>
            </div>
          ) : null}
          <div className="rounded-lg bg-muted/40 px-2.5 py-2">
            <dt className="text-muted-foreground">{isAr ? "الحالة" : "Status"}</dt>
            <dd className="mt-0.5 font-semibold text-foreground">
              {snoozedUntilLabel
                ? `${isAr ? "مؤجّل حتى" : "Snoozed until"} ${toSystemDigits(snoozedUntilLabel)}`
                : read
                  ? isAr
                    ? "مقروء"
                    : "Read"
                  : isAr
                    ? "جديد"
                    : "Unread"}
            </dd>
          </div>
        </dl>

        <div className="flex flex-col gap-2">
          <Link
            to={alert.actionUrl}
            search={isBackup ? { section: "backup" } : alert.actionSearch}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90"
          >
            {alert.actionUrl === "/purchase-invoice" ? <ShoppingCart className="size-4" /> : null}
            {alert.actionLabel}
            <ArrowUpRight className="size-4 rtl:-scale-x-100" />
          </Link>
          {isStock && alert.actionUrl !== "/inventory" ? (
            <Link
              to="/inventory"
              search={{ productId: alert.productId }}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/70 px-3 text-xs font-semibold text-foreground transition hover:bg-muted"
            >
              <PackageSearch className="size-3.5" />
              {isAr ? "فتح المخزون" : "Open inventory"}
            </Link>
          ) : null}
          {alert.kind === "debt_c" && alert.customerPhone ? (
            <button
              type="button"
              onClick={() => onWhatsApp(alert)}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/10 dark:text-emerald-300"
            >
              <WhatsAppIcon className="size-4" />
              {isAr ? "إرسال تذكير واتساب" : "Send WhatsApp reminder"}
            </button>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onToggleRead(alert.id)}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/70 px-3 text-xs font-semibold text-foreground transition hover:bg-muted"
            >
              <Check className="size-3.5" />
              {read ? (isAr ? "غير مقروء" : "Unread") : isAr ? "مقروء" : "Read"}
            </button>
            {snoozedUntilLabel ? (
              <button
                type="button"
                onClick={() => onUnsnooze(alert.id)}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/70 px-3 text-xs font-semibold text-foreground transition hover:bg-muted"
              >
                <RotateCcw className="size-3.5" />
                {isAr ? "إلغاء التأجيل" : "Unsnooze"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  onSnooze(alert.id, "24h", isAr ? SNOOZE_OPTIONS[0].ar : SNOOZE_OPTIONS[0].en)
                }
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border/70 px-3 text-xs font-semibold text-foreground transition hover:bg-muted"
              >
                <BellOff className="size-3.5" />
                {isAr ? "تأجيل يوم" : "Snooze 1 day"}
              </button>
            )}
          </div>
          {!snoozedUntilLabel ? (
            <div className="flex items-center justify-center gap-1 text-[11px] text-muted-foreground">
              <Clock className="size-3" />
              {SNOOZE_OPTIONS.slice(1).map((o) => (
                <button
                  key={o.preset}
                  type="button"
                  onClick={() => onSnooze(alert.id, o.preset, isAr ? o.ar : o.en)}
                  className="rounded-md px-1.5 py-0.5 font-medium hover:bg-muted hover:text-foreground"
                >
                  {isAr ? o.ar : o.en}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ChannelSummary({
  isAr,
  channel,
  topAlerts,
  onPick,
  stockCounts,
  stockLimit,
}: AlertInspectorProps) {
  const meta = CHANNEL_META[channel];
  const t = TONE[meta.tone];
  const Icon = meta.icon;
  const truncatedStock =
    stockCounts &&
    (stockCounts.negative > stockLimit ||
      stockCounts.out > stockLimit ||
      stockCounts.low > stockLimit ||
      stockCounts.stagnant > stockLimit);
  return (
    <div className="flex flex-col">
      <div className={cn("flex items-center gap-3 px-4 py-4", t.soft)}>
        <span className={cn("grid size-11 place-items-center rounded-2xl [&_svg]:size-5", t.icon)}>
          <Icon aria-hidden />
        </span>
        <div className="min-w-0">
          <div className="text-sm font-bold text-foreground">{isAr ? meta.ar : meta.en}</div>
          <div className="text-[11.5px] text-muted-foreground">
            {isAr ? meta.hintAr : meta.hintEn}
          </div>
        </div>
      </div>
      <div className="space-y-4 p-4">
        {stockCounts &&
        (channel === "all" ||
          channel === "stock" ||
          channel === "stagnant" ||
          channel === "danger") ? (
          <div>
            <div className="mb-2 text-[11px] font-bold text-muted-foreground">
              {isAr ? "المخزون في قاعدة البيانات" : "Inventory in database"}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <CountTile
                tone="rose"
                label={isAr ? "رصيد سالب" : "Negative"}
                value={stockCounts.negative}
              />
              <CountTile tone="orange" label={isAr ? "نفاد" : "Out"} value={stockCounts.out} />
              <CountTile tone="amber" label={isAr ? "تحت الحد" : "Low"} value={stockCounts.low} />
              <CountTile
                tone="slate"
                label={isAr ? "راكد" : "Stagnant"}
                value={stockCounts.stagnant}
              />
            </div>
            {truncatedStock ? (
              <p className="mt-2 rounded-lg bg-muted/50 px-2.5 py-2 text-[11px] leading-5 text-muted-foreground">
                {isAr
                  ? `لخفة الصفحة يُعرض أهم ${num(stockLimit)} صنف لكل نوع (الأشد نقصًا أولًا). القائمة الكاملة في شاشة المخزون.`
                  : `For speed, the top ${stockLimit} items per type are shown (most critical first). The full list is in Inventory.`}
              </p>
            ) : null}
          </div>
        ) : null}

        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground">
            <Sparkles className="size-3.5" />
            {isAr ? "ابدأ بهذه" : "Start with these"}
          </div>
          {topAlerts.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/70 px-3 py-6 text-center text-[12px] text-muted-foreground">
              {isAr
                ? "لا توجد تنبيهات عاجلة في هذه القناة 🎉"
                : "No urgent alerts in this channel 🎉"}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {topAlerts.map((a) => {
                const k = KIND_META[a.kind];
                const KIcon = k.icon;
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => onPick(a.id)}
                      className="flex w-full items-center gap-2.5 rounded-xl border border-border/60 px-2.5 py-2 text-start transition hover:border-primary/30 hover:bg-primary/[0.04]"
                    >
                      <span
                        className={cn(
                          "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
                          TONE[k.tone].icon,
                        )}
                      >
                        <KIcon aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-semibold text-foreground">
                          {a.title}
                        </span>
                        <span className="block truncate text-[10.5px] text-muted-foreground">
                          {isAr ? k.ar : k.en}
                        </span>
                      </span>
                      {a.meta ? (
                        <span className="shrink-0 text-[11px] font-bold tabular-nums text-foreground">
                          {toSystemDigits(a.meta)}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function CountTile({
  tone,
  label,
  value,
}: {
  tone: keyof typeof TONE;
  label: string;
  value: number;
}) {
  const t = TONE[tone];
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border/60 px-2.5 py-2">
      <span className={cn("size-2 rounded-full", t.dot)} />
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">{label}</span>
      <span className="text-sm font-bold tabular-nums text-foreground">
        {toSystemDigits(num(value))}
      </span>
    </div>
  );
}
