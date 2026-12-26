import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { validateSavedReportName, type SavedReport } from "@/lib/reports/saved-reports/config";
import { cn } from "@/lib/utils";

export interface SaveReportDialogValues {
  name: string;
  isPinned: boolean;
  isDefault: boolean;
}

/** نافذة حفظ تقرير جديد أو تعديل اسم تقرير محفوظ وتثبيته وجعله افتراضيًا. */
export function SaveReportDialog({
  open,
  onOpenChange,
  title,
  existing,
  initial,
  editingId,
  saving,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  existing: SavedReport[];
  initial: SaveReportDialogValues;
  editingId?: string;
  saving: boolean;
  onSubmit: (values: SaveReportDialogValues) => Promise<unknown>;
}) {
  const [values, setValues] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setValues(initial);
      setError(null);
    }
    // القيم الأولى تُقرأ عند فتح النافذة فقط.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async () => {
    const problem = validateSavedReportName(values.name, existing, editingId);
    if (problem) return setError(problem);
    try {
      await onSubmit({ ...values, name: values.name.trim() });
      onOpenChange(false);
    } catch (err) {
      setError((err as Error).message || "تعذر حفظ التقرير");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            يُحفظ التقرير بالفترة والفلاتر والتجميع وطريقة العرض الحالية.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="saved-report-name">اسم التقرير</Label>
            <Input
              id="saved-report-name"
              autoFocus
              maxLength={80}
              value={values.name}
              onChange={(event) => setValues((v) => ({ ...v, name: event.target.value }))}
              aria-invalid={Boolean(error)}
            />
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>تثبيت في أعلى القائمة</span>
            <Switch
              checked={values.isPinned}
              onCheckedChange={(checked) => setValues((v) => ({ ...v, isPinned: checked }))}
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>يُفتح افتراضيًا عند دخول هذا المجال</span>
            <Switch
              checked={values.isDefault}
              onCheckedChange={(checked) => setValues((v) => ({ ...v, isDefault: checked }))}
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "جارٍ الحفظ…" : "حفظ"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * زر حفظ التقرير. نقطة على الأيقونة تعني «الإعدادات معدّلة» عن التقرير المحفوظ المفتوح
 * (أو عن الحالة الافتراضية). مع تقرير محفوظ مفتوح: حفظ التعديلات أو حفظ كتقرير جديد.
 */
export function SaveReportButton({
  reportTitle,
  reports,
  active,
  modified,
  saving,
  onSaveNew,
  onSaveChanges,
}: {
  reportTitle: string;
  reports: SavedReport[];
  active: SavedReport | null;
  modified: boolean;
  saving: boolean;
  onSaveNew: (values: SaveReportDialogValues) => Promise<unknown>;
  onSaveChanges: () => Promise<unknown>;
}) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const label = modified ? "حفظ التقرير (الإعدادات معدّلة)" : "حفظ التقرير";

  const icon = (
    <span className="relative inline-flex">
      <Save className="size-4" />
      {modified ? (
        <span
          aria-hidden
          className="absolute -end-1 -top-1 size-2 rounded-full bg-amber-500 ring-2 ring-card"
        />
      ) : null}
    </span>
  );

  const saveChanges = async () => {
    try {
      await onSaveChanges();
      toast.success("حُفظت التعديلات");
    } catch (err) {
      toast.error((err as Error).message || "تعذر حفظ التعديلات");
    }
  };

  return (
    <>
      {active ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label={label} title={label}>
              {icon}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!modified || saving} onSelect={() => void saveChanges()}>
              حفظ التعديلات على «{active.name}»
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialogOpen(true)}>
              حفظ كتقرير جديد…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={label}
          title={label}
          className={cn(modified && "border-amber-500/50")}
          onClick={() => setDialogOpen(true)}
        >
          {icon}
        </Button>
      )}
      <SaveReportDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title="حفظ التقرير"
        existing={reports}
        initial={{
          name: active ? `${active.name} (نسخة)` : reportTitle,
          isPinned: false,
          isDefault: false,
        }}
        saving={saving}
        onSubmit={async (values) => {
          await onSaveNew(values);
          toast.success("حُفظ التقرير");
        }}
      />
    </>
  );
}
