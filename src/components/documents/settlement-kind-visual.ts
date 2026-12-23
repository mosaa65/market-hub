/**
 * settlement-kind-visual — أيقونة ولون طريقة السداد والقنوات المالية في موضع واحد.
 *
 * تُستخدم في كل مكان يعرض فاتورة أو قناة مالية بأيقونة دائرية: منتقي فاتورة
 * المرتجع، بطاقة الفاتورة الأصلية، وبنود الصناديق والبنوك في الأرصدة الافتتاحية.
 * الألوان نفسها ألوان `PaymentMethodAvatar` (نقد زمردي، بنك نيلي، محفظة سماوي،
 * بطاقة بنفسجي، آجل كهرماني، مجزأ فوشي) حتى تتطابق في النظام كله.
 *
 * الملف منفصل عن المكوّن لأن قاعدة React Refresh تمنع تصدير غير المكوّنات من
 * ملف مكوّن.
 */
import {
  Banknote,
  BookOpenText,
  CreditCard,
  Hourglass,
  Landmark,
  Layers,
  ScrollText,
  Smartphone,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type SettlementKind =
  "cash" | "credit" | "split" | "bank" | "wallet" | "card" | "cheque" | "cashbox" | "ledger";

export interface SettlementKindVisual {
  icon: LucideIcon;
  labelAr: string;
  labelEn: string;
  /** الدائرة العادية: تدرّج شفاف + حلقة رفيعة + لون الأيقونة. */
  avatarClass: string;
  /** الدائرة عند تحديد الصف. */
  avatarActiveClass: string;
  /** شارة نصية صغيرة بنفس اللون. */
  badgeClass: string;
}

const VISUALS: Record<SettlementKind, SettlementKindVisual> = {
  cash: {
    icon: Banknote,
    labelAr: "نقداً",
    labelEn: "Cash",
    avatarClass:
      "bg-gradient-to-br from-emerald-400/25 to-emerald-500/5 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300",
    avatarActiveClass:
      "bg-gradient-to-br from-emerald-500 to-emerald-600 text-white ring-emerald-500/40",
    badgeClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  credit: {
    icon: Hourglass,
    labelAr: "آجل",
    labelEn: "Credit",
    avatarClass:
      "bg-gradient-to-br from-amber-400/25 to-amber-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300",
    avatarActiveClass: "bg-gradient-to-br from-amber-500 to-amber-600 text-white ring-amber-500/40",
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  split: {
    icon: Layers,
    labelAr: "دفع مجزأ",
    labelEn: "Split",
    avatarClass:
      "bg-gradient-to-br from-fuchsia-400/25 to-fuchsia-500/5 text-fuchsia-600 ring-fuchsia-500/25 dark:text-fuchsia-300",
    avatarActiveClass:
      "bg-gradient-to-br from-fuchsia-500 to-fuchsia-600 text-white ring-fuchsia-500/40",
    badgeClass: "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300",
  },
  bank: {
    icon: Landmark,
    labelAr: "بنك",
    labelEn: "Bank",
    avatarClass:
      "bg-gradient-to-br from-indigo-400/25 to-indigo-500/5 text-indigo-600 ring-indigo-500/25 dark:text-indigo-300",
    avatarActiveClass:
      "bg-gradient-to-br from-indigo-500 to-indigo-600 text-white ring-indigo-500/40",
    badgeClass: "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  },
  wallet: {
    icon: Smartphone,
    labelAr: "محفظة",
    labelEn: "Wallet",
    avatarClass:
      "bg-gradient-to-br from-cyan-400/25 to-cyan-500/5 text-cyan-600 ring-cyan-500/25 dark:text-cyan-300",
    avatarActiveClass: "bg-gradient-to-br from-cyan-500 to-cyan-600 text-white ring-cyan-500/40",
    badgeClass: "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  },
  card: {
    icon: CreditCard,
    labelAr: "بطاقة",
    labelEn: "Card",
    avatarClass:
      "bg-gradient-to-br from-violet-400/25 to-violet-500/5 text-violet-600 ring-violet-500/25 dark:text-violet-300",
    avatarActiveClass:
      "bg-gradient-to-br from-violet-500 to-violet-600 text-white ring-violet-500/40",
    badgeClass: "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  cheque: {
    icon: ScrollText,
    labelAr: "شيك",
    labelEn: "Cheque",
    avatarClass:
      "bg-gradient-to-br from-slate-400/25 to-slate-500/5 text-slate-600 ring-slate-500/25 dark:text-slate-300",
    avatarActiveClass: "bg-gradient-to-br from-slate-500 to-slate-600 text-white ring-slate-500/40",
    badgeClass: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  },
  cashbox: {
    icon: Wallet,
    labelAr: "صندوق",
    labelEn: "Cashbox",
    avatarClass:
      "bg-gradient-to-br from-teal-400/25 to-teal-500/5 text-teal-600 ring-teal-500/25 dark:text-teal-300",
    avatarActiveClass: "bg-gradient-to-br from-teal-500 to-teal-600 text-white ring-teal-500/40",
    badgeClass: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  },
  ledger: {
    icon: BookOpenText,
    labelAr: "حساب دليل",
    labelEn: "GL account",
    avatarClass:
      "bg-gradient-to-br from-slate-400/25 to-slate-500/5 text-slate-600 ring-slate-500/25 dark:text-slate-300",
    avatarActiveClass: "bg-gradient-to-br from-slate-500 to-slate-600 text-white ring-slate-500/40",
    badgeClass: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  },
};

export function settlementKindVisual(kind: SettlementKind): SettlementKindVisual {
  return VISUALS[kind] ?? VISUALS.cash;
}

/**
 * طريقة سداد الفاتورة كما تُعرض: من عمود `payment_method` المخزّن، مع تصحيح
 * من حالة السداد الفعلية — فاتورة مسجلة نقداً ثم سُدد جزء منها فقط تُعرض «آجل»
 * لا «نقداً»، وفاتورة آجلة سُددت جزئياً بسندات تبقى «آجل».
 */
export function invoiceSettlementKind(
  method: string | null | undefined,
  paymentState?: "unpaid" | "partial" | "paid" | null,
): SettlementKind {
  const m = (method ?? "").toLowerCase();
  if (m === "split") return "split";
  if (m === "credit") return "credit";
  if (m === "bank_transfer" || m === "bank") return "bank";
  if (m === "mobile_money" || m === "wallet") return "wallet";
  if (m === "card") return "card";
  if (m === "cheque") return "cheque";
  if (m === "cash") return paymentState && paymentState !== "paid" ? "credit" : "cash";
  // بلا طريقة مخزّنة: نستنتج من حالة السداد.
  return paymentState === "paid" ? "cash" : "credit";
}
