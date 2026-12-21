/**
 * عرض رقم الهاتف داخل واجهة عربية (RTL).
 *
 * رقم مثل "+967 771 234 567" يُقرأ من اليسار لليمين. إن وُضع كما هو داخل فقرة
 * عربية تنقلب مجموعاته ويهاجر رمز «+» إلى الطرف الآخر ("567 234 771 967+").
 * هذا المكوّن يعزل الرقم باتجاه LTR ويطبّق نمط الأرقام المختار في الإعدادات،
 * دون أن يغيّر محاذاة الخلية أو البطاقة المحيطة.
 *
 * المكوّن الموحد لأرقام هواتف العملاء والموردين والموظفين والمستخدمين في
 * تفاصيل الفواتير والسجلات والملفات.
 */
import { cn } from "@/lib/utils";
import { formatPhoneForDisplay } from "@/lib/phone-utils";

export function PhoneText({
  phone,
  className,
}: {
  phone: string | null | undefined;
  className?: string;
}) {
  if (!phone) return null;
  return (
    <bdi dir="ltr" className={cn("[unicode-bidi:isolate] tabular-nums", className)}>
      {formatPhoneForDisplay(phone)}
    </bdi>
  );
}
