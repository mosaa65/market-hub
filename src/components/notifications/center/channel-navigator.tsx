/**
 * ملاح القنوات: لوحة جانبية مجمّعة بأقسام (مثل ترقيم المستندات) على الشاشات
 * الكبيرة، وشريط تبويبات أفقي موحّد (SegmentedTabs) على الجوال والآيباد.
 */
import { memo } from "react";
import { Layers } from "lucide-react";
import { cn } from "@/lib/utils";
import { num } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import type { ChannelCounts, NotificationChannel } from "@/lib/notifications/notification-model";
import { CHANNEL_GROUPS, CHANNEL_META, TONE } from "./notification-meta";

export interface ChannelNavigatorProps {
  isAr: boolean;
  value: NotificationChannel;
  onChange: (c: NotificationChannel) => void;
  counts: ChannelCounts;
  dueOpen: number;
  dueUrgent: number;
  /** قنوات معطّلة في التفضيلات (تُخفى). */
  hidden?: ReadonlySet<NotificationChannel>;
}

function countFor(c: NotificationChannel, counts: ChannelCounts, dueOpen: number) {
  return c === "due" ? dueOpen : counts[c].total;
}

export const ChannelNavigator = memo(function ChannelNavigator({
  isAr,
  value,
  onChange,
  counts,
  dueOpen,
  dueUrgent,
  hidden,
}: ChannelNavigatorProps) {
  return (
    <nav
      aria-label={isAr ? "قنوات الإشعارات" : "Notification channels"}
      className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm lg:sticky lg:top-3"
    >
      <header className="flex min-h-10 items-center gap-2 border-b border-border/50 px-3 py-2">
        <span className="grid size-6 place-items-center rounded-md bg-tone-primary text-tone-primary-fg">
          <Layers className="size-3.5" />
        </span>
        <h3 className="flex-1 text-[13px] font-semibold text-foreground">
          {isAr ? "القنوات" : "Channels"}
        </h3>
      </header>
      <div className="max-h-[calc(100dvh-10rem)] overflow-y-auto overscroll-contain py-1 custom-scrollbar">
        {CHANNEL_GROUPS.map((group) => {
          const channels = group.channels.filter((c) => !hidden?.has(c));
          if (channels.length === 0) return null;
          return (
            <div key={group.id} className="py-1">
              <div className="px-3 pb-1 pt-2 text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground/80">
                {isAr ? group.ar : group.en}
              </div>
              <ul className="px-1.5">
                {channels.map((c) => {
                  const meta = CHANNEL_META[c];
                  const t = TONE[meta.tone];
                  const Icon = meta.icon;
                  const active = value === c;
                  const total = countFor(c, counts, dueOpen);
                  const danger = c === "due" ? dueUrgent : counts[c].danger;
                  return (
                    <li key={c}>
                      <button
                        type="button"
                        onClick={() => onChange(c)}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "relative flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-start transition",
                          active ? "bg-primary/[0.08]" : "hover:bg-muted/50",
                        )}
                      >
                        {active && (
                          <span className="absolute inset-y-1.5 start-0 w-1 rounded-e-full bg-primary" />
                        )}
                        <span
                          className={cn(
                            "grid size-8 shrink-0 place-items-center rounded-xl [&_svg]:size-4",
                            t.icon,
                          )}
                        >
                          <Icon aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              "block truncate text-[13px] leading-5",
                              active
                                ? "font-bold text-foreground"
                                : "font-medium text-foreground/90",
                            )}
                          >
                            {isAr ? meta.ar : meta.en}
                          </span>
                          <span className="block truncate text-[10.5px] leading-4 text-muted-foreground">
                            {isAr ? meta.hintAr : meta.hintEn}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-0.5">
                          <span
                            className={cn(
                              "min-w-6 rounded-full px-1.5 text-center text-[11px] font-bold tabular-nums leading-5",
                              total > 0 ? "bg-muted text-foreground" : "text-muted-foreground/60",
                            )}
                          >
                            {toSystemDigits(num(total))}
                          </span>
                          {danger > 0 && c !== "danger" ? (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold tabular-nums text-rose-600 dark:text-rose-400">
                              <span className="size-1.5 rounded-full bg-rose-500" />
                              {toSystemDigits(num(danger))}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
});

/** نسخة الجوال/الآيباد: تبويبات أفقية قابلة للتمرير. */
export const ChannelTabs = memo(function ChannelTabs({
  isAr,
  value,
  onChange,
  counts,
  dueOpen,
  hidden,
}: ChannelNavigatorProps) {
  const items = CHANNEL_GROUPS.flatMap((g) => g.channels)
    .filter((c) => !hidden?.has(c))
    .map((c) => {
      const meta = CHANNEL_META[c];
      const Icon = meta.icon;
      const total = countFor(c, counts, dueOpen);
      return {
        value: c,
        label: isAr ? meta.ar : meta.en,
        icon: <Icon className="size-3.5" />,
        badge:
          total > 0 ? (
            <span className="rounded-full bg-muted px-1.5 text-[10px] font-bold tabular-nums">
              {toSystemDigits(num(total))}
            </span>
          ) : undefined,
      };
    });
  return (
    <SegmentedTabs
      value={value}
      onChange={onChange}
      items={items}
      ariaLabel={isAr ? "قنوات الإشعارات" : "Notification channels"}
    />
  );
});
