import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * المسار القديم الموحّد للسجلات — أُبقي لتوافق الروابط المحفوظة فقط ويحوِّل فوراً
 * إلى الشاشة المستقلة المناسبة (سجلات الاستلام افتراضياً).
 */
export const Route = createFileRoute("/_app/milling/records")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { customerId?: string; type?: "intake" | "delivery" } => ({
    customerId: typeof search.customerId === "string" ? search.customerId : undefined,
    type: search.type === "intake" || search.type === "delivery" ? search.type : undefined,
  }),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: search.type === "delivery" ? "/milling/delivery-records" : "/milling/intake-records",
      search: search.customerId ? { customerId: search.customerId } : {},
      replace: true,
    });
  },
});
