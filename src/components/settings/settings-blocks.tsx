/* eslint-disable react-refresh/only-export-components -- primitives shared by every settings section */
import type { ReactNode } from "react";
import { AlertCircle, Lock, RotateCcw, Save } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { ActionButton } from "@/components/ui/action-button";
import { cn } from "@/lib/utils";

/**
 * Settings building blocks — one visual language for every settings section.
 *
 * The sections used to ship their own copies of Panel / StatTile / SwitchRow
 * and three different save patterns (header button, footer button, floating
 * bar). These primitives are the single source:
 *
 *  - `SettingsPanel`    compact titled block (WhatsApp/messages style)
 *  - `SettingsStat`     one-line status tile
 *  - `SettingsSwitchRow` a dense toggle row
 *  - `SettingsReadOnlyNote` the "view only" banner
 *  - `SettingsSaveBar`  THE save control: a sticky bar that appears only while
 *    there are unsaved changes. Preferences that apply instantly use the
 *    `AutoSaveBadge` instead and never show a save button.
 */

export type SettingsTone = "success" | "info" | "primary" | "warning" | "danger" | "neutral";

const TONE_CLASS: Record<SettingsTone, string> = {
  success: "bg-tone-success text-tone-success-fg",
  info: "bg-tone-info text-tone-info-fg",
  primary: "bg-tone-primary text-tone-primary-fg",
  warning: "bg-tone-warning text-tone-warning-fg",
  danger: "bg-destructive/10 text-destructive",
  neutral: "bg-tone-neutral text-tone-neutral-fg",
};

export function toneClass(tone: SettingsTone) {
  return TONE_CLASS[tone];
}

export function SettingsPanel({
  icon,
  title,
  meta,
  description,
  children,
  tone = "primary",
  className,
  bodyClassName,
}: {
  icon: ReactNode;
  title: string;
  meta?: ReactNode;
  /** Optional one-line explanation under the title. */
  description?: string;
  children: ReactNode;
  tone?: SettingsTone;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card shadow-sm",
        className,
      )}
    >
      <header className="flex min-h-10 items-center gap-2 border-b border-border/50 px-3 py-2">
        <span
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-md [&_svg]:size-3.5",
            TONE_CLASS[tone],
          )}
        >
          {icon}
        </span>
        {description ? (
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[13px] font-semibold text-foreground">{title}</h3>
            <p className="text-[10.5px] leading-4 text-muted-foreground">{description}</p>
          </div>
        ) : (
          <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
            {title}
          </h3>
        )}
        {meta}
      </header>
      <div className={cn("p-2.5", bodyClassName)}>{children}</div>
    </section>
  );
}

export function SettingsStat({
  icon,
  tone,
  label,
  value,
}: {
  icon: ReactNode;
  tone: SettingsTone;
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border/60 bg-card px-3 py-2 shadow-sm">
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
          TONE_CLASS[tone],
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <div className="truncate text-sm font-bold leading-5 text-foreground tabular-nums">
          {value}
        </div>
        <div className="truncate text-[11px] leading-4 text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}

export function SettingsSwitchRow({
  id,
  icon,
  tone,
  iconClassName,
  label,
  hint,
  badge,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  icon?: ReactNode;
  tone?: SettingsTone;
  iconClassName?: string;
  label: string;
  hint?: string;
  badge?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted/50",
        !checked && "opacity-80",
      )}
    >
      {icon ? (
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-md [&_svg]:size-4",
            tone ? TONE_CLASS[tone] : undefined,
            iconClassName,
          )}
        >
          {icon}
        </span>
      ) : null}
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <span className="truncate">{label}</span>
          {badge}
        </span>
        {hint ? (
          <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">{hint}</span>
        ) : null}
      </label>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

export function SettingsReadOnlyNote({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-lg border border-border/60 bg-tone-warning px-3 py-2 text-xs text-tone-warning-fg"
    >
      <Lock className="size-3.5 shrink-0" aria-hidden="true" />
      {children}
    </p>
  );
}

/**
 * The one save control used by every settings section that needs explicit
 * saving. It stays out of the way until something changes, then sticks to the
 * bottom of the settings content with Discard + Save — same place, same
 * labels, same behaviour on every screen.
 */
export function SettingsSaveBar({
  lang,
  dirty,
  saving = false,
  error,
  message,
  saveLabel,
  canSave = true,
  onSave,
  onDiscard,
}: {
  lang: string;
  dirty: boolean;
  saving?: boolean;
  /** Short error shown in the bar after a failed save. */
  error?: string | null;
  /** Overrides the default "unsaved changes" text. */
  message?: string;
  /** Overrides the default "Save" label (e.g. "Save all (3)"). */
  saveLabel?: string;
  canSave?: boolean;
  onSave: () => void | Promise<unknown>;
  onDiscard: () => void;
}) {
  if (!dirty && !saving) return null;
  const isAr = lang === "ar";

  return (
    <div
      role="region"
      aria-label={isAr ? "حفظ التغييرات" : "Save changes"}
      className="sticky bottom-3 z-30 mt-3 flex w-full flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-card/95 p-1.5 ps-3 shadow-lg ring-1 ring-primary/10 backdrop-blur-md"
    >
      <span
        role="status"
        aria-live="polite"
        className="flex min-w-0 flex-1 items-center gap-2 text-xs font-medium text-foreground"
      >
        {error ? (
          <>
            <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
            <span className="truncate text-destructive">{error}</span>
          </>
        ) : (
          <>
            <span className="size-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
            <span className="truncate">
              {message ?? (isAr ? "لديك تغييرات غير محفوظة" : "You have unsaved changes")}
            </span>
          </>
        )}
      </span>
      <div className="ms-auto flex shrink-0 items-center gap-1.5">
        <ActionButton
          type="button"
          size="sm"
          tone="ghost"
          icon={<RotateCcw />}
          onClick={onDiscard}
          disabled={saving}
        >
          {isAr ? "تراجع" : "Discard"}
        </ActionButton>
        <ActionButton
          type="button"
          size="sm"
          icon={<Save />}
          onClick={() => void onSave()}
          loading={saving}
          disabled={saving || !canSave}
        >
          {saveLabel ?? (isAr ? "حفظ" : "Save")}
        </ActionButton>
      </div>
    </div>
  );
}
