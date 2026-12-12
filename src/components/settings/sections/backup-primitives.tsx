import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { toneClass, type SettingsTone } from "@/components/settings/settings-blocks";

/** Small shared building blocks for the backup center panels. */

export function Pill({
  tone,
  children,
  className,
}: {
  tone: SettingsTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[10.5px] font-semibold [&_svg]:size-3",
        toneClass(tone),
        className,
      )}
    >
      {children}
    </span>
  );
}

export function ChoiceChip({
  active,
  disabled,
  onClick,
  children,
  className,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-55",
        active
          ? "border-primary/50 bg-primary/10 text-primary shadow-sm"
          : "border-border/60 bg-card text-muted-foreground hover:border-primary/30 hover:text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function FieldLabel({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
      <span className="text-[11px] font-semibold text-foreground">{children}</span>
      {hint ? <span className="text-[10.5px] text-muted-foreground">{hint}</span> : null}
    </div>
  );
}
