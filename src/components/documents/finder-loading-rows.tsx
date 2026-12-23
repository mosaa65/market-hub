/**
 * صفوف هيكلية لقائمة نتائج باحث الأصناف أثناء أول تحميل للكتالوج — بدل قائمة
 * فارغة توحي بعدم وجود أصناف.
 */
export function FinderLoadingRows({
  isRtl,
  rows = 4,
  label,
}: {
  isRtl: boolean;
  rows?: number;
  /** نص قارئ الشاشة — افتراضياً «جارٍ تحميل الأصناف». */
  label?: string;
}) {
  return (
    <div className="p-1.5" role="status" aria-live="polite">
      <span className="sr-only">{label ?? (isRtl ? "جارٍ تحميل الأصناف…" : "Loading items…")}</span>
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          className="flex items-center gap-3 rounded-xl px-2.5 py-2 animate-in fade-in-0 fill-mode-both duration-300"
          style={{ animationDelay: `${index * 60}ms` }}
        >
          <span className="size-9 shrink-0 animate-pulse rounded-full bg-muted" />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span
              className="h-3 animate-pulse rounded-full bg-muted"
              style={{ width: `${72 - index * 9}%` }}
            />
            <span className="h-2.5 w-1/3 animate-pulse rounded-full bg-muted/70" />
          </span>
          <span className="h-3.5 w-14 shrink-0 animate-pulse rounded-full bg-muted" />
        </div>
      ))}
    </div>
  );
}
