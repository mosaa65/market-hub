/**
 * OpeningEntryLayout — هيكل شاشات إنشاء القيد الافتتاحي.
 *
 * الشاشة صارت ثلاث شاشات مستقلة بدل تبويبات داخل السجل:
 *   1. /opening-balances            → سجل القيود والمستندات
 *   2. /opening-balances/parties    → قيد الموردين والعملاء
 *   3. /opening-balances/treasury   → قيد الصندوق والبنوك والمحافظ
 *   4. /opening-balances/equity     → قيد الالتزامات الأخرى ورأس المال
 *
 * هذا الهيكل يُوحّد ما كان يتكرر في خانة الإنشاء داخل السجل:
 *   - شريط عنوان مرفوع بلا هوامش مع مفتاحات الشاشات الثلاث (رابط، لا تبويب
 *     داخلي) حتى يقفز المستخدم بينها بضغطة.
 *   - نفس مكوّن اختيار نوع القيد المستخدم في السجل (`OpeningKindDropdown`)
 *     بحجم مكبّر داخل حقل الشاشة، فلا يرى المشغّل شكلين لاختيار واحد.
 *
 * الفواصل والهوامش هنا مضبوطة على `gap-3/p-3` بدل البطاقات المتداخلة التي
 * كانت تستهلك عرض الشاشة قبل الوصول إلى الحقول.
 */
