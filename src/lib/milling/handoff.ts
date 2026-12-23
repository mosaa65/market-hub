/**
 * تسليم السياق بين مراحل المطحنة: الاستلام ← الطحن ← التسليم.
 *
 * بعد الاستلام أو الطحن يظهر إشعار نظام عادي (دقيقتان) بزر أيقوني للانتقال.
 * عند الضغط تُحفظ بيانات المرحلة (العميل، المستودع، الأصناف والكميات) في
 * sessionStorage تحت معرّف قصير يُمرَّر في الرابط، فتقرؤه الشاشة التالية مرة
 * واحدة وتجهّز النموذج كاملاً.
 */
import { createElement } from "react";
import { toast } from "@/components/ui/sonner";
import {
  MillingNextStepAction,
  MillingNextStepIcon,
} from "@/components/milling/milling-next-step-toast";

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
 * إشعار نجاح عادي (نفس مقاس وتراكم إشعارات النظام) يبقى دقيقتين، بأيقونة
 * المرحلة التالية وزر انتقال أيقوني صغير؛ الإغلاق بزر الإغلاق الموحّد أو السحب.
 */
export function showMillingNextStepToast(opts: {
  id: string;
  title: string;
  /** تفاصيل قصيرة (العميل، رقم السند...) تُعرض في سطر الوصف مفصولة بنقطة. */
  details?: Array<string | null | undefined | false>;
  actionLabel: string;
  onAction: () => void;
  /** المرحلة التالية لاختيار الأيقونة (افتراضياً الطحن). */
  kind?: "milling" | "delivery";
}) {
  const details = (opts.details ?? []).filter((d): d is string => Boolean(d));
  const kind = opts.kind ?? "milling";
  const id = opts.id;
  toast.success(opts.title, {
    id,
    description: details.length ? details.join(" · ") : undefined,
    duration: MILLING_NEXT_STEP_TOAST_MS,
    icon: createElement(MillingNextStepIcon, { kind }),
    className: "vortex-toast-next-step",
    action: createElement(MillingNextStepAction, {
      label: opts.actionLabel,
      onClick: () => {
        opts.onAction();
        toast.dismiss(id);
      },
    }),
  });
}
