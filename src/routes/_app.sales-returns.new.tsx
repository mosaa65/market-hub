/**
 * /sales-returns/new — شاشة إنشاء مرتجع المبيعات.
 *
 * كانت شاشة المرتجعات نافذة منبثقة يفتحها زر داخل شريط الأدوات، ولم تكن
 * تعمل: الخادم يطلب ربط كل مرتجع بفاتورة أصلية وحقولها بالكميات الأساسية
 * بينما الشاشة ترسل الكميات بوحدة الإدخال، فكان الحفظ يفشل دائماً.
 * الشاشة الكاملة هنا تحل ذلك: مسار بفاتورة أصلية ومسار مباشر من الكتالوج.
 */
import { createFileRoute } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { CreateReturnPage } from "@/components/returns/create-return-page";

export const Route = createFileRoute("/_app/sales-returns/new")({
  head: () => ({ meta: [{ title: "إنشاء مرتجع مبيعات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="returns">
      <CreateReturnPage kind="sales" />
    </ModuleGuard>
  ),
});
