import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/sonner";
import { formatLuxuryDate } from "@/lib/format-preferences";
import { createPaymentReminder, PAYMENT_REMINDERS_QUERY_KEY } from "./api";
import type { DueReminderDraft, ReminderSourceKind } from "./schedule";

/**
 * يحفظ تذكير الاستحقاق بعد نجاح المستند. لا يرمي أبداً: فشل التذكير لا يعني
 * فشل الفاتورة (فهي محفوظة فعلاً)، فنقول ذلك صراحة للمستخدم.
 */
export async function persistDueReminderAfterSave(options: {
  draft: DueReminderDraft | null;
  salesInvoiceId: string | null | undefined;
  remaining: number;
  sourceKind: ReminderSourceKind;
  sourceDocumentId?: string | null;
  sourceDocumentNumber?: string | null;
  isRtl: boolean;
  queryClient?: QueryClient;
}): Promise<boolean> {
  const { draft, salesInvoiceId, remaining, isRtl } = options;
  if (!draft || !salesInvoiceId) return false;
  if (!(Number(remaining) > 0.004)) {
    // الرصيد الدائن غطّى المتبقي على الخادم؛ لا معنى لتذكير.
    toast.info(
      isRtl
        ? "لم يُضبط تذكير: سُدد المتبقي بالكامل من رصيد العميل."
        : "No reminder set: the customer's credit covered the balance.",
    );
    return false;
  }
  try {
    await createPaymentReminder({
      salesInvoiceId,
      draft,
      sourceKind: options.sourceKind,
      sourceDocumentId: options.sourceDocumentId,
      sourceDocumentNumber: options.sourceDocumentNumber,
      knownRemaining: remaining,
    });
    void options.queryClient?.invalidateQueries({ queryKey: PAYMENT_REMINDERS_QUERY_KEY });
    toast.success(
      isRtl
        ? `🔔 سيُذكّرك النظام بالتحصيل يوم ${formatLuxuryDate(draft.dueDate).full}`
        : `🔔 Reminder set for ${draft.dueDate}`,
    );
    return true;
  } catch (error) {
    toast.error(
      isRtl
        ? `حُفظ المستند، لكن تعذر حفظ تذكير الاستحقاق: ${error instanceof Error ? error.message : ""}`
        : `Document saved, but the reminder failed: ${error instanceof Error ? error.message : ""}`,
    );
    return false;
  }
}
