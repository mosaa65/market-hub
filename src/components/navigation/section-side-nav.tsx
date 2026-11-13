/**
 * SectionSideNav — قائمة جانبية سريعة لصفحات قسم واحد.
 *
 * WHY
 * ---
 * صفحات قسم المبيعات والمشتريات منتشرة عبر القائمة الجانبية الرئيسية، والانتقال
 * بينها يتطلب فتح القسم والبحث بصريًا. داخل شاشات القسم نفسه نضع شريط تنقّل
 * جانبي ثابتًا يعرض صفحات القسم فقط — لسرعة التنقل اليومي، والترجمة تأتي من لغة
 * الواجهة مباشرة (ar/en) فلا تعتمد على مفاتيح قد تكون غائبة.
 */
import { Link, useRouterState } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  CreditCard,
  FilePlus2,
  HeartHandshake,
  ListChecks,
  ReceiptText,
  ScrollText,
  ShoppingCart,
  ShoppingBag,
  Truck,
  Users,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

interface SectionItem {
  /** معرّف الواجهة في السجل المركزي — يُستخدم للأيقونة الموحدة. */
  id: string;
  to: string;
  ar: string;
  en: string;
  icon: LucideIcon;
}

const SECTION_ITEMS: Record<"sales" | "procurement", SectionItem[]> = {
  sales: [
    { id: "pos", to: "/pos", ar: "نقطة البيع", en: "Point of Sale", icon: ShoppingCart },
    { id: "sales", to: "/sales", ar: "فواتير المبيعات", en: "Sales invoices", icon: ListChecks },
    {
      id: "sales-invoice-new",
      to: "/sales-invoice/new",
      ar: "إنشاء فاتورة بيع",
      en: "New sales invoice",
      icon: FilePlus2,
    },
    {
      id: "sales-returns",
      to: "/sales-returns",
      ar: "مرتجعات المبيعات",
      en: "Sales returns",
      icon: ReceiptText,
    },
    { id: "customers", to: "/customers", ar: "العملاء", en: "Customers", icon: Users },
    {
      id: "debts",
      to: "/debts",
      ar: "الديون والتحصيل",
      en: "Debts & collection",
      icon: CreditCard,
    },
    { id: "loyalty", to: "/loyalty", ar: "برنامج الولاء", en: "Loyalty", icon: HeartHandshake },
  ],
  procurement: [
    {
      id: "purchase-pos",
      to: "/purchase-pos",
      ar: "نقطة المشتريات",
      en: "Purchase POS",
      icon: ShoppingBag,
    },
    {
      id: "purchases",
      to: "/purchases",
      ar: "فواتير الشراء",
      en: "Purchase invoices",
      icon: ListChecks,
    },
    {
      id: "purchase-invoice",
      to: "/purchase-invoice",
      ar: "إنشاء فاتورة مشتريات",
      en: "New purchase invoice",
      icon: FilePlus2,
    },
    { id: "suppliers", to: "/suppliers", ar: "الموردون", en: "Suppliers", icon: Truck },
    {
      id: "purchase-returns",
      to: "/purchase-returns",
      ar: "مرتجعات المشتريات",
      en: "Purchase returns",
      icon: ReceiptText,
    },
    {
      id: "payment-vouchers",
      to: "/payment-vouchers",
      ar: "سندات الصرف",
      en: "Payment vouchers",
      icon: ScrollText,
    },
  ],
};

const SECTION_TITLES: Record<"sales" | "procurement", { ar: string; en: string }> = {
  sales: { ar: "صفحات المبيعات", en: "Sales pages" },
  procurement: { ar: "صفحات المشتريات", en: "Purchasing pages" },
};

export function SectionSideNav({
  section,
  className,
}: {
  section: "sales" | "procurement";
  className?: string;
}) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const items = SECTION_ITEMS[section];

  return (
    <nav
      aria-label={isAr ? SECTION_TITLES[section].ar : SECTION_TITLES[section].en}
      className={cn(
        // مخفية على الشاشات الصغيرة — الهاتف لا يحتمل عمودًا جانبيًا ثابتًا.
        "hidden w-52 shrink-0 lg:block",
        className,
      )}
    >
      <div className="sticky top-24 space-y-1 rounded-2xl border border-border/70 bg-card/60 p-2 shadow-sm backdrop-blur-sm">
        <p className="px-2 pb-1 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {isAr ? SECTION_TITLES[section].ar : SECTION_TITLES[section].en}
        </p>
        {items.map((item) => {
          const clean = item.to.split("?")[0];
          const isActive =
            pathname === clean ||
            (clean !== "/" && pathname.startsWith(`${clean}/`)) ||
            // «إنشاء فاتورة مبيعات» يخدم المسارين /sales-invoice و /sales-invoice/new
            (item.id === "sales-invoice-new" && pathname.startsWith("/sales-invoice"));
          const Icon = item.icon;
          return (
            <Link
              key={item.id}
              to={item.to}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "group flex items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold transition",
                isActive
                  ? "bg-primary/12 text-primary ring-1 ring-primary/25"
                  : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-lg transition",
                  isActive
                    ? "bg-primary/15 text-primary"
                    : "bg-muted/50 text-muted-foreground group-hover:bg-muted",
                )}
              >
                <Icon className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate">{isAr ? item.ar : item.en}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
