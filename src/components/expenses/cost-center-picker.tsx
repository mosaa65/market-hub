import { useMemo, useState, useRef } from "react";
import { Check, ChevronDown, Building2, Sparkles, Plus, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import { saveExpenseDimensionFn } from "@/functions/expenses/save-expense-dimension";
import { toast } from "sonner";

export interface CostCenterOption {
  id: string;
  name: string;
  name_ar?: string | null;
  code?: string | null;
}

interface CostCenterPickerProps {
  options: CostCenterOption[];
  value: string;
  onChange: (value: string) => void;
  lang?: string;
  label?: string;
  emptyLabel?: string;
  className?: string;
  disabled?: boolean;
  onAddNew?: () => void;
  compactOnSmall?: boolean;
}

export function CostCenterPicker({
  options,
  value,
  onChange,
  lang = "ar",
  label,
  emptyLabel,
  className = "",
  disabled = false,
  onAddNew,
  compactOnSmall = false,
}: CostCenterPickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isArabic = lang === "ar";
  const selected = options.find((option) => option.id === value);
  const fallbackLabel = emptyLabel ?? (isArabic ? "اختر مركز التكلفة…" : "Select cost center…");
  const defaultLabel = label ?? (isArabic ? "مركز التكلفة" : "Cost Center");

  const select = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
    if (triggerRef.current) {
      requestAnimationFrame(() => {
        moveFieldFocus(triggerRef.current!, "next");
      });
    }
  };

  const { pinned, regular } = useMemo(() => {
    const isServiceCenter = (opt: CostCenterOption) =>
      opt.code?.trim().toUpperCase() === "MILLING-SERVICE" ||
      [opt.name, opt.name_ar].some((n) =>
        ["خدمة الطحن", "milling service"].includes(n?.trim().toLocaleLowerCase("ar") ?? ""),
      );
    const pinnedOptions = options.filter(isServiceCenter);
    const rest = options.filter((opt) => !isServiceCenter(opt));
    return { pinned: pinnedOptions, regular: rest };
  }, [options]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          role="combobox"
          aria-label={defaultLabel}
          aria-expanded={open}
          data-form-nav
          onKeyDown={(e) => {
            if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              setOpen(true);
            }
          }}
          disabled={disabled}
          className={cn(
            "group h-10 min-w-0 w-full justify-between items-center gap-2 rounded-2xl border border-primary/20 bg-primary/[0.035] px-2.5 text-start shadow-xs transition hover:border-primary/50 hover:bg-primary/[0.07]",
            compactOnSmall && "w-11 px-2 sm:w-auto sm:min-w-40 sm:px-2.5",
            disabled && "cursor-not-allowed opacity-60",
            className,
          )}
        >
          {/* الجانب الأيمن: أيقونة المركز + اسم المركز */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary shadow-2xs">
              <Building2 className="size-4" />
            </span>
            <span
              className={cn(
                "truncate text-xs font-bold text-foreground leading-normal",
                compactOnSmall && "hidden sm:inline",
              )}
            >
              {selected ? selected.name_ar || selected.name : fallbackLabel}
            </span>
          </div>

          {/* الجانب الأيسر: شارة رمز المركز إن وجد + سهم منسدل */}
          <div className="flex shrink-0 items-center gap-1.5">
            {selected?.code && (
              <span
                className={cn(
                  "rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary shadow-2xs font-mono",
                  compactOnSmall && "hidden sm:inline",
                )}
              >
                {selected.code}
              </span>
            )}
            <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
              <ChevronDown
                className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
              />
            </span>
          </div>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align={isArabic ? "end" : "start"}
        sideOffset={5}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          searchInputRef.current?.focus();
        }}
        collisionPadding={{ top: 12, bottom: 12, left: 12, right: 12 }}
        sticky="always"
        avoidCollisions
        className="max-h-[min(28rem,70dvh)] w-[min(340px,calc(100vw-1rem))] overflow-hidden rounded-2xl border-border/70 bg-popover p-0 shadow-2xl"
      >
        {/* الترويسة */}
        <div className="flex items-center justify-between border-b border-border/70 bg-gradient-to-b from-primary/[0.12] via-primary/[0.04] to-transparent px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/15 text-primary">
              <Building2 className="size-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold text-foreground">
                {isArabic ? "مراكز التكلفة" : "Cost Centers"}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {isArabic ? "اختر المركز المحمّل عليه النشاط" : "Select cost center"}
              </span>
            </span>
          </div>
          <span className="shrink-0 rounded-full border border-border/70 bg-background/80 px-2 py-1 text-[10px] font-medium text-muted-foreground">
            {options.length}
          </span>
        </div>

        {/* مركز خدمة الطحن المثبت إن وجد */}
        {pinned.length > 0 && (
          <div className="border-b border-border/70 bg-gradient-to-b from-primary/[0.08] to-transparent p-1.5">
            <div className="mb-1 flex items-center gap-1 px-1.5 text-[10px] font-semibold uppercase tracking-wide text-primary/80">
              <Sparkles className="size-3" />
              {isArabic ? "مركز خدمة الطحن" : "Milling Service Center"}
            </div>
            {pinned.map((option) => {
              const active = value === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => select(option.id)}
                  className={cn(
                    "flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-start text-xs font-semibold transition",
                    active
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "bg-background/80 text-foreground hover:bg-muted",
                  )}
                >
                  <span className="truncate">{option.name_ar || option.name}</span>
                  {active && <Check className="size-4 shrink-0" />}
                </button>
              );
            })}
          </div>
        )}

        <Command className="rounded-none border-none bg-transparent">
          <CommandInput
            ref={searchInputRef}
            placeholder={isArabic ? "ابحث باسم أو رمز المركز…" : "Search cost centers…"}
            className="h-10 text-xs"
          />
          <CommandList className="max-h-56 p-1.5">
            <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
              {isArabic ? "لا يوجد مركز تكلفة مطابق" : "No cost center found"}
            </CommandEmpty>
            {regular.map((option) => {
              const active = value === option.id;
              return (
                <CommandItem
                  key={option.id}
                  value={`${option.name} ${option.name_ar || ""} ${option.code || ""}`}
                  onSelect={() => select(option.id)}
                  className={cn(
                    "flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-medium cursor-pointer",
                    active && "bg-primary text-primary-foreground font-semibold",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="truncate">{option.name_ar || option.name}</span>
                    {option.code && (
                      <span className="rounded bg-muted/70 px-1 py-0.5 text-[10px] font-mono text-muted-foreground">
                        {option.code}
                      </span>
                    )}
                  </div>
                  {active && <Check className="size-3.5 shrink-0" />}
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>

        {onAddNew && (
          <div className="border-t border-border/70 p-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setOpen(false);
                onAddNew();
              }}
              className="w-full justify-center gap-2 rounded-xl text-xs font-bold text-primary hover:bg-primary/10"
            >
              <Plus className="size-3.5" />
              {isArabic ? "إضافة مركز تكلفة جديد" : "Add new cost center"}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** حوار سريع لإنشاء مركز تكلفة جديد بنقرة واحدة */
export function QuickCostCenterDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (newCenter: CostCenterOption) => void;
}) {
  const [nameAr, setNameAr] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!nameAr.trim() && !name.trim()) {
      toast.error("أدخل اسم مركز التكلفة على الأقل");
      return;
    }
    setSaving(true);
    try {
      const result = await saveExpenseDimensionFn({
        data: {
          kind: "cost_center",
          code: code.trim() || undefined,
          name: name.trim() || nameAr.trim(),
          nameAr: nameAr.trim() || name.trim(),
          isActive: true,
        },
      });
      const row = (result as { row?: any })?.row ?? (result as any);
      toast.success("تم إنشاء مركز التكلفة بنجاح");
      setNameAr("");
      setName("");
      setCode("");
      onOpenChange(false);
      if (row?.id) {
        onCreated?.({
          id: row.id,
          name: row.name,
          name_ar: row.name_ar,
          code: row.code,
        });
      }
    } catch (err: any) {
      toast.error(err?.message || "تعذر حفظ مركز التكلفة");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <Building2 className="size-5 text-primary" />
            إضافة مركز تكلفة جديد
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            أدخل بيانات مركز التكلفة ليُستخدم فورًا في المصروفات والتشغيلة.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSave} className="space-y-3.5 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="cc-name-ar" className="text-xs font-semibold">
              الاسم بالعربية *
            </Label>
            <Input
              id="cc-name-ar"
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              placeholder="مثال: قسم التعبئة والتغليف"
              className="h-10 rounded-xl"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cc-code" className="text-xs font-semibold">
              الرمز (اختياري)
            </Label>
            <Input
              id="cc-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="مثال: PACK-01"
              className="h-10 rounded-xl font-mono text-xs uppercase"
            />
          </div>
          <DialogFooter className="mt-4 gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="rounded-xl text-xs"
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              disabled={saving || (!nameAr.trim() && !name.trim())}
              className="gap-2 rounded-xl text-xs font-bold"
            >
              {saving ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              حفظ واختيار
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
