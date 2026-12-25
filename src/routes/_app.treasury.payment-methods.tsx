import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/page-header";
import { TreasurySectionNav } from "@/components/treasury/treasury-section-nav";
import { PaymentMethodsCatalog } from "@/components/treasury/payment-methods-catalog";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_app/treasury/payment-methods")({
  head: () => ({ meta: [{ title: "طرق الدفع — فورتيكس ERP" }] }),
  component: () => <PaymentMethodsPage />,
});

function PaymentMethodsPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  return (
    <div className="space-y-4 pb-24">
      <PageHeader
        title={isAr ? "طرق الدفع" : "Payment methods"}
        subtitle={
          isAr
            ? "الطرق المعتمدة في البيع والشراء والسندات، ترتيبها وأماكن ظهورها وحساب تسوية كل منها"
            : "Methods used across sales, purchases and vouchers — order, screens and settlement accounts"
        }
      />
      <TreasurySectionNav />
      <PaymentMethodsCatalog />
    </div>
  );
}
