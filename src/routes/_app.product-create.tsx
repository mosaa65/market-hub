/**
 * /product-create — واجهة «إضافة صنف / منتج» الكاملة.
 *
 * شاشة مستقلة (وليست نموذجاً منبثقاً) بنفس أسلوب فاتورة البيع والتسوية
 * الجردية: بطاقة الصنف وأقسامها في العمود الرئيسي، ومعاينة حية ومصفوفة
 * أسعار كل الوحدات وزر الحفظ في العمود الجانبي.
 */
import { createFileRoute, useSearch } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { ProductCreateWorkspace } from "@/components/products/create/product-create-workspace";

export const Route = createFileRoute("/_app/product-create")({
  validateSearch: (search: Record<string, unknown>): { barcode?: string; productId?: string } => ({
    barcode: typeof search.barcode === "string" ? search.barcode : undefined,
    productId: typeof search.productId === "string" ? search.productId : undefined,
  }),
  head: () => ({ meta: [{ title: "إضافة صنف — فورتيكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="core">
      <ProductCreateRoute />
    </ModuleGuard>
  ),
});

function ProductCreateRoute() {
  const { barcode, productId } = useSearch({ from: "/_app/product-create" });
  return <ProductCreateWorkspace initialBarcode={barcode} productId={productId} />;
}
