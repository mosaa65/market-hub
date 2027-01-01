import * as React from "react";
import {
  AlignJustify,
  Check,
  Columns3,
  Grid3x3,
  Highlighter,
  MousePointer2,
  Palette,
  PanelTop,
  Rows3,
  RotateCcw,
  Sparkles,
  Table2,
  Type,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable, type DataTableColumn, type DataTableSort } from "@/components/ui/data-table";
import { AutoSaveBadge } from "@/components/settings/auto-save-badge";
import { TableThemeMiniature, TableThemeScope } from "@/components/table-theme/table-theme-scope";
import {
  DEFAULT_TABLE_THEME,
  TABLE_THEME_PRESETS,
  TABLE_TINTS,
  matchTableThemePreset,
  sameTableThemeOptions,
  useTableTheme,
  type TableDensity,
  type TableHeaderStyle,
  type TableHeaderWeight,
  type TableHoverStyle,
  type TableLines,
  type TableRowStyle,
  type TableThemeOptions,
} from "@/lib/table-theme";

/* ------------------------------------------------------------------ */
/*  خيارات التخصيص                                                     */
/* ------------------------------------------------------------------ */

const HEADER_OPTIONS: { id: TableHeaderStyle; label: string; hint: string }[] = [
  { id: "tinted", label: "ملوّنة هادئة", hint: "خلفية خفيفة من لون الجدول" },
  { id: "soft", label: "رمادية ناعمة", hint: "محايدة كلاسيكية" },
  { id: "solid", label: "مصمتة", hint: "لون كامل ونص أبيض" },
  { id: "ink", label: "داكنة", hint: "تباين عالٍ للطباعة والأرقام" },
  { id: "minimal", label: "خط سفلي", hint: "بلا خلفية وخط ملون" },
];

const WEIGHT_OPTIONS: { id: TableHeaderWeight; label: string }[] = [
  { id: "regular", label: "عادي" },
  { id: "bold", label: "عريض" },
  { id: "heavy", label: "عريض جداً" },
];

const ROW_OPTIONS: { id: TableRowStyle; label: string; hint: string }[] = [
  { id: "striped", label: "متناوبة محايدة", hint: "سطر رمادي خفيف كل صفين" },
  { id: "tinted", label: "متناوبة ملوّنة", hint: "بدرجة خفيفة من لون الجدول" },
  { id: "plain", label: "بدون تلوين", hint: "صفوف بيضاء وخطوط فقط" },
];

const HOVER_OPTIONS: { id: TableHoverStyle; label: string }[] = [
  { id: "tinted", label: "بلون الجدول" },
  { id: "subtle", label: "رمادي خفيف" },
];

const LINE_OPTIONS: { id: TableLines; label: string; icon: React.ElementType }[] = [
  { id: "rows", label: "أفقية", icon: Rows3 },
  { id: "grid", label: "شبكة كاملة", icon: Grid3x3 },
  { id: "none", label: "بدون", icon: AlignJustify },
];

const DENSITY_OPTIONS: { id: TableDensity; label: string; hint: string }[] = [
  { id: "compact", label: "مدمجة", hint: "صفوف أكثر في الشاشة" },
  { id: "comfortable", label: "مريحة", hint: "الافتراضي المتوازن" },
  { id: "spacious", label: "واسعة", hint: "قراءة أهدأ" },
];

/* ------------------------------------------------------------------ */
/*  بيانات المعاينة                                                    */
/* ------------------------------------------------------------------ */

interface SampleRow {
  id: string;
  number: string;
  party: string;
  date: string;
  status: { label: string; tone: "success" | "warning" | "danger" | "info" };
  method: string;
  amount: number;
}

