/**
 * فتح جلسة كاشير (E8): اختيار الصندوق وعهدة افتتاحية لكل عملة.
 */
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/sonner";
import { useCashboxes } from "@/hooks/use-cashboxes";
import { useBaseCurrency } from "@/hooks/use-base-currency";
import { useOpenCashierSession } from "@/hooks/use-cashier-sessions";
import { buildOpeningFloats } from "@/lib/cashier/sessions";
import {
  CurrencyAmountRows,
  nextCurrencyRowKey,
  type CurrencyAmountRow,
} from "./currency-amount-rows";

export function OpenSessionDialog({
  open,
  onOpenChange,
  defaultCashboxId,
  isAr,
  onOpened,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultCashboxId?: string | null;
  isAr: boolean;
  onOpened?: (result: { sessionId: string; sessionNumber: string }) => void;
}) {
  const { activeCashboxes } = useCashboxes();
  const base = useBaseCurrency();
  const openSession = useOpenCashierSession();
  const [cashboxId, setCashboxId] = useState<string>("");
  const [rows, setRows] = useState<CurrencyAmountRow[]>([]);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setCashboxId(defaultCashboxId ?? activeCashboxes[0]?.id ?? "");
    setRows([{ key: nextCurrencyRowKey(), currencyCode: base.code, amount: null }]);
    setNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function submit() {
    if (!cashboxId) {
      toast.error(isAr ? "اختر الصندوق" : "Choose a cashbox");
      return;
    }
    const built = buildOpeningFloats(
      rows.map((r) => ({ currencyCode: r.currencyCode, amount: r.amount })),
      isAr ? "ar" : "en",
    );
    if (!built.ok) {
      toast.error(built.message);
      return;
    }
    try {
      const result = await openSession.mutateAsync({
        cashboxId,
        floats: built.floats,
        note: note.trim() || null,
      });
      toast.success(
        isAr ? `فُتحت الجلسة ${result.sessionNumber}` : `Session ${result.sessionNumber} opened`,
      );
      onOpened?.(result);
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : isAr ? "تعذّر فتح الجلسة" : "Could not open session",
      );
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" dir={isAr ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>{isAr ? "فتح جلسة كاشير" : "Open cashier session"}</DialogTitle>
          <DialogDescription>
            {isAr
              ? "سجّل العهدة الموجودة في الدرج لكل عملة قبل بدء البيع."
              : "Record the float in the drawer for each currency before selling."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-muted-foreground">
              {isAr ? "الصندوق" : "Cashbox"}
            </span>
            <select
              value={cashboxId}
              onChange={(e) => setCashboxId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-2 text-sm"
            >
              {activeCashboxes.length === 0 && (
                <option value="">{isAr ? "لا توجد صناديق نشطة" : "No active cashboxes"}</option>
              )}
              {activeCashboxes.map((box) => (
                <option key={box.id} value={box.id}>
                  {box.name_ar}
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1">
            <span className="text-xs font-semibold text-muted-foreground">
              {isAr ? "العهدة الافتتاحية لكل عملة" : "Opening float per currency"}
            </span>
            <CurrencyAmountRows
              rows={rows}
              onChange={setRows}
              baseCurrency={base.code}
              isAr={isAr}
              amountLabel={isAr ? "المبلغ" : "Amount"}
            />
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-muted-foreground">
              {isAr ? "ملاحظة (اختياري)" : "Note (optional)"}
            </span>
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={500}
            />
          </label>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={openSession.isPending}
          >
            {isAr ? "إلغاء" : "Cancel"}
          </Button>
          <Button onClick={submit} disabled={openSession.isPending || !cashboxId}>
            {openSession.isPending && <Loader2 className="size-4 animate-spin" />}
            {isAr ? "فتح الجلسة" : "Open session"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
