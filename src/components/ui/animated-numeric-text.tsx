"use client";

import { useAnimatedNumericText } from "@/hooks/use-count-up";

/**
 * يعرض نصًا رقميًا بحركة العدّاد الموحدة لبطاقات النظام (مثل بطاقات الكشوفات).
 * الأبناء نص أو رقم؛ أي محتوى غير رقمي يُعرض كما هو.
 */
export function AnimatedNumericText({
  children,
  paused = false,
  enabled = true,
}: {
  children: string | number;
  paused?: boolean;
  enabled?: boolean;
}) {
  const { text } = useAnimatedNumericText(String(children), { paused, enabled });
  return <>{text}</>;
}
