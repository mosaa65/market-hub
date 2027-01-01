/**
 * صف تنبيه واحد في خط الإشعارات. مكوّن `memo` حتى لا يُعاد رسم مئات الصفوف
 * عند تحديد صف أو تغيير حالة قراءة تنبيه آخر، و`content-visibility` يؤجل
 * رسم الصفوف خارج الشاشة.
 */
import { memo } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  BellOff,
  Check,
  CheckSquare,
  Clock,
  MoreHorizontal,
  RotateCcw,
  Square,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import type { AlertItem } from "@/lib/notifications/notification-model";
import type { SnoozePreset } from "@/lib/notifications/alert-state";
import { KIND_META, SEVERITY_META, SNOOZE_OPTIONS, TONE } from "./notification-meta";
import { StockGauge } from "./stock-gauge";

export interface AlertRowProps {
  alert: AlertItem;
  isAr: boolean;
  read: boolean;
  snoozedUntilLabel: string | null;
  selected: boolean;
  selectable: boolean;
  checked: boolean;
  onSelect: (id: string) => void;
  onToggleCheck: (productId: string) => void;
  onToggleRead: (id: string) => void;
  onSnooze: (id: string, preset: SnoozePreset, label: string) => void;
  onUnsnooze: (id: string) => void;
  onWhatsApp: (alert: AlertItem) => void;
}

