/**
 * تسليم السياق بين مراحل المطحنة: الاستلام ← الطحن ← التسليم.
 *
 * بعد الاستلام أو الطحن يظهر إشعار (دقيقتان) بزر للانتقال للمرحلة التالية.
 * عند الضغط تُحفظ بيانات المرحلة (العميل، المستودع، الأصناف والكميات) في
 * sessionStorage تحت معرّف قصير يُمرَّر في الرابط، فتقرؤه الشاشة التالية مرة
 * واحدة وتجهّز النموذج كاملاً.
 */
import { createElement } from "react";
import { toast } from "@/components/ui/sonner";
import { MillingNextStepToast } from "@/components/milling/milling-next-step-toast";

export type MillingHandoffTarget = "milling" | "delivery";

export interface MillingHandoffLine {
  itemId: string;
  bags: number;
  kg: number;
}

export interface MillingHandoff {
  id: string;
  target: MillingHandoffTarget;
  customerId: string;
  warehouseId: string;
  lines: MillingHandoffLine[];
  createdAt: number;
}

const STORAGE_PREFIX = "vortex:milling-handoff:";
/** مدة صلاحية بيانات التجهيز (أطول من مدة الإشعار لتغطية بطء الانتقال). */
const HANDOFF_TTL_MS = 30 * 60 * 1000;
/** مدة بقاء إشعار الانتقال للمرحلة التالية. */
export const MILLING_NEXT_STEP_TOAST_MS = 2 * 60 * 1000;

const memoryStore = new Map<string, MillingHandoff>();

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function saveMillingHandoff(input: Omit<MillingHandoff, "id" | "createdAt">): string {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const record: MillingHandoff = {
    ...input,
    lines: input.lines.filter((l) => l.itemId && (l.bags > 0 || l.kg > 0)),
    id,
    createdAt: Date.now(),
  };
  memoryStore.set(id, record);
  try {
    storage()?.setItem(STORAGE_PREFIX + id, JSON.stringify(record));
  } catch {
    /* التخزين ممتلئ أو معطّل — تكفي الذاكرة */
  }
  return id;
}

/** يقرأ بيانات التجهيز للشاشة المطلوبة (بدون حذفها حتى تُطبّق فعلياً). */
export function readMillingHandoff(
  id: string | undefined | null,
  target: MillingHandoffTarget,
): MillingHandoff | null {
  if (!id) return null;
  let record = memoryStore.get(id) ?? null;
  if (!record) {
    try {
      const raw = storage()?.getItem(STORAGE_PREFIX + id);
      record = raw ? (JSON.parse(raw) as MillingHandoff) : null;
    } catch {
      record = null;
    }
  }
  if (!record || record.target !== target) return null;
  if (Date.now() - record.createdAt > HANDOFF_TTL_MS) {
    clearMillingHandoff(id);
    return null;
  }
  return record;
}

export function clearMillingHandoff(id: string | undefined | null) {
  if (!id) return;
  memoryStore.delete(id);
  try {
    storage()?.removeItem(STORAGE_PREFIX + id);
  } catch {
    /* ignore */
  }
}

/**
 * إشعار نجاح يبقى دقيقتين بزر للانتقال إلى المرحلة التالية وزر «إخفاء».
 * يظهر في موضع الإشعارات المعتمد في التطبيق (أعلى اليمين افتراضياً) بتصميم أفقي
 * مدمج: التفاصيل شرائح قصيرة، والأزرار في صف واحد أسفل البطاقة.
 */
export function showMillingNextStepToast(opts: {
  id: string;
  title: string;
  /** تفاصيل قصيرة تُعرض كشرائح (العميل، رقم السند...). */
  details?: Array<string | null | undefined | false>;
  actionLabel: string;
  onAction: () => void;
}) {
  const details = (opts.details ?? []).filter((d): d is string => Boolean(d));
  toast.custom(
    (toastId) =>
      createElement(MillingNextStepToast, {
        title: opts.title,
        details,
        actionLabel: opts.actionLabel,
        onAction: () => {
          opts.onAction();
          toast.dismiss(toastId);
        },
        onDismiss: () => toast.dismiss(toastId),
      }),
    { id: opts.id, duration: MILLING_NEXT_STEP_TOAST_MS, unstyled: true },
  );
}
