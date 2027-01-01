/**
 * هوية بصرية لمركز الإشعارات: لكل نوع تنبيه وقناة أيقونة ولون معبّر
 * واسم عربي/إنجليزي. مصدر واحد تستخدمه كل المكوّنات.
 */
import {
  Archive,
  BellRing,
  CalendarClock,
  FileWarning,
  HardDriveDownload,
  Hourglass,
  LayoutGrid,
  PackageX,
  ShieldAlert,
  Truck,
  Users,
  Wallet,
  AlertTriangle,
  TrendingDown,
  type LucideIcon,
} from "lucide-react";
import type { AlertKind, AlertSeverity } from "@/lib/notifications/alert-filters";
import type { NotificationChannel } from "@/lib/notifications/notification-model";
import type { SnoozePreset } from "@/lib/notifications/alert-state";

export type Tone =
  | "rose"
  | "amber"
  | "orange"
  | "sky"
  | "violet"
  | "emerald"
  | "indigo"
  | "teal"
  | "slate"
  | "primary";

/** فئات Tailwind لكل لون: أيقونة، شريحة، نقطة، حد جانبي، شريط تقدّم. */
export const TONE: Record<
  Tone,
  { icon: string; chip: string; dot: string; edge: string; bar: string; soft: string; ring: string }
> = {
  rose: {
    icon: "bg-rose-500/12 text-rose-600 dark:text-rose-300",
    chip: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
    dot: "bg-rose-500",
    edge: "before:bg-rose-500",
    bar: "bg-rose-500",
    soft: "bg-rose-500/[0.05]",
    ring: "ring-rose-500/30",
  },
  orange: {
    icon: "bg-orange-500/12 text-orange-600 dark:text-orange-300",
    chip: "bg-orange-500/12 text-orange-700 dark:text-orange-300",
    dot: "bg-orange-500",
    edge: "before:bg-orange-500",
    bar: "bg-orange-500",
    soft: "bg-orange-500/[0.05]",
    ring: "ring-orange-500/30",
  },
  amber: {
    icon: "bg-amber-500/14 text-amber-600 dark:text-amber-300",
    chip: "bg-amber-500/14 text-amber-700 dark:text-amber-300",
    dot: "bg-amber-500",
    edge: "before:bg-amber-500",
    bar: "bg-amber-500",
    soft: "bg-amber-500/[0.05]",
    ring: "ring-amber-500/30",
  },
  sky: {
    icon: "bg-sky-500/12 text-sky-600 dark:text-sky-300",
    chip: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
    dot: "bg-sky-500",
    edge: "before:bg-sky-500",
    bar: "bg-sky-500",
    soft: "bg-sky-500/[0.05]",
    ring: "ring-sky-500/30",
  },
  violet: {
    icon: "bg-violet-500/12 text-violet-600 dark:text-violet-300",
    chip: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
    dot: "bg-violet-500",
    edge: "before:bg-violet-500",
    bar: "bg-violet-500",
    soft: "bg-violet-500/[0.05]",
    ring: "ring-violet-500/30",
  },
  emerald: {
    icon: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
    chip: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    dot: "bg-emerald-500",
    edge: "before:bg-emerald-500",
    bar: "bg-emerald-500",
    soft: "bg-emerald-500/[0.05]",
    ring: "ring-emerald-500/30",
  },
  indigo: {
    icon: "bg-indigo-500/12 text-indigo-600 dark:text-indigo-300",
    chip: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300",
    dot: "bg-indigo-500",
    edge: "before:bg-indigo-500",
    bar: "bg-indigo-500",
    soft: "bg-indigo-500/[0.05]",
    ring: "ring-indigo-500/30",
  },
  teal: {
    icon: "bg-teal-500/12 text-teal-600 dark:text-teal-300",
    chip: "bg-teal-500/12 text-teal-700 dark:text-teal-300",
    dot: "bg-teal-500",
    edge: "before:bg-teal-500",
    bar: "bg-teal-500",
    soft: "bg-teal-500/[0.05]",
    ring: "ring-teal-500/30",
  },
  slate: {
    icon: "bg-muted text-muted-foreground",
    chip: "bg-muted text-muted-foreground",
    dot: "bg-muted-foreground",
    edge: "before:bg-muted-foreground",
    bar: "bg-muted-foreground",
    soft: "bg-muted/30",
    ring: "ring-border",
  },
  primary: {
    icon: "bg-primary/12 text-primary",
    chip: "bg-primary/12 text-primary",
    dot: "bg-primary",
    edge: "before:bg-primary",
    bar: "bg-primary",
    soft: "bg-primary/[0.05]",
    ring: "ring-primary/30",
  },
};

export interface KindMeta {
  icon: LucideIcon;
  tone: Tone;
  ar: string;
  en: string;
}

