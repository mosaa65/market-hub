import type { InvoiceTemplateId } from "@/lib/templates";

/**
 * كتالوج أسماء قوالب الطباعة — المصدر الوحيد للأسماء المعروضة.
 *
 * المعرّفات (`thermal-milling`, `milling-clean`, ...) تبقى كما هي لأن
 * الإعدادات المحفوظة تعتمد عليها؛ هنا فقط الاسم العربي/الإنجليزي والوصف
 * المختصر الذي تراه الواجهات (الإعدادات، نافذة المعاينة).
 */
export type PrintTemplateFamily = "thermal" | "page";

export interface PrintTemplateOption {
  id: InvoiceTemplateId;
  family: PrintTemplateFamily;
  nameAr: string;
  nameEn: string;
  descAr: string;
  descEn: string;
}

const PRINT_TEMPLATE_CATALOG: readonly PrintTemplateOption[] = [
  {
    id: "thermal-milling",
    family: "thermal",
    nameAr: "إيصال حراري مفصّل",
    nameEn: "Detailed thermal receipt",
    descAr: "الأصناف والإجماليات وبيانات السداد كاملة",
    descEn: "Full lines, totals and payment details",
  },
  {
    id: "thermal",
    family: "thermal",
    nameAr: "إيصال حراري مختصر",
    nameEn: "Compact thermal receipt",
    descAr: "إيصال سريع ومضغوط لنقاط البيع",
    descEn: "Short, fast receipt for the counter",
  },
  {
    id: "thermal-qr",
    family: "thermal",
    nameAr: "إيصال حراري إلكتروني",
    nameEn: "Electronic thermal receipt",
    descAr: "تصميم إلكتروني عصري بإجمالي بارز وبيانات مرتبة",
    descEn: "Modern electronic layout with a bold total",
  },
  {
    id: "milling-thermal",
    family: "thermal",
    nameAr: "فاتورة استلام وتسليم حرارية",
    nameEn: "Thermal receiving & delivery invoice",
    descAr: "فواتير الاستلام والتسليم على ورق حراري",
    descEn: "Receiving, delivery and service tickets",
  },
  {
    id: "vortex-identity",
    family: "page",
    nameAr: "هوية المنشأة الموحدة",
    nameEn: "Unified company identity",
    descAr: "هوية التقارير الكحلية والذهبية بشعار المنشأة وتوقيعاتها",
    descEn: "The navy & gold report identity with your logo and signatures",
  },
  {
    id: "milling-clean",
    family: "page",
    nameAr: "فاتورة مبسطة",
    nameEn: "Simple invoice",
    descAr: "تصميم واضح وخفيف للاستخدام اليومي",
    descEn: "Clean, light layout for everyday use",
  },
  {
    id: "standard",
    family: "page",
    nameAr: "فاتورة قياسية",
    nameEn: "Standard invoice",
    descAr: "ترويسة ملونة وجدول منظم",
    descEn: "Coloured header and a tidy table",
  },
  {
    id: "elegant",
    family: "page",
    nameAr: "فاتورة مميزة",
    nameEn: "Premium invoice",
    descAr: "تصميم أنيق بإجمالي بارز",
    descEn: "Elegant layout with a prominent total",
  },
  {
    id: "formal",
    family: "page",
    nameAr: "فاتورة رسمية",
    nameEn: "Formal invoice",
    descAr: "تخطيط كلاسيكي بالأبيض والأسود",
    descEn: "Classic black-and-white layout",
  },
  {
    id: "milling-master",
    family: "page",
    nameAr: "فاتورة استلام وتسليم رسمية",
    nameEn: "Receiving & delivery invoice (A4)",
    descAr: "فواتير الاستلام والتسليم على صفحة كاملة",
    descEn: "Receiving and delivery invoices on full pages",
  },
];

export function templateOptionsFor(family: PrintTemplateFamily): PrintTemplateOption[] {
  return PRINT_TEMPLATE_CATALOG.filter((t) => t.family === family);
}

function getTemplateOption(id: string | undefined | null) {
  return PRINT_TEMPLATE_CATALOG.find((t) => t.id === id);
}

export function templateDisplayName(id: string | undefined | null, isAr = true): string {
  const option = getTemplateOption(id);
  if (!option) return id ?? "";
  return isAr ? option.nameAr : option.nameEn;
}

export function templateFamily(id: string | undefined | null): PrintTemplateFamily {
  return getTemplateOption(id)?.family ?? (id?.includes("thermal") ? "thermal" : "page");
}
