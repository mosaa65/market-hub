/**
 * /supplier-ledger — أُزيلت صفحة «دفتر أستاذ الموردين وسندات الصرف».
 * حركة المورد ورصيده في «كشف حساب المورد»، وسندات الصرف في /payment-vouchers.
 * يبقى المسار تحويلاً فقط حتى لا تنكسر الروابط والمفضّلات القديمة.
 */
import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/supplier-ledger")({
  validateSearch: (search: Record<string, unknown>) => ({
    supplierId: typeof search.supplierId === "string" ? search.supplierId : undefined,
  }),
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/statements/$entityType",
      params: { entityType: "supplier" },
      search: (search.supplierId ? { entityId: search.supplierId } : {}) as never,
      replace: true,
    });
  },
});