export const KIND_META: Record<AlertKind, KindMeta> = {
  negative: { icon: TrendingDown, tone: "rose", ar: "رصيد سالب", en: "Negative stock" },
  out: { icon: PackageX, tone: "orange", ar: "نفاد مخزون", en: "Out of stock" },
  low: { icon: AlertTriangle, tone: "amber", ar: "حد الأمان", en: "Low stock" },
  expiry: { icon: Hourglass, tone: "violet", ar: "صلاحية دفعة", en: "Batch expiry" },
  stagnant: { icon: Archive, tone: "slate", ar: "صنف راكد", en: "Stagnant" },
  debt_c: { icon: Users, tone: "indigo", ar: "ذمم عملاء", en: "Receivable" },
  debt_s: { icon: Truck, tone: "teal", ar: "ذمم موردين", en: "Payable" },
  cash_variance: { icon: Wallet, tone: "rose", ar: "فرق صندوق", en: "Cash variance" },
  cash_low: { icon: Wallet, tone: "amber", ar: "رصيد صندوق", en: "Cashbox balance" },
  invoice_audit: { icon: FileWarning, tone: "violet", ar: "تدقيق فواتير", en: "Invoice audit" },
  backup_due: { icon: HardDriveDownload, tone: "emerald", ar: "النسخ الاحتياطي", en: "Backups" },
};

export const SEVERITY_META: Record<AlertSeverity, { tone: Tone; ar: string; en: string }> = {
  danger: { tone: "rose", ar: "حرج", en: "Critical" },
  warn: { tone: "amber", ar: "تحذير", en: "Warning" },
  info: { tone: "sky", ar: "معلومة", en: "Info" },
};

export interface ChannelMeta {
  icon: LucideIcon;
  tone: Tone;
  ar: string;
  en: string;
  hintAr: string;
  hintEn: string;
}

export const CHANNEL_META: Record<NotificationChannel, ChannelMeta> = {
  all: {
    icon: LayoutGrid,
    tone: "primary",
    ar: "كل الإشعارات",
    en: "All alerts",
    hintAr: "كل القنوات في خط واحد",
    hintEn: "Every channel in one stream",
  },
  danger: {
    icon: ShieldAlert,
    tone: "rose",
    ar: "حرجة وعاجلة",
    en: "Critical",
    hintAr: "تحتاج تدخلًا فوريًا",
    hintEn: "Needs action now",
  },
  due: {
    icon: CalendarClock,
    tone: "sky",
    ar: "مواعيد السداد",
    en: "Payment due dates",
    hintAr: "وعود سداد العملاء",
    hintEn: "Customer promises",
  },
  stock: {
    icon: PackageX,
    tone: "orange",
    ar: "نواقص المخزون",
    en: "Stock shortages",
    hintAr: "سالب، نفاد، حد أمان",
    hintEn: "Negative, out, low",
  },
  expiry: {
    icon: Hourglass,
    tone: "violet",
    ar: "الصلاحية",
    en: "Expiry",
    hintAr: "دفعات قاربت الانتهاء",
    hintEn: "Batches near expiry",
  },
  stagnant: {
    icon: Archive,
    tone: "slate",
    ar: "الأصناف الراكدة",
    en: "Stagnant items",
    hintAr: "بلا حركة لفترة طويلة",
    hintEn: "No recent movement",
  },
  receivables: {
    icon: Users,
    tone: "indigo",
    ar: "ذمم العملاء",
    en: "Receivables",
    hintAr: "مستحقات وتجاوز الحد",
    hintEn: "Balances & credit limit",
  },
  payables: {
    icon: Truck,
    tone: "teal",
    ar: "ذمم الموردين",
    en: "Payables",
    hintAr: "مستحقات واجبة السداد",
    hintEn: "Balances to settle",
  },
  cash: {
    icon: Wallet,
    tone: "amber",
    ar: "الصناديق",
    en: "Cashboxes",
    hintAr: "فروقات وانخفاض رصيد",
    hintEn: "Variances & low balance",
  },
  finance: {
    icon: Wallet,
    tone: "indigo",
    ar: "المالية",
    en: "Finance",
    hintAr: "الذمم والصناديق",
    hintEn: "Debts & cash",
  },
  audit: {
    icon: FileWarning,
    tone: "violet",
    ar: "تدقيق الفواتير",
    en: "Invoice audit",
    hintAr: "إلغاء وتعديل حساس",
    hintEn: "Sensitive edits",
  },
  backup: {
    icon: HardDriveDownload,
    tone: "emerald",
    ar: "النسخ الاحتياطي",
    en: "Backups",
    hintAr: "حماية البيانات",
    hintEn: "Data protection",
  },
};

export interface ChannelGroup {
  id: string;
  ar: string;
  en: string;
  channels: NotificationChannel[];
}

/** تجميع القنوات في الملاح الجانبي (مثل أقسام ترقيم المستندات). */
export const CHANNEL_GROUPS: ChannelGroup[] = [
  { id: "overview", ar: "نظرة عامة", en: "Overview", channels: ["all", "danger", "due"] },
  { id: "stock", ar: "المخزون", en: "Inventory", channels: ["stock", "expiry", "stagnant"] },
  { id: "finance", ar: "المالية", en: "Finance", channels: ["receivables", "payables", "cash"] },
  { id: "control", ar: "الرقابة والنظام", en: "Control & system", channels: ["audit", "backup"] },
];

export const BRAND_ICON = BellRing;

export const SNOOZE_OPTIONS: Array<{ preset: SnoozePreset; ar: string; en: string }> = [
  { preset: "24h", ar: "24 ساعة", en: "24 hours" },
  { preset: "3d", ar: "3 أيام", en: "3 days" },
  { preset: "7d", ar: "أسبوع (7 أيام)", en: "1 week (7 days)" },
];
