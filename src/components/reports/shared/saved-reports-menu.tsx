import { useState } from "react";
import { Bookmark, Check, MoreHorizontal, Pin, Star, Trash2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ReportRegistry } from "@/lib/reports/registry";
import type { SavedReport } from "@/lib/reports/saved-reports/config";
import { SaveReportDialog, type SaveReportDialogValues } from "./save-report-button";

/** قائمة «تقاريري المحفوظة» بجانب عنوان التقرير: فتح، وتعديل، وحذف، وتثبيت، وافتراضي. */
export function SavedReportsMenu({
  reports,
  active,
  saving,
  onOpen,
  onUpdate,
  onDelete,
}: {
  reports: SavedReport[];
  active: SavedReport | null;
  saving: boolean;
  onOpen: (saved: SavedReport) => void;
  onUpdate: (saved: SavedReport, patch: Partial<SaveReportDialogValues>) => Promise<unknown>;
  onDelete: (saved: SavedReport) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState<SavedReport | null>(null);
  const [deleting, setDeleting] = useState<SavedReport | null>(null);

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toast.success(done);
    } catch (err) {
      toast.error((err as Error).message || "تعذر تنفيذ العملية");
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label="تقاريري المحفوظة">
            <Bookmark className="size-4" />
            <span className="hidden max-w-40 truncate sm:inline">
              {active ? active.name : "تقاريري المحفوظة"}
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuLabel>تقاريري المحفوظة</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {reports.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              لا توجد تقارير محفوظة في هذا المجال. اضبط التقرير ثم اضغط زر الحفظ.
            </p>
          ) : (
            reports.map((saved) => (
              <div key={saved.id} className="flex items-center gap-1">
                <DropdownMenuItem className="min-w-0 flex-1" onSelect={() => onOpen(saved)}>
                  <span className="grid size-4 shrink-0 place-items-center">
                    {saved.id === active?.id ? <Check className="size-3.5" /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{saved.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {ReportRegistry.get(saved.reportId)?.titleAr ?? "تقرير غير متاح"}
                    </span>
                  </span>
                  {saved.isPinned ? <Pin className="size-3.5 text-muted-foreground" /> : null}
                  {saved.isDefault ? (
                    <Star className="size-3.5 fill-current text-amber-500" />
                  ) : null}
                </DropdownMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`خيارات «${saved.name}»`}
                      className="shrink-0"
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setEditing(saved)}>
                      <Pencil className="size-4" /> تعديل
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        void run(
                          () => onUpdate(saved, { isPinned: !saved.isPinned }),
                          saved.isPinned ? "أُلغي التثبيت" : "ثُبّت التقرير",
                        )
                      }
                    >
                      <Pin className="size-4" /> {saved.isPinned ? "إلغاء التثبيت" : "تثبيت"}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        void run(
                          () => onUpdate(saved, { isDefault: !saved.isDefault }),
                          saved.isDefault ? "لم يعد افتراضيًا" : "أصبح التقرير الافتراضي",
                        )
                      }
                    >
                      <Star className="size-4" />{" "}
                      {saved.isDefault ? "إلغاء الافتراضي" : "جعله افتراضيًا"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onSelect={() => setDeleting(saved)}
                    >
                      <Trash2 className="size-4" /> حذف
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <SaveReportDialog
        open={Boolean(editing)}
        onOpenChange={(open) => !open && setEditing(null)}
        title="تعديل التقرير المحفوظ"
        existing={reports}
        editingId={editing?.id}
        initial={{
          name: editing?.name ?? "",
          isPinned: editing?.isPinned ?? false,
          isDefault: editing?.isDefault ?? false,
        }}
        saving={saving}
        onSubmit={async (values) => {
          if (!editing) return;
          await onUpdate(editing, values);
          toast.success("حُفظ التعديل");
        }}
      />

      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف «{deleting?.name}»؟</AlertDialogTitle>
            <AlertDialogDescription>
              يُحذف التقرير المحفوظ فقط، ولا تتأثر أي بيانات في النظام.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = deleting;
                setDeleting(null);
                if (target) void run(() => onDelete(target), "حُذف التقرير");
              }}
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
