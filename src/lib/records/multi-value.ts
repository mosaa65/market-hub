/**
 * قيمة فلتر «اختيار متعدد» داخل `FilterValues`.
 *
 * `FilterValues` تحفظ النص أو الفترة فقط، فتُحفظ المعرّفات المختارة نصًّا
 * مفصولًا بفواصل. هكذا يبقى عدّاد الفلاتر ومسحها وحفظها في الرابط كما هي
 * لكل الشاشات، بلا نوع جديد في العقد المشترك.
 */
export function decodeMultiValue(value: unknown): string[] {
  if (typeof value !== "string" || !value) return [];
  return Array.from(
    new Set(
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  );
}

export function encodeMultiValue(ids: readonly string[]): string | undefined {
  const unique = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
  return unique.length > 0 ? unique.join(",") : undefined;
}