const SAMPLE_ROWS: SampleRow[] = [
  {
    id: "1",
    number: "INV-1048",
    party: "مؤسسة النور التجارية",
    date: "2027-01-01",
    status: { label: "مدفوعة", tone: "success" },
    method: "نقداً",
    amount: 12500,
  },
  {
    id: "2",
    number: "INV-1047",
    party: "سالم أحمد",
    date: "2026-12-31",
    status: { label: "آجلة", tone: "warning" },
    method: "آجل",
    amount: 4320.5,
  },
  {
    id: "3",
    number: "INV-1046",
    party: "مخابز الريف",
    date: "2026-12-30",
    status: { label: "جزئية", tone: "info" },
    method: "مجزأ",
    amount: 8790,
  },
  {
    id: "4",
    number: "INV-1045",
    party: "شركة الأمل للتوريدات",
    date: "2026-12-29",
    status: { label: "مدفوعة", tone: "success" },
    method: "بنك",
    amount: 21000,
  },
  {
    id: "5",
    number: "INV-1044",
    party: "عميل نقدي",
    date: "2026-12-29",
    status: { label: "ملغاة", tone: "danger" },
    method: "نقداً",
    amount: 650,
  },
  {
    id: "6",
    number: "INV-1043",
    party: "محلات الوفاء",
    date: "2026-12-28",
    status: { label: "مدفوعة", tone: "success" },
    method: "نقداً",
    amount: 3180.25,
  },
];

const money = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const SAMPLE_COLUMNS: DataTableColumn<SampleRow>[] = [
  {
    key: "number",
    header: "رقم الفاتورة",
    sortable: true,
    cell: (r) => <span className="font-semibold tabular-nums">{r.number}</span>,
  },
  {
    key: "party",
    header: "العميل",
    sortable: true,
    cell: (r) => (
      <span className="flex items-center gap-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12 text-[11px] font-bold text-primary">
          {r.party.charAt(0)}
        </span>
        <span className="truncate font-medium">{r.party}</span>
      </span>
    ),
  },
  {
    key: "date",
    header: "التاريخ",
    sortable: true,
    hideBelow: "sm",
    cell: (r) => <span className="tabular-nums text-muted-foreground">{r.date}</span>,
  },
  {
    key: "status",
    header: "الحالة",
    sortValue: (r) => r.status.label,
    sortable: true,
    cell: (r) => <StatusBadge tone={r.status.tone}>{r.status.label}</StatusBadge>,
  },
  {
    key: "method",
    header: "الدفع",
    hideBelow: "md",
    cell: (r) => <span className="text-muted-foreground">{r.method}</span>,
  },
  {
    key: "amount",
    header: "المبلغ",
    align: "end",
    sortable: true,
    cell: (r) => <span className="font-semibold">{money(r.amount)}</span>,
  },
];

/* ------------------------------------------------------------------ */
/*  القسم                                                              */
/* ------------------------------------------------------------------ */