export const AlertRow = memo(function AlertRow({
  alert,
  isAr,
  read,
  snoozedUntilLabel,
  selected,
  selectable,
  checked,
  onSelect,
  onToggleCheck,
  onToggleRead,
  onSnooze,
  onUnsnooze,
  onWhatsApp,
}: AlertRowProps) {
  const kind = KIND_META[alert.kind];
  const tone = TONE[kind.tone];
  const sev = SEVERITY_META[alert.severity];
  const sevTone = TONE[sev.tone];
  const Icon = kind.icon;
  const isStock = alert.kind === "low" || alert.kind === "out" || alert.kind === "negative";
  const isBackup = alert.kind === "backup_due";
  const hasPhone = alert.kind === "debt_c" && Boolean(alert.customerPhone);

  return (
    <li
      className="[content-visibility:auto] [contain-intrinsic-size:auto_92px]"
      data-alert-id={alert.id}
    >
      <div
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={() => onSelect(alert.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(alert.id);
          }
        }}
        className={cn(
          "group relative flex cursor-pointer items-start gap-3 px-3 py-3 outline-none transition-colors sm:px-4",
          "before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-e-full",
          sevTone.edge,
          selected
            ? "bg-primary/[0.07] ring-1 ring-inset ring-primary/25"
            : "hover:bg-muted/40 focus-visible:bg-muted/40",
          read && !selected && "opacity-75",
        )}
      >
        {selectable ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (alert.productId) onToggleCheck(alert.productId);
            }}
            aria-label={isAr ? "تحديد للشراء المجمّع" : "Select for batch purchase"}
            className={cn(
              "mt-2 shrink-0 rounded-md text-muted-foreground transition hover:text-primary",
              checked && "text-primary",
            )}
          >
            {checked ? <CheckSquare className="size-[18px]" /> : <Square className="size-[18px]" />}
          </button>
        ) : null}

        <span
          className={cn(
            "relative grid size-10 shrink-0 place-items-center rounded-2xl [&_svg]:size-[18px]",
            tone.icon,
          )}
        >
          <Icon aria-hidden />
          {!read && (
            <span
              className={cn(
                "absolute -top-0.5 -end-0.5 size-2.5 rounded-full ring-2 ring-card",
                sevTone.dot,
              )}
              aria-label={isAr ? "جديد" : "Unread"}
            />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h4
              className={cn(
                "min-w-0 truncate text-[13.5px] leading-5 text-foreground",
                read ? "font-medium" : "font-bold",
              )}
            >
              {alert.title}
            </h4>
            {alert.sku ? (
              <span
                className="hidden shrink-0 rounded-md bg-muted px-1.5 font-mono text-[10.5px] text-muted-foreground sm:inline"
                dir="ltr"
              >
                {alert.sku}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 line-clamp-2 text-[12px] leading-5 text-muted-foreground">
            {toSystemDigits(alert.sub)}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                "inline-flex h-5 items-center rounded-full px-2 text-[10.5px] font-semibold",
                tone.chip,
              )}
            >
              {isAr ? kind.ar : kind.en}
            </span>
            <span
              className={cn(
                "inline-flex h-5 items-center gap-1 rounded-full px-2 text-[10.5px] font-semibold",
                sevTone.chip,
              )}
            >
              <span className={cn("size-1.5 rounded-full", sevTone.dot)} />
              {isAr ? sev.ar : sev.en}
            </span>
            {alert.overLimit ? (
              <span className="inline-flex h-5 items-center rounded-full bg-rose-500/12 px-2 text-[10.5px] font-semibold text-rose-700 dark:text-rose-300">
                {isAr ? "تجاوز الحد" : "Over limit"}
              </span>
            ) : null}
            {snoozedUntilLabel ? (
              <span className="inline-flex h-5 items-center gap-1 rounded-full bg-muted px-2 text-[10.5px] font-semibold text-muted-foreground">
                <BellOff className="size-3" />
                {toSystemDigits(snoozedUntilLabel)}
              </span>
            ) : null}
            {alert.date ? (
              <span
                className="inline-flex h-5 items-center gap-1 text-[10.5px] text-muted-foreground tabular-nums"
                dir="ltr"
              >
                <Clock className="size-3" />
                {toSystemDigits(alert.date)}
              </span>
            ) : null}
          </div>
          {isStock && typeof alert.quantity === "number" ? (
            <StockGauge
              className="mt-2 max-w-xs"
              quantity={alert.quantity}
              minStock={alert.minStock ?? 0}
              isAr={isAr}
            />
          ) : null}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-2">
          {alert.meta ? (
            <span className="max-w-[9rem] truncate rounded-lg bg-muted/60 px-2 py-0.5 text-[12px] font-bold tabular-nums text-foreground">
              {toSystemDigits(alert.meta)}
            </span>
          ) : null}
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            {hasPhone ? (
              <button
                type="button"
                onClick={() => onWhatsApp(alert)}
                className="grid size-8 place-items-center rounded-xl text-emerald-600 transition hover:bg-emerald-500/10"
                aria-label={isAr ? "تذكير واتساب" : "WhatsApp reminder"}
              >
                <WhatsAppIcon className="size-4" />
              </button>
            ) : null}
            <Link
              to={alert.actionUrl}
              search={isBackup ? { section: "backup" } : alert.actionSearch}
              className="hidden h-8 items-center gap-1 rounded-xl border border-border/70 bg-card px-2.5 text-[11.5px] font-semibold text-foreground shadow-xs transition hover:border-primary hover:bg-primary hover:text-primary-foreground sm:inline-flex"
            >
              {alert.actionLabel}
              <ArrowUpRight className="size-3.5 rtl:-scale-x-100" />
            </Link>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="grid size-8 place-items-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  aria-label={isAr ? "خيارات" : "Options"}
                >
                  <MoreHorizontal className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem asChild className="gap-2 text-xs sm:hidden">
                  <Link
                    to={alert.actionUrl}
                    search={isBackup ? { section: "backup" } : alert.actionSearch}
                  >
                    <ArrowUpRight className="size-3.5" />
                    {alert.actionLabel}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onToggleRead(alert.id)} className="gap-2 text-xs">
                  <Check className="size-3.5" />
                  {read
                    ? isAr
                      ? "تحديد كغير مقروء"
                      : "Mark unread"
                    : isAr
                      ? "تحديد كمقروء"
                      : "Mark read"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {snoozedUntilLabel ? (
                  <DropdownMenuItem onSelect={() => onUnsnooze(alert.id)} className="gap-2 text-xs">
                    <RotateCcw className="size-3.5" />
                    {isAr ? "إلغاء التأجيل" : "Unsnooze"}
                  </DropdownMenuItem>
                ) : (
                  <>
                    <DropdownMenuLabel className="text-[11px] text-muted-foreground">
                      {isAr ? "تأجيل التنبيه" : "Snooze"}
                    </DropdownMenuLabel>
                    {SNOOZE_OPTIONS.map((opt) => (
                      <DropdownMenuItem
                        key={opt.preset}
                        onSelect={() => onSnooze(alert.id, opt.preset, isAr ? opt.ar : opt.en)}
                        className="gap-2 text-xs"
                      >
                        <Clock className="size-3.5 text-muted-foreground" />
                        {isAr ? opt.ar : opt.en}
                      </DropdownMenuItem>
                    ))}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </li>
  );
});