import { Link, useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";
import {
  Scale,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Layers,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { OPENING_ENTRY_SCREENS, type OpeningEntryScreenKey } from "@/lib/opening-balances/screens";
import {
  OPENING_SECTIONS,
  yer,
  type OpeningLineDraft,
  type OpeningSection,
} from "@/lib/opening-balances";
import { OPENING_SECTION_ICONS } from "@/lib/opening-balances/screens";
import { OpeningKindDropdown, type OpeningKindOption } from "./entry-type-picker";
import { Card } from "@/components/ui/card";
import { Mono, Pill } from "@/components/milling/milling-ui";

type DraftLine = OpeningLineDraft;

export function OpeningEntryLayout({
  active,
  title,
  subtitle,
  children,
}: {
  active: Exclude<OpeningEntryScreenKey, "records">;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="flex w-full min-w-0 flex-col gap-3 px-1 pt-1 sm:px-2" dir="rtl">
      {/* شريط العنوان + التنقل بين شاشات القيد الثلاث */}
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
            <Scale className="size-4.5" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-black leading-tight tracking-tight text-foreground sm:text-xl">
              {title}
            </h1>
            <p className="truncate text-[11px] font-medium text-muted-foreground">{subtitle}</p>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto custom-scrollbar">
          {OPENING_ENTRY_SCREENS.map((screen) => {
            const isActive = screen.id === active;
            const isCurrent = pathname === screen.path;
            return (
              <Link
                key={screen.id}
                to={screen.path}
                aria-current={isCurrent ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition",
                  isActive
                    ? "border-primary/45 bg-primary/12 text-primary shadow-xs"
                    : "border-border/70 bg-surface/60 text-muted-foreground hover:border-primary/30 hover:bg-surface hover:text-foreground",
                )}
              >
                <span className="[&_svg]:size-3.5">{screen.icon}</span>
                <span>{screen.shortLabel}</span>
              </Link>
            );
          })}
          <Link
            to="/opening-balances"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border/70 bg-surface/60 px-3 text-xs font-bold text-muted-foreground transition hover:border-primary/30 hover:bg-surface hover:text-foreground"
          >
            <BookOpen className="size-3.5" />
            <span>السجل</span>
          </Link>
        </div>
      </header>

      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** زر العودة إلى سجل القيود — يظهر في ذيل كل شاشة إنشاء. */
export function BackToOpeningRecords() {
  return (
    <Link
      to="/opening-balances"
      className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground transition hover:text-foreground"
    >
      <ArrowRight className="size-3.5" />
      <span>العودة إلى سجل القيود</span>
    </Link>
  );
}

/* eslint-disable react-refresh/only-export-components -- دوال بناء الخيارات وحساب الإجماليات دوال نقية تُختبَر مستقلة. */

/* ══════════════════════════════════════ */
/*  اختيار نوع القيد داخل الشاشة — نفس مكوّن السجل بحجم مكبّر            */
/* ══════════════════════════════════════ */

export interface SectionKindOption extends OpeningKindOption {
  section: OpeningSection;
}

/**
 * يبني خيارات مكوّن اختيار القيد من أقسام الشاشة الحالية.
 *
 * الخيار الذي يحمل قيمة `id` مساوية للقسم المختار يُعدّ النوع الحالي، والقائمة
 * تعرض اسم القسم (ذمم عملاء / ذمم موردين …) مع رقم الحساب المحاسبي كسطر توضيحي
 * — نفس معلومة عمود «نوع القيد» في السجل.
 */
export function buildSectionKindOptions(sections: OpeningSection[]): SectionKindOption[] {
  return sections.map((section) => {
    const meta = OPENING_SECTIONS.find((item) => item.value === section)!;
    return {
      id: section,
      label: meta.label,
      hint: `حـ/ ${meta.defaultAccountCode} — ${meta.hint}`,
      icon: OPENING_SECTION_ICONS[section],
      section,
    };
  });
}

export function OpeningSectionKindField({
  sections,
  value,
  onChange,
}: {
  sections: OpeningSection[];
  value: OpeningSection;
  onChange: (section: OpeningSection) => void;
}) {
  const options = useMemo(() => buildSectionKindOptions(sections), [sections]);
  return (
    <OpeningKindDropdown
      size="lg"
      label="نوع القيد"
      options={options}
      value={value}
      onChange={(next) => onChange(next as OpeningSection)}
    />
  );
}

/* ══════════════════════════════════════ */
/*  أثر بنود الشاشة الحالية                                               */
/* ══════════════════════════════════════ */

export function sumScreenSections(
  lines: { section: OpeningSection; amount: number; side?: "DEBIT" | "CREDIT" | null }[],
  sections: OpeningSection[],
): { debit: number; credit: number } {
  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    if (!sections.includes(line.section)) continue;
    const isDebit =
      line.side === "DEBIT" ||
      (!line.side && ["RECEIVABLE", "CASH", "BANK", "ASSET"].includes(line.section));
    if (isDebit) debit += Number(line.amount) || 0;
    else credit += Number(line.amount) || 0;
  }
  return { debit, credit };
}

/** شارة القسم بلون الأيقونة نفسه — تظهر في جدول بنود المسودة. */
export function SectionBadge({ section }: { section: OpeningSection }) {
  const meta = OPENING_SECTIONS.find((item) => item.value === section);
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-primary/8 px-1.5 py-0.5 text-[10px] font-bold text-primary">
      <span className="[&_svg]:size-3">{OPENING_SECTION_ICONS[section]}</span>
      {meta?.label ?? section}
    </span>
  );
}

/**
 * جدول بنود المسودة كما يظهر في شاشات الإنشاء.
 *
 * نفس بنية جدول السجل: القسم، الطرف، الحساب، البيان، المبلغ، حذف — لكن
 * مقيّد ببنود الشاشة الحالية فقط حتى لا تُخلع المفاهيم بين شاشة وأخرى.
 */
export function ScreenDraftTable({
  lines,
  sections,
  onRemove,
  emptyHint,
}: {
  lines: DraftLine[];
  sections: OpeningSection[];
  onRemove: (index: number) => void;
  emptyHint: string;
}) {
  const rows = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => sections.includes(line.section));

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border/70 bg-surface/60 p-5 text-center text-xs font-medium text-muted-foreground">
        {emptyHint}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-border/70 bg-surface">
      <table className="w-full min-w-[520px] text-xs">
        <thead>
          <tr className="border-b border-border/70 bg-muted/30 text-start text-muted-foreground">
            <th className="p-2.5 text-start font-semibold">القسم</th>
            <th className="p-2.5 text-start font-semibold">الطرف</th>
            <th className="p-2.5 text-start font-semibold">الحساب</th>
            <th className="p-2.5 text-start font-semibold">البيان</th>
            <th className="p-2.5 text-end font-semibold">المبلغ</th>
            <th className="w-10 p-2.5 text-center font-semibold" aria-label="حذف" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50">
          {rows.map(({ line, index }) => {
            const isDebit =
              line.side === "DEBIT" ||
              (!line.side && ["RECEIVABLE", "CASH", "BANK", "ASSET"].includes(line.section));
            return (
              <tr key={index} className="transition hover:bg-muted/30">
                <td className="p-2.5">
                  <SectionBadge section={line.section} />
                </td>
                <td className="p-2.5">
                  <Pill tone={isDebit ? "emerald" : "rose"}>{isDebit ? "مدين" : "دائن"}</Pill>
                </td>
                <td className="p-2.5 font-mono text-muted-foreground">
                  {line.ledger_account_code || "—"}
                </td>
                <td className="max-w-[18rem] truncate p-2.5 font-medium text-foreground">
                  {line.description}
                </td>
                <td className="p-2.5 text-end">
                  <Mono className="font-bold">{yer(line.amount)}</Mono>
                </td>
                <td className="p-2.5 text-center">
                  <button
                    type="button"
                    onClick={() => onRemove(index)}
                    className="grid size-7 place-items-center rounded-lg text-rose-500 transition hover:bg-rose-500/10"
                    title="حذف البند"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ══════════════════════ */
/*  بطاقة الإدخال        */
/* ══════════════════════ */

export function EntryPanel({
  title,
  subtitle,
  icon,
  children,
}: {
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card className="overflow-hidden border-border/70 shadow-sm">
      <div className="flex items-center gap-2.5 border-b border-border/70 bg-surface-2/40 p-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-bold text-foreground">{title}</h3>
          {subtitle && <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      <div className="p-3">{children}</div>
    </Card>
  );
}

/** حقل مُعنون موحّد لشاشات الإنشاء. */
export function EntryField({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <label className="mb-1 block text-[11px] font-bold text-foreground">{label}</label>
      {children}
      {hint && <p className="mt-1 text-[10px] leading-tight text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** مفتاح الجانب (مدين/دائن) — يُستخدم فقط حيث يكون الاتجاه مهماً، كالدفعات المقدمة. */
export function SideToggle({
  value,
  onChange,
  debitLabel,
  creditLabel,
}: {
  value: "DEBIT" | "CREDIT";
  onChange: (side: "DEBIT" | "CREDIT") => void;
  debitLabel: string;
  creditLabel: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChange("DEBIT")}
        className={cn(
          "flex-1 rounded-xl p-2.5 text-xs font-bold transition",
          value === "DEBIT"
            ? "bg-emerald-600 text-white shadow-xs"
            : "border border-border bg-surface text-muted-foreground hover:bg-muted",
        )}
      >
        {debitLabel}
      </button>
      <button
        type="button"
        onClick={() => onChange("CREDIT")}
        className={cn(
          "flex-1 rounded-xl p-2.5 text-xs font-bold transition",
          value === "CREDIT"
            ? "bg-rose-600 text-white shadow-xs"
            : "border border-border bg-surface text-muted-foreground hover:bg-muted",
        )}
      >
        {creditLabel}
      </button>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════ */
/*  شريط الحفظ والموازنة                                                */
/* ══════════════════════════════════════════════════════════════════════ */

/**
 * شريط ذيل الشاشة: البيان، الإجماليات، ثم الحفظ.
 *
 * «الموازنة برأس المال» هنا ليست خياراً يُضغط بل **إجراء تلقائي** يُنفّذ
 * داخل المعاملة عند الحفظ في الخادم؛ الشريط يعرض فقط ما سيتوازن تلقائياً
 * (`autoCapital`) حتى يكون الأثر معلوماً قبل الضغط، بلا ملاحظة توضيحية تُقرأ كل
 * مرة.
 */
export function EntryFooter({
  notes,
  onNotesChange,
  totals,
  autoCapital,
  onRemoveCapitalLine,
  saving,
  onSave,
  saveDisabled,
}: {
  notes: string;
  onNotesChange: (value: string) => void;
  totals: { debit: number; credit: number; diff: number };
  autoCapital: number;
  onRemoveCapitalLine?: () => void;
  saving: boolean;
  onSave: (postImmediate: boolean) => void;
  saveDisabled: boolean;
}) {
  return (
    <Card className="border-border/70">
      <div className="space-y-3 p-3">
        <EntryField label="ملاحظات أو بيان المستند">
          <input
            type="text"
            value={notes}
            onChange={(event) => onNotesChange(event.target.value)}
            placeholder="بيان توضيحي يظهر على سند القيد المطبوع..."
            className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-xs font-medium text-foreground outline-none transition focus:border-primary/60"
          />
        </EntryField>

        <div className="grid gap-2 rounded-xl border border-border/70 bg-surface/70 p-2.5 sm:grid-cols-3">
          <div className="min-w-0">
            <span className="block text-[10px] text-muted-foreground">مدين هذه الشاشة</span>
            <Mono className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
              {yer(totals.debit)}
            </Mono>
          </div>
          <div className="min-w-0">
            <span className="block text-[10px] text-muted-foreground">دائن هذه الشاشة</span>
            <Mono className="text-sm font-bold text-foreground">{yer(totals.credit)}</Mono>
          </div>
          <div className="min-w-0">
            <span className="block text-[10px] text-muted-foreground">الفرق</span>
            {totals.diff === 0 ? (
              <Mono className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                متوازن
              </Mono>
            ) : (
              <div className="flex items-center gap-1.5">
                <Mono
                  className={cn(
                    "text-sm font-bold",
                    autoCapital > 0 ? "text-amber-600 dark:text-amber-400" : "text-foreground",
                  )}
                >
                  {yer(Math.abs(totals.diff))}
                </Mono>
                {onRemoveCapitalLine && (
                  <button
                    type="button"
                    onClick={onRemoveCapitalLine}
                    className="text-[10px] font-bold text-primary hover:underline"
                    title="حذف سطر الموازنة التلقائي"
                  >
                    <Layers className="inline size-3" /> إلغاء
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <BackToOpeningRecords />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onSave(false)}
              disabled={saving || saveDisabled}
              className="flex-1 rounded-xl border border-border px-4 py-2.5 text-xs font-bold text-foreground transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
            >
              {saving ? "جارٍ الحفظ…" : "حفظ كمسودة"}
            </button>
            <button
              type="button"
              onClick={() => onSave(true)}
              disabled={saving || saveDisabled}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-2.5 text-xs font-bold text-white shadow-md transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
            >
              <CheckCircle2 className="size-4" />
              <span>حفظ وترحيل</span>
            </button>
          </div>
        </div>
      </div>
    </Card>
  );
}

/** تنبيه خطأ/نجاح موحد لعرض رسائل الشاشات. */
export function EntryAlert({ error, notice }: { error?: string | null; notice?: string | null }) {
  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
        <p>{error}</p>
      </div>
    );
  }
  if (notice) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="size-4" />
        <p>{notice}</p>
      </div>
    );
  }
  return null;
}

/** زر «إضافة البند» — موحّد في كل شاشات الإنشاء. */
export function AddLineButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 transition hover:bg-primary/90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <Plus className="size-4" />
      <span>إضافة البند إلى مسودة القيد</span>
    </button>
  );
}

export type { OpeningEntryScreenKey };