export function TableAppearanceSection() {
  const { prefs, update, replace } = useTableTheme();
  const activePreset = matchTableThemePreset(prefs);
  const isDefault = sameTableThemeOptions(prefs, DEFAULT_TABLE_THEME);
  /** مرور المؤشر على بطاقة نمط يعرضه مؤقتاً في المعاينة الحية. */
  const [peek, setPeek] = React.useState<TableThemeOptions | null>(null);
  const [sort, setSort] = React.useState<DataTableSort | null>({
    key: "amount",
    direction: "desc",
  });

  const [savePulse, setSavePulse] = React.useState(0);
  const firstRender = React.useRef(true);
  React.useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setSavePulse((n) => n + 1);
  }, [prefs.updatedAt]);

  const previewOptions = peek ?? prefs;

  return (
    <div className="space-y-6">
      {/* ---------- الأنماط الجاهزة ---------- */}
      <Card className="rounded-3xl border-border/80 shadow-xs">
        <CardHeader className="border-b border-border/50 pb-4">
          <CardTitle className="flex items-center gap-2 text-base font-bold">
            <div className="rounded-xl bg-primary/10 p-2 text-primary">
              <Table2 className="size-5" />
            </div>
            <div className="min-w-0">
              <div>مظهر الجداول</div>
              <div className="mt-0.5 text-xs font-normal text-muted-foreground">
                يطبّق على طريقة عرض الجدول في كل سجلات النظام — يُحفظ تلقائياً ويتزامن مع حسابك
              </div>
            </div>
            <div className="ms-auto flex shrink-0 items-center gap-2">
              <AutoSaveBadge lang="ar" trigger={savePulse} />
              <button
                type="button"
                disabled={isDefault}
                onClick={() => replace(DEFAULT_TABLE_THEME)}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
              >
                <RotateCcw className="size-3.5" aria-hidden />
                الافتراضي
              </button>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="size-4 text-primary" aria-hidden />
            أنماط جاهزة
            {!activePreset ? (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                مخصص
              </span>
            ) : null}
          </div>
          <div
            role="radiogroup"
            aria-label="أنماط الجداول الجاهزة"
            className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6"
            onMouseLeave={() => setPeek(null)}
          >
            {TABLE_THEME_PRESETS.map((preset) => {
              const selected = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    replace(preset.options);
                    setPeek(null);
                  }}
                  onMouseEnter={() => setPeek(preset.options)}
                  onFocus={() => setPeek(preset.options)}
                  onBlur={() => setPeek(null)}
                  className={cn(
                    "group relative flex flex-col gap-2.5 rounded-2xl border p-2.5 text-start transition-all duration-200",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    selected
                      ? "border-primary/60 bg-primary/[0.04] shadow-[0_0_0_3px_color-mix(in_oklch,var(--primary)_14%,transparent)]"
                      : "border-border/70 bg-surface hover:-translate-y-0.5 hover:border-border hover:shadow-md",
                  )}
                >
                  <TableThemeMiniature options={preset.options} />
                  <div className="min-w-0 px-0.5">
                    <div className="flex items-center gap-1.5 text-[13px] font-bold">
                      <span className="truncate">{preset.nameAr}</span>
                      {preset.id === "vortex" ? (
                        <span className="rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-semibold text-primary">
                          افتراضي
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                      {preset.descriptionAr}
                    </p>
                  </div>
                  {selected ? (
                    <span className="absolute end-2 top-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground shadow animate-in zoom-in-50 duration-200">
                      <Check className="size-3" strokeWidth={3} aria-hidden />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* ---------- التخصيص الدقيق ---------- */}
        <Card className="rounded-3xl border-border/80 shadow-xs">
          <CardHeader className="border-b border-border/50 pb-4">
            <CardTitle className="flex items-center gap-2 text-base font-bold">
              <div className="rounded-xl bg-primary/10 p-2 text-primary">
                <Palette className="size-5" />
              </div>
              <div>
                <div>تخصيص دقيق</div>
                <div className="mt-0.5 text-xs font-normal text-muted-foreground">
                  الألوان تُضبط تلقائياً للوضعين الفاتح والداكن مع الحفاظ على وضوح النص
                </div>
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-6 pt-5">
            <Group icon={Palette} title="لون الجدول">
              <div role="radiogroup" aria-label="لون الجدول" className="flex flex-wrap gap-2">
                {TABLE_TINTS.map((tint) => {
                  const selected = prefs.tint === tint.id;
                  return (
                    <button
                      key={tint.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      title={tint.nameAr}
                      aria-label={tint.nameAr}
                      onClick={() => update({ tint: tint.id })}
                      className={cn(
                        "relative grid size-9 place-items-center rounded-full transition-transform duration-150",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
                        selected ? "scale-110" : "hover:scale-105",
                      )}
                      style={{
                        background: tint.swatch,
                        boxShadow: selected
                          ? `0 0 0 2px var(--surface), 0 0 0 4px ${tint.swatch}`
                          : "inset 0 0 0 1px oklch(0 0 0 / 0.08)",
                      }}
                    >
                      {tint.id === "system" ? (
                        <Sparkles className="size-3.5 text-primary-foreground" aria-hidden />
                      ) : selected ? (
                        <Check className="size-3.5 text-white" strokeWidth={3} aria-hidden />
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {TABLE_TINTS.find((t) => t.id === prefs.tint)?.nameAr}
                {prefs.tint === "system" ? " — يتبع لون المظهر الذي اخترته للنظام" : ""}
              </p>
            </Group>

            <Group icon={PanelTop} title="ترويسة الجدول">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {HEADER_OPTIONS.map((opt) => (
                  <HeaderChoice
                    key={opt.id}
                    selected={prefs.header === opt.id}
                    label={opt.label}
                    hint={opt.hint}
                    options={{ ...prefs, header: opt.id }}
                    onSelect={() => update({ header: opt.id })}
                  />
                ))}
              </div>
              <Segmented
                className="mt-3"
                icon={Type}
                label="سماكة الخط"
                value={prefs.headerWeight}
                options={WEIGHT_OPTIONS}
                onChange={(v) => update({ headerWeight: v })}
              />
            </Group>

            <Group icon={Rows3} title="الصفوف">
              <div className="grid gap-2 sm:grid-cols-3">
                {ROW_OPTIONS.map((opt) => (
                  <ChoiceCard
                    key={opt.id}
                    selected={prefs.rows === opt.id}
                    label={opt.label}
                    hint={opt.hint}
                    onSelect={() => update({ rows: opt.id })}
                  >
                    <TableThemeScope options={{ ...prefs, rows: opt.id }} aria-hidden>
                      <div className="overflow-hidden rounded-md border border-border/60">
                        {[0, 1, 2].map((i) => (
                          <div
                            key={i}
                            className="h-2.5"
                            style={{
                              background: i === 1 ? "var(--tbl-stripe)" : "transparent",
                              borderBottom: i < 2 ? "1px solid var(--tbl-row-line)" : undefined,
                            }}
                          />
                        ))}
                      </div>
                    </TableThemeScope>
                  </ChoiceCard>
                ))}
              </div>
              <Segmented
                className="mt-3"
                icon={MousePointer2}
                label="تمييز الصف عند المرور"
                value={prefs.hover}
                options={HOVER_OPTIONS}
                onChange={(v) => update({ hover: v })}
              />
              <ToggleRow
                className="mt-2"
                label="شريط لوني على حافة الصف"
                hint="يظهر بحركة ناعمة عند المرور على السجل"
                checked={prefs.hoverBar}
                onChange={(v) => update({ hoverBar: v })}
              />
            </Group>

            <Group icon={Columns3} title="الخطوط والكثافة">
              <Segmented
                label="الخطوط الفاصلة"
                value={prefs.lines}
                options={LINE_OPTIONS}
                onChange={(v) => update({ lines: v })}
              />
              <div className="mt-3 grid grid-cols-3 gap-2">
                {DENSITY_OPTIONS.map((opt) => (
                  <ChoiceCard
                    key={opt.id}
                    selected={prefs.density === opt.id}
                    label={opt.label}
                    hint={opt.hint}
                    onSelect={() => update({ density: opt.id })}
                  >
                    <div
                      aria-hidden
                      className="flex flex-col"
                      style={{ gap: opt.id === "compact" ? 2 : opt.id === "comfortable" ? 4 : 6 }}
                    >
                      {[0, 1, 2].map((i) => (
                        <span key={i} className="h-1 rounded-full bg-foreground/20" />
                      ))}
                    </div>
                  </ChoiceCard>
                ))}
              </div>
              <ToggleRow
                className="mt-2"
                icon={Highlighter}
                label="تظليل عمود الفرز"
                hint="يبرز العمود الذي رُتّبت السجلات حسبه"
                checked={prefs.sortedColumn}
                onChange={(v) => update({ sortedColumn: v })}
              />
            </Group>
          </CardContent>
        </Card>

        {/* ---------- المعاينة الحية ---------- */}
        <div className="lg:sticky lg:top-4 lg:self-start">
          <Card className="overflow-hidden rounded-3xl border-border/80 shadow-xs">
            <CardHeader className="border-b border-border/50 pb-4">
              <CardTitle className="flex items-center gap-2 text-base font-bold">
                <div className="rounded-xl bg-primary/10 p-2 text-primary">
                  <Table2 className="size-5" />
                </div>
                <div className="min-w-0">
                  <div>معاينة حية</div>
                  <div className="mt-0.5 text-xs font-normal text-muted-foreground">
                    {peek
                      ? "معاينة مؤقتة للنمط — اضغط عليه لاعتماده"
                      : "مرّر المؤشر على الصفوف، وجرّب الفرز من الترويسة"}
                  </div>
                </div>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 sm:p-4">
              <TableThemeScope
                options={previewOptions}
                className="panel-elevated overflow-clip rounded-2xl border border-border/70"
              >
                <DataTable
                  className="px-0"
                  columns={SAMPLE_COLUMNS}
                  rows={SAMPLE_ROWS}
                  rowKey={(r) => r.id}
                  sort={sort}
                  onSortChange={setSort}
                  onRowClick={() => undefined}
                  stickyHeader={false}
                  pageSize={0}
                />
              </TableThemeScope>
              <p className="mt-3 text-center text-[11px] text-muted-foreground">
                المعاينة تستخدم نفس مكوّن الجدول المستخدم في السجلات، فما تراه هنا هو ما ستراه في كل
                الشاشات.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  عناصر واجهة صغيرة                                                  */
/* ------------------------------------------------------------------ */

function Group({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ElementType;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-2.5 flex items-center gap-2 text-[13px] font-bold">
        <Icon className="size-4 text-muted-foreground" aria-hidden />
        {title}
      </h3>
      {children}
    </section>
  );
}

function ChoiceCard({
  selected,
  label,
  hint,
  onSelect,
  children,
}: {
  selected: boolean;
  label: string;
  hint?: string;
  onSelect: () => void;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl border p-2.5 text-start transition-all duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        selected
          ? "border-primary/60 bg-primary/[0.05] ring-1 ring-primary/25"
          : "border-border/70 bg-surface hover:border-border hover:bg-accent/30",
      )}
    >
      {children}
      <span className="min-w-0">
        <span className="flex items-center gap-1 text-xs font-semibold">
          <span className="truncate">{label}</span>
          {selected ? (
            <Check className="size-3 shrink-0 text-primary" strokeWidth={3} aria-hidden />
          ) : null}
        </span>
        {hint ? (
          <span className="mt-0.5 block truncate text-[10.5px] text-muted-foreground">{hint}</span>
        ) : null}
      </span>
    </button>
  );
}

function HeaderChoice({
  selected,
  label,
  hint,
  options,
  onSelect,
}: {
  selected: boolean;
  label: string;
  hint: string;
  options: TableThemeOptions;
  onSelect: () => void;
}) {
  return (
    <ChoiceCard selected={selected} label={label} hint={hint} onSelect={onSelect}>
      <TableThemeScope options={options} aria-hidden>
        <div className="overflow-hidden rounded-md border border-border/60">
          <div
            className="flex h-5 items-center gap-1.5 px-2"
            style={{
              background: "var(--tbl-head-bg)",
              borderBottom: "var(--tbl-head-border-w) solid var(--tbl-head-border)",
            }}
          >
            <span className="h-1 w-6 rounded-full" style={{ background: "var(--tbl-head-fg)" }} />
            <span
              className="h-1 w-4 rounded-full"
              style={{ background: "var(--tbl-head-fg)", opacity: 0.7 }}
            />
          </div>
          <div className="h-3" />
        </div>
      </TableThemeScope>
    </ChoiceCard>
  );
}

function Segmented<V extends string>({
  label,
  value,
  options,
  onChange,
  icon: Icon,
  className,
}: {
  label: string;
  value: V;
  options: { id: V; label: string; icon?: React.ElementType }[];
  onChange: (value: V) => void;
  icon?: React.ElementType;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-2", className)}>
      <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
        {label}
      </span>
      <div
        role="radiogroup"
        aria-label={label}
        className="inline-flex rounded-full border border-border/70 bg-surface-2/60 p-0.5"
      >
        {options.map((opt) => {
          const selected = opt.id === value;
          const OptIcon = opt.icon;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(opt.id)}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-all duration-150",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                selected
                  ? "bg-surface text-foreground shadow-sm ring-1 ring-border"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {OptIcon ? <OptIcon className="size-3.5" aria-hidden /> : null}
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  icon: Icon,
  className,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  icon?: React.ElementType;
  className?: string;
}) {
  const id = React.useId();
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-surface/60 px-3 py-2.5",
        className,
      )}
    >
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="flex items-center gap-1.5 text-xs font-semibold">
          {Icon ? <Icon className="size-3.5 text-muted-foreground" aria-hidden /> : null}
          {label}
        </span>
        {hint ? (
          <span className="mt-0.5 block text-[10.5px] text-muted-foreground">{hint}</span>
        ) : null}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
