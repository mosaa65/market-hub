/**
 * هيكل تحميل ملف العميل/المورد — يحاكي تخطيط الصفحة الحقيقي (مسار التنقل،
 * بطاقة الهوية الجانبية، بطاقات الإجماليات، الرسم والفواتير المفتوحة، ثم
 * السجل) بموجة التحميل الموحدة `shimmer`، فتظهر الصفحة «تتشكّل» في مكانها
 * بدل مؤشر دوّار في فراغ، ولا يقفز التخطيط عند وصول البيانات.
 */
import { Skeleton } from "@/components/ui/skeleton";

export function ProfilePageSkeleton() {
  return (
    <div className="space-y-3 pb-8" aria-busy="true" aria-live="polite">
      {/* مسار التنقل */}
      <div className="flex items-center gap-2">
        <Skeleton className="h-3 w-14" />
        <Skeleton className="h-3 w-3 rounded-full" />
        <Skeleton className="h-3 w-28" />
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)]">
        {/* بطاقة الهوية */}
        <div className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm">
          <Skeleton className="h-16 rounded-none lg:h-20" />
          <div className="relative -mt-9 flex items-end gap-3 px-4 lg:-mt-11 lg:flex-col lg:items-center">
            <Skeleton className="size-[72px] shrink-0 rounded-full ring-4 ring-card lg:size-[88px]" />
            <div className="flex flex-1 flex-col gap-1.5 pb-1 lg:items-center">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-2.5 w-24" />
            </div>
          </div>
          <div className="mt-3 flex gap-1.5 px-4 lg:justify-center">
            <Skeleton className="h-4 w-12 rounded-full" />
            <Skeleton className="h-4 w-16 rounded-full" />
          </div>
          <div className="mt-4 grid grid-cols-4 gap-1 px-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex flex-col items-center gap-1.5">
                <Skeleton className="size-10 rounded-full" />
                <Skeleton className="h-2 w-9" />
              </div>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 px-4">
            <Skeleton className="h-9 rounded-xl" />
            <Skeleton className="h-9 rounded-xl" />
          </div>
          <div className="mt-4 space-y-4 border-t border-border/60 p-4">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-2.5 w-16" />
                <div className="flex items-center gap-2">
                  <Skeleton className="size-6 rounded-md" />
                  <Skeleton className="h-3 flex-1" />
                </div>
                <div className="flex items-center gap-2">
                  <Skeleton className="size-6 rounded-md" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-3">
          {/* بطاقات الإجماليات */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="space-y-2.5 rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm sm:p-4"
              >
                <div className="flex items-center gap-2">
                  <Skeleton className="size-7 rounded-lg" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <Skeleton className="h-6 w-28" />
                <div className="space-y-2 pt-1">
                  <div className="flex justify-between border-t border-border/40 pt-2">
                    <Skeleton className="h-2.5 w-14" />
                    <Skeleton className="h-2.5 w-10" />
                  </div>
                  <div className="flex justify-between border-t border-border/40 pt-2">
                    <Skeleton className="h-2.5 w-12" />
                    <Skeleton className="h-2.5 w-14" />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* الرسم + الفواتير المفتوحة */}
          <div className="grid gap-3 md:grid-cols-5">
            <div className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm md:col-span-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Skeleton className="size-7 rounded-lg" />
                  <div className="space-y-1.5">
                    <Skeleton className="h-3 w-28" />
                    <Skeleton className="h-2 w-20" />
                  </div>
                </div>
                <Skeleton className="h-5 w-20" />
              </div>
              <div className="mt-4 flex h-32 items-end gap-1.5" dir="ltr">
                {[38, 55, 30, 70, 46, 62, 28, 80, 52, 66, 44, 74].map((h, i) => (
                  <div key={i} className="flex h-full flex-1 items-end justify-center gap-[2px]">
                    <Skeleton
                      className="w-[42%] max-w-[11px] rounded-b-none"
                      style={{ height: `${h}%` }}
                    />
                    <Skeleton
                      className="w-[42%] max-w-[11px] rounded-b-none opacity-60"
                      style={{ height: `${h * 0.7}%` }}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-2.5 rounded-2xl border border-border/70 bg-card p-4 shadow-sm md:col-span-2">
              <div className="flex items-center justify-between">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-4 w-16" />
              </div>
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Skeleton className="h-3 w-12" />
                  <Skeleton className="h-3 w-14" />
                  <Skeleton className="ms-auto h-3 w-16" />
                </div>
              ))}
            </div>
          </div>

          {/* السجل */}
          <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
            <div className="space-y-2.5 border-b border-border/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-8 w-56 rounded-full" />
              </div>
              <div className="flex gap-1.5">
                {[44, 60, 56, 70].map((w, i) => (
                  <Skeleton key={i} className="h-6 rounded-full" style={{ width: w }} />
                ))}
              </div>
            </div>
            <div className="divide-y divide-border/40">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="flex items-center gap-2.5 px-3 py-2.5">
                  <Skeleton className="size-8 shrink-0 rounded-lg" />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-3 w-32" />
                    <Skeleton className="h-2 w-20" />
                  </div>
                  <Skeleton className="h-3 w-20" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
