/**
 * إغلاق جلسة الكاشير (E8): عدّ فعلي لكل عملة من عملات الجلسة. الخادم يحسب
 * المتوقع (العهدة + التحصيلات النقدية على الصندوق خلال الجلسة) والفرق لكل عملة.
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
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { useBaseCurrency } from "@/hooks/use-base-currency";
import { useCloseCashierSession } from "@/hooks/use-cashier-sessions";
import { buildClosingCounts, sessionCurrencies, type CashierSession } from "@/lib/cashier/sessions";
import {
  CurrencyAmountRows,
  nextCurrencyRowKey,
  type CurrencyAmountRow,
} from "./currency-amount-rows";

export function CloseSessionDialog({
  session,
  open,
  onOpenChange,
  isAr,
  onClosed,
}: {
  session: CashierSession;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAr: boolean;
  onClosed?: () => void;
}) {
  const base = useBaseCurrency();
  const closeSession = useCloseCashierSession();
  const [rows, setRows] = useState<CurrencyAmountRow[]>([]);
  const [note, setNote] = useState("");
  const currencies = sessionCurrencies(session, base.code);

  useEffect(() => {
    if (!open) return;
    const floatBy = new Map(session.lines.map((l) => [l.currency_code, l.opening_float]));
    setRows(
      currencies.map((ccy) => ({
        key: nextCurrencyRowKey(),
        currencyCode: ccy,
        amount: null,
        locked: true,
        hint: isAr
          ? `العهدة عند الفتح: ${toSystemDigits(money(floatBy.get(ccy) ?? 0))} ${ccy}`
          : `Opening float: ${money(floatBy.get(ccy) ?? 0)} ${ccy}`,
      })),
    );
    setNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session.id]);

  async function submit() {
    const built = buildClosingCounts(
      currencies,
      rows.map((r) => ({ currencyCode: r.currencyCode, amount: r.amount })),
      isAr ? "ar" : "en",
    );
    if (!built.ok) {
      toast.error(built.message);
      return;
    }
    try {
      const result = await closeSession.mutateAsync({
        sessionId: session.id,
        counts: built.counts,
        note: note.trim() || null,
      });
      const off = result.variances.filter((v) => Math.round(v.variance * 100) !== 0);
      toast.success(
        off.length === 0
          ? isAr
            ? `أُغلقت الجلسة ${result.sessionNumber} — العدّ مطابق`
            : `Session ${result.sessionNumber} closed — count matches`
          : isAr
            ? `أُغلقت الجلسة ${result.sessionNumber} — فروقات في ${off.map((v) => v.currencyCode).join("، ")} بانتظار اعتماد المدير`
            : `Session ${result.sessionNumber} closed — variances in ${off.map((v) => v.currencyCode).join(", ")} await approval`,
      );
      onClosed?.();
      onOpenChange(false);
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : isAr
            ? "تعذّر إغلاق الجلسة"
            : "Could not close session",
      );
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" dir={isAr ? "rtl" : "ltr"}>
        <DialogHeader>
          <DialogTitle>
            {isAr
              ? `إغلاق الجلسة ${session.session_number}`
              : `Close session ${session.session_number}`}
          </DialogTitle>
          <DialogDescription>
            {isAr
              ? "عُدّ النقد في الدرج وأدخل المبلغ لكل عملة. اكتب 0 للعملة غير الموجودة."
              : "Count the cash in the drawer and enter the amount per currency. Type 0 if none."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <CurrencyAmountRows
            rows={rows}
            onChange={setRows}
            baseCurrency={base.code}
            isAr={isAr}
            allowAdd
            amountLabel={isAr ? "المعدود" : "Counted"}
          />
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
            disabled={closeSession.isPending}
          >
            {isAr ? "إلغاء" : "Cancel"}
          </Button>
          <Button onClick={submit} disabled={closeSession.isPending}>
            {closeSession.isPending && <Loader2 className="size-4 animate-spin" />}
            {isAr ? "إغلاق وحساب الفرق" : "Close & compute variance"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
