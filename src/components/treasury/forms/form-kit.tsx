/**
 * عُدّة نماذج الأوعية المالية — نفس لغة نموذج «إضافة عميل» حرفيًا:
 * لوحة سفلية على الهاتف ونافذة وسطية على الشاشات الكبيرة، ترويسة بأيقونة،
 * أقسام معنونة، حقول بارتفاع 12 وزوايا 2xl، وتذييل بزر حفظ عريض.
 *
 * الغرض أن تبدو نماذج الصندوق والبنك والمحفظة وطريقة الدفع والحساب جزءًا
 * من النظام نفسه، لا نوافذ إعدادات قديمة.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { Check, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { attachFormNavigation } from "@/lib/keyboard/form-navigation";

export const FIELD_CLASS =
  "h-12 w-full rounded-2xl border border-border/80 bg-surface/80 px-4 text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60";

export interface FormShellProps {
  open: boolean;
  onClose: () => void;
  onSubmit: () => void;
  saving?: boolean;
  canSubmit?: boolean;
  icon: ReactNode;
  /** لون خلفية الأيقونة (افتراضي: الأساسي). */
  iconClassName?: string;
  title: string;
  subtitle?: string;
  submitLabel: string;
  children: ReactNode;
  /** شريط فوق التذييل (مثل خطأ الخادم). */
  footerNote?: ReactNode;
  maxWidthClassName?: string;
}

export function FormShell({
  open,
  onClose,
  onSubmit,
  saving = false,
  canSubmit = true,
  icon,
  iconClassName,
  title,
  subtitle,
  submitLabel,
  children,
  footerNote,
  maxWidthClassName = "max-w-lg",
}: FormShellProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!open || !formRef.current) return;
    return attachFormNavigation(formRef.current);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/60 p-0 backdrop-blur-sm animate-in fade-in duration-200 sm:items-center sm:p-4"
      onClick={() => !saving && onClose()}
    >
      <div
        className={cn(
          "flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-border/80 bg-background/95 p-5 shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-3 duration-200 sm:max-h-[90dvh] sm:rounded-3xl sm:p-7 sm:zoom-in-95",
          maxWidthClassName,
        )}
        onClick={(event) => event.stopPropagation()}
        dir={isAr ? "rtl" : "ltr"}
      >
        <div className="flex shrink-0 items-start justify-between border-b border-border/60 pb-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <div
              className={cn(
                "grid size-11 shrink-0 place-items-center overflow-hidden rounded-2xl border border-primary/20 bg-primary/10 text-primary shadow-sm [&_svg]:size-5",
                iconClassName,
              )}
            >
              {icon}
            </div>
            <div className="min-w-0">
              <h3 className="truncate text-lg font-bold tracking-tight text-foreground">{title}</h3>
              {subtitle ? <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p> : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label={isAr ? "إغلاق" : "Close"}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full bg-surface-2 text-muted-foreground transition hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          >
            <X className="size-4" />
          </button>
        </div>

        <form
          ref={formRef}
          data-form-nav-scope
          onSubmit={(event) => {
            event.preventDefault();
            if (!saving && canSubmit) onSubmit();
          }}
          className="mt-4 flex min-h-0 flex-1 flex-col"
        >
          <div className="custom-scrollbar flex-1 space-y-5 overflow-y-auto pe-1">{children}</div>

          {footerNote ? <div className="mt-3">{footerNote}</div> : null}

          <div className="mt-3 flex w-full items-center gap-2 border-t border-border/60 pt-4">
            <button
              data-form-nav
              type="submit"
              disabled={saving || !canSubmit}
              className="flex h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-foreground text-xs font-bold text-background shadow-lg shadow-foreground/15 transition hover:opacity-95 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin text-primary" />
              ) : (
                <Check className="size-4 text-primary" />
              )}
              <span>{saving ? (isAr ? "جاري الحفظ..." : "Saving...") : submitLabel}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="flex h-12 cursor-pointer items-center justify-center rounded-2xl bg-muted/80 px-5 text-xs font-bold text-muted-foreground transition hover:text-foreground active:scale-[0.98] sm:px-6 sm:text-sm"
            >
              {isAr ? "إلغاء" : "Cancel"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function FormSection({
  icon,
  title,
  children,
  aside,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground [&_svg]:size-3.5 [&_svg]:text-primary">
          {icon}
          <span>{title}</span>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Field({
  label,
  required,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="mb-1.5 block text-xs font-medium text-foreground">
        {label} {required ? <span className="text-rose-500">*</span> : null}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-[10px] font-semibold text-destructive">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export interface IconInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  icon?: ReactNode;
  mono?: boolean;
}

export function IconInput({ icon, mono, className, ...props }: IconInputProps) {
  return (
    <div className="relative">
      {icon ? (
        <span className="pointer-events-none absolute start-3.5 top-1/2 z-10 -translate-y-1/2 text-muted-foreground [&_svg]:size-4">
          {icon}
        </span>
      ) : null}
      <input
        data-form-nav
        {...props}
        className={cn(FIELD_CLASS, icon && "ps-11", mono && "font-mono tracking-wide", className)}
      />
    </div>
  );
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      data-form-nav
      rows={2}
      {...props}
      className={cn(
        "min-h-[72px] w-full resize-y rounded-2xl border border-border/80 bg-surface/80 px-4 py-3 text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20",
        props.className,
      )}
    />
  );
}

export function SwitchRow({
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 bg-surface/60 p-3.5">
      <div className="min-w-0">
        <p className="text-xs font-bold text-foreground">{title}</p>
        {description ? (
          <p className="mt-0.5 text-[10px] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        className={cn(
          "relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
          checked ? "bg-primary" : "bg-muted",
        )}
      >
        <span
          className={cn(
            "pointer-events-none inline-block size-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
            checked ? "ltr:translate-x-5 rtl:-translate-x-5" : "translate-x-0",
          )}
        />
      </button>
    </div>
  );
}

/** بطاقة اختيار (نوع، هوية محفظة، طريقة تحصيل …). */
export function ChoiceCard({
  selected,
  onClick,
  icon,
  title,
  description,
  className,
  disabled,
}: {
  selected: boolean;
  onClick: () => void;
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={cn(
        "group flex min-h-[56px] items-center gap-2.5 rounded-2xl border p-2.5 text-start transition disabled:cursor-not-allowed disabled:opacity-50",
        selected
          ? "border-primary bg-primary/10 shadow-sm ring-1 ring-primary/30"
          : "border-border/70 bg-surface/60 hover:border-primary/40 hover:bg-surface",
        className,
      )}
    >
      {icon ? (
        <span
          className={cn(
            "grid size-9 shrink-0 place-items-center overflow-hidden rounded-xl border transition [&_svg]:size-4",
            selected
              ? "border-primary/30 bg-background text-primary"
              : "border-border/60 bg-background text-muted-foreground",
          )}
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold text-foreground">{title}</span>
        {description ? (
          <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
      {selected ? <Check className="size-4 shrink-0 text-primary" /> : null}
    </button>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-2xl border border-destructive/40 bg-destructive/10 p-3 text-[11px] font-semibold leading-relaxed text-destructive"
    >
      {message}
    </p>
  );
}
