/**
 * عناصر إشعار «الخطوة التالية» بين مراحل المطحنة (الاستلام ← الطحن ← التسليم).
 *
 * الإشعار نفسه إشعار النظام العادي (`toast.success`) بنفس المقاس والتراكم
 * والسحب والإغلاق — هنا فقط الأيقونة المميّزة وزر الانتقال الأيقوني الصغير
 * الذي يوضع في خانة الإجراء، فلا يتّسع الإشعار ولا يطول بأزرار نصية.
 */
import { ArrowLeft, Truck, Wheat } from "lucide-react";

export type MillingNextStepKind = "milling" | "delivery";

/** شارة أيقونة الإشعار بنفس قياس شارات النظام (28px) مع رمز المرحلة التالية. */
export function MillingNextStepIcon({ kind }: { kind: MillingNextStepKind }) {
  const Icon = kind === "delivery" ? Truck : Wheat;
  return (
    <div className="vortex-toast-icon-badge vortex-toast-icon-milling">
      <Icon className="size-4 shrink-0" strokeWidth={2.3} />
    </div>
  );
}

/** زر الانتقال: أيقونة فقط، والنص في التلميح وقارئ الشاشة. */
export function MillingNextStepAction({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      data-button=""
      onClick={onClick}
      title={label}
      aria-label={label}
      className="vortex-toast-icon-action"
    >
      <ArrowLeft className="size-4 rotate-180 rtl:rotate-0" strokeWidth={2.4} />
    </button>
  );
}
