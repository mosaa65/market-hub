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

export function SectionSideNav(_props?: {
  section?: "sales" | "procurement";
  className?: string;
}) {
  // تم إيقاف عرض القائمة الجانبية الداخلية المكررة بطلب المستخدم لتوحيد التنقل عبر القائمة الرئيسية فقط
  return null;
}
