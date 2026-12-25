import type { QueryClient } from "@tanstack/react-query";
import { productKeys } from "@/lib/query-keys";
import { productCatalogKeys } from "@/hooks/use-product-catalog";

/**
 * يبطل كل نسخ الكاش التي تحمل بيانات الصنف بعد أي حفظ يغيّر الصنف أو تكلفته:
 * قائمة الأصناف، نوافذ التعديل (الوحدات والأسعار والتكلفة الحية)، وكتالوجات
 * فواتير البيع والشراء والشراء السريع.
 *
 * الكتالوجات كانت تعتمد على Realtime وحده (صالحة 5 دقائق)، فإن فات حدث أو انقطع
 * الاتصال بقيت الفواتير تعرض التكلفة أو السعر القديم، وفتح الصنف مرة أخرى كان
 * يعرض وحدات وأسعاراً من الكاش لا من آخر حفظ — وهذا سبب «أحياناً يتحدث وأحياناً لا».
 * الإبطال الصريح هنا لا يعتمد على Realtime.
 */
export function invalidateProductCaches(qc: QueryClient, productId?: string | null) {
  void qc.invalidateQueries({ queryKey: productKeys.all, refetchType: "active" });
  void qc.invalidateQueries({ queryKey: productCatalogKeys.all, refetchType: "active" });
  if (productId) {
    void qc.invalidateQueries({ queryKey: ["product-uom-settings", productId] });
    void qc.invalidateQueries({ queryKey: ["product-cost-state", productId] });
    void qc.invalidateQueries({ queryKey: ["product-create-edit", productId] });
  } else {
    void qc.invalidateQueries({ queryKey: ["product-uom-settings"] });
    void qc.invalidateQueries({ queryKey: ["product-cost-state"] });
    void qc.invalidateQueries({ queryKey: ["product-create-edit"] });
  }
  void qc.invalidateQueries({ queryKey: ["pos-live-meta"] });
}
