/**
 * بطاقة هوية العميل — العمود الجانبي لملف العميل.
 *
 * فكرتها مأخوذة من صفحات الملف الشخصي في منصات التواصل: هوية مصغرة أنيقة
 * (غلاف رفيع + صورة دائرية + الاسم والشارات) ثم إجراءات دائرية سريعة، ثم
 * بيانات التواصل والائتمان والأمانات في أقسام صغيرة متلاصقة. على سطح المكتب
 * تبقى ثابتة بجانب السجل أثناء التمرير، وعلى الجوال تتحول إلى رأس أفقي مضغوط
 * حتى لا تأكل نصف الشاشة كما كان التصميم السابق.
 */
import { PhoneText } from "@/components/phone-text";
import { forwardRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import {
  ArrowDownToLine,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Mail,
  MapPin,
  Pencil,
  Phone,
  ShieldAlert,
  ShoppingCart,
  Star,
  Wallet,
  Wheat,
} from "lucide-react";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate, formatSystemNumber, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { CustodyBalance, CustodyMoneyRow } from "@/lib/milling";

export interface ProfileCustomer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes?: string | null;
  credit_limit: number;
  loyalty_points: number;
  is_active: boolean;
  created_at: string;
}

interface CustomerProfileCardProps {
  customer: ProfileCustomer;
  isAr: boolean;
  balance: number;
  creditLimit: number;
  isOverCredit: boolean;
  creditUsage: number;
  creditBalance: number;
  canCollect: boolean;
  /** قائمة التواصل (واتساب) جاهزة من الصفحة: تبقى منطقها في مكون التواصل الموحد. */
  whatsappSlot: (trigger: ReactNode) => ReactNode;
  onStatement: () => void;
  onCollect: () => void;
  onRefund: () => void;
  onNewSale: () => void;
  /** غير مُمرَّر للحساب النقدي النظامي المحمي من التعديل. */
  onEdit?: () => void;
  custodyEnabled: boolean;
  custody: CustodyBalance[];
  custodyMoney: CustodyMoneyRow[];
  onCustodyStatement: () => void;
}

export function CustomerProfileCard({
  customer,
  isAr,
  balance,
  creditLimit,
  isOverCredit,
  creditUsage,
  creditBalance,
  canCollect,
  whatsappSlot,
  onStatement,
  onCollect,
  onRefund,
  onNewSale,
  onEdit,
  custodyEnabled,
  custody,
  custodyMoney,
  onCustodyStatement,
}: CustomerProfileCardProps) {
  const [copied, setCopied] = useState(false);
  const copyPhone = () => {
    if (!customer.phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(customer.phone);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const showCustody = custodyEnabled && (custody.length > 0 || custodyMoney.length > 0);
  const custodyOutstanding = custodyMoney.reduce(
    (sum, row) => sum + Number(row.outstanding || 0),
    0,
  );
  const availableCredit = creditLimit > 0 ? Math.max(0, creditLimit - Math.max(0, balance)) : 0;

  return (
    <aside className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm lg:sticky lg:top-4">
      {/* الغلاف الرفيع */}
      <div className="relative h-16 bg-gradient-to-l from-primary/35 via-primary/10 to-emerald-500/20 lg:h-20">
        <div className="absolute inset-0 opacity-50 [background-image:radial-gradient(circle_at_15%_40%,rgba(255,255,255,0.35),transparent_40%),radial-gradient(circle_at_85%_60%,rgba(255,255,255,0.2),transparent_35%)]" />
      </div>

      {/* الهوية: أفقية على الجوال، عمودية في العمود الجانبي */}
      <div className="relative -mt-9 flex items-end gap-3 px-4 lg:-mt-11 lg:flex-col lg:items-center lg:text-center">
        <div className="relative shrink-0">
          <PartyAvatar
            name={customer.name}
            className="size-[72px] text-2xl ring-4 ring-card shadow-lg lg:size-[88px] lg:text-3xl"
          />
          <span
            className={cn(
              "absolute bottom-1 end-1 size-4 rounded-full border-[3px] border-card",
              customer.is_active ? "bg-emerald-500" : "bg-muted-foreground",
            )}
            title={customer.is_active ? (isAr ? "نشط" : "Active") : isAr ? "غير نشط" : "Inactive"}
          />
        </div>
        <div className="min-w-0 pb-1 lg:pb-0">
          <h1 className="truncate text-lg font-black leading-tight text-foreground lg:text-xl">
            {customer.name}
          </h1>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground lg:justify-center">
            <Calendar className="size-3" />
            {isAr ? "عميل منذ" : "Since"}{" "}
            <Ltr>{formatFormalDate(customer.created_at, { isRtl: isAr })}</Ltr>
          </p>
        </div>
      </div>

      {/* الشارات */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-4 lg:justify-center">
        <Chip tone={customer.is_active ? "emerald" : "muted"}>
          {customer.is_active ? (isAr ? "نشط" : "Active") : isAr ? "موقوف" : "Inactive"}
        </Chip>
        {isOverCredit && (
          <Chip tone="rose">
            <ShieldAlert className="size-3" />
            {isAr ? "تجاوز الحد" : "Over limit"}
          </Chip>
        )}
        {Number(customer.loyalty_points) > 0 && (
          <Chip tone="amber">
            <Star className="size-3" />
            {toSystemDigits(String(customer.loyalty_points))} {isAr ? "نقطة" : "pts"}
          </Chip>
        )}
        {creditBalance > 0 && <Chip tone="sky">{isAr ? "له رصيد دائن" : "Has credit"}</Chip>}
      </div>

      {/* إجراءات دائرية سريعة — مثل أزرار صفحة الملف الشخصي */}
      <div className="mt-4 grid grid-cols-4 gap-1 px-3">
        {whatsappSlot(
          <RoundAction label={isAr ? "واتساب" : "WhatsApp"} tone="emerald">
            <WhatsAppIcon className="size-[18px]" />
          </RoundAction>,
        )}
        <RoundAction
          label={isAr ? "اتصال" : "Call"}
          href={customer.phone ? `tel:${customer.phone}` : undefined}
          disabled={!customer.phone}
        >
          <Phone className="size-4" />
        </RoundAction>
        <RoundAction label={isAr ? "كشف حساب" : "Statement"} onClick={onStatement}>
          <FileText className="size-4" />
        </RoundAction>
        <RoundAction label={isAr ? "تعديل" : "Edit"} onClick={onEdit} disabled={!onEdit}>
          <Pencil className="size-4" />
        </RoundAction>
      </div>

      {/* الإجراءان الأساسيان */}
      <div className="mt-3 grid grid-cols-2 gap-2 px-4">
        <button
          type="button"
          onClick={onNewSale}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-primary text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.98]"
        >
          <ShoppingCart className="size-3.5" />
          {isAr ? "بيع جديد" : "New sale"}
        </button>
        {canCollect ? (
          <button
            type="button"
            onClick={onCollect}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-primary/25 bg-primary/10 text-xs font-bold text-primary transition hover:bg-primary/15 active:scale-[0.98]"
          >
            <Wallet className="size-3.5" />
            {isAr ? "تحصيل" : "Collect"}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStatement}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface text-xs font-bold text-foreground transition hover:bg-surface-2 active:scale-[0.98]"
          >
            <FileText className="size-3.5" />
            {isAr ? "كشف حساب" : "Statement"}
          </button>
        )}
        {creditBalance > 0 && (
          <button
            type="button"
            onClick={onRefund}
            title={
              isAr
                ? "سحب الرصيد الدائن نقداً أو تحويلاً — وإلا يُخصم تلقائياً عند البيع الآجل"
                : "Pay out the credit balance, or it is applied on credit sales"
            }
            className="col-span-2 inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-[11px] font-bold text-amber-700 transition hover:bg-amber-500/15 dark:text-amber-300"
          >
            <ArrowDownToLine className="size-3.5" />
            {isAr
              ? `سند صرف من الرصيد الدائن (${money(creditBalance)})`
              : `Pay out credit (${money(creditBalance)})`}
          </button>
        )}
      </div>

      <div className="mt-4 divide-y divide-border/60 border-t border-border/60">
        {/* التواصل */}
        <Section title={isAr ? "التواصل" : "Contact"}>
          {customer.phone || customer.email || customer.address ? (
            <ul className="space-y-1">
              {customer.phone && (
                <InfoRow icon={<Phone className="size-3.5" />}>
                  <a href={`tel:${customer.phone}`} className="font-mono hover:text-primary">
                    <PhoneText phone={customer.phone} />
                  </a>
                  <button
                    type="button"
                    onClick={copyPhone}
                    className="ms-auto grid size-6 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                    aria-label={isAr ? "نسخ الرقم" : "Copy number"}
                  >
                    {copied ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                </InfoRow>
              )}
              {customer.email && (
                <InfoRow icon={<Mail className="size-3.5" />}>
                  <a href={`mailto:${customer.email}`} className="truncate hover:text-primary">
                    {customer.email}
                  </a>
                </InfoRow>
              )}
              {customer.address && (
                <InfoRow icon={<MapPin className="size-3.5" />}>
                  <span className="line-clamp-2">{customer.address}</span>
                </InfoRow>
              )}
            </ul>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {isAr ? "لا توجد بيانات تواصل مسجلة" : "No contact details"}
            </p>
          )}
        </Section>

        {/* الائتمان */}
        {creditLimit > 0 && (
          <Section title={isAr ? "حد الائتمان" : "Credit limit"}>
            <div className="flex items-baseline justify-between text-[11px]">
              <span className="text-muted-foreground">
                {isAr ? "المستخدم" : "Used"}{" "}
                <b className="font-mono text-foreground">
                  {toSystemDigits(Math.round(creditUsage))}٪
                </b>
              </span>
              <span className="font-mono font-bold text-foreground">
                <Ltr>{money(creditLimit)}</Ltr>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full transition-all",
                  isOverCredit
                    ? "bg-rose-500"
                    : creditUsage > 70
                      ? "bg-amber-500"
                      : "bg-emerald-500",
                )}
                style={{ width: `${creditUsage}%` }}
              />
            </div>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {isOverCredit
                ? isAr
                  ? "تجاوز الحد المسموح — راجع قبل البيع الآجل"
                  : "Over the limit — review before credit sales"
                : isAr
                  ? `المتاح للبيع الآجل: ${money(availableCredit)}`
                  : `Available: ${money(availableCredit)}`}
            </p>
          </Section>
        )}

        {/* أرصدة المطحنة */}
        {showCustody && (
          <Section
            title={isAr ? "رصيد الحبوب والمطحنة" : "Milling grain balances"}
            icon={<Wheat className="size-3.5 text-amber-500" />}
            action={
              <button
                type="button"
                onClick={onCustodyStatement}
                className="inline-flex items-center gap-1 text-[10px] font-bold text-primary hover:underline"
              >
                {isAr ? "الكشف" : "Statement"}
                <ExternalLink className="size-3" />
              </button>
            }
          >
            {custody.length > 0 && (
              <ul className="space-y-1">
                {custody.map((row) => (
                  <li
                    key={`${row.item_id}-${row.warehouse_id}`}
                    className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate font-semibold text-foreground">{row.name_ar}</span>
                    <span className="shrink-0 font-mono font-bold text-foreground">
                      {toSystemDigits(formatSystemNumber(row.kg_balance, { decimals: 2 }))}{" "}
                      <span className="font-sans text-[10px] font-normal text-muted-foreground">
                        {isAr ? "كجم" : "kg"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {custodyOutstanding > 0 && (
              <p className="mt-1.5 flex items-center justify-between rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5 text-[11px]">
                <span className="text-muted-foreground">
                  {isAr ? "أجور غير مسددة" : "Unpaid fees"}
                </span>
                <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                  <Ltr>{money(custodyOutstanding)}</Ltr>
                </span>
              </p>
            )}
          </Section>
        )}

        {/* الملاحظات */}
        {customer.notes && (
          <Section title={isAr ? "ملاحظات" : "Notes"}>
            <p className="whitespace-pre-line text-[11px] leading-relaxed text-muted-foreground">
              {customer.notes}
            </p>
          </Section>
        )}
      </div>
    </aside>
  );
}

function Chip({
  tone,
  children,
}: {
  tone: "emerald" | "rose" | "amber" | "sky" | "muted";
  children: ReactNode;
}) {
  const tones = {
    emerald: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    rose: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    amber: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    sky: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    muted: "border-border bg-muted text-muted-foreground",
  } as const;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

type RoundActionProps = {
  label: string;
  children: ReactNode;
  href?: string;
  tone?: "default" | "emerald";
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">;

/**
 * زر دائري بعنوان صغير تحته. يمرر ref وبقية الخصائص كي يعمل كـ`asChild`
 * داخل قوائم Radix (قائمة واتساب الموحدة).
 */
const RoundAction = forwardRef<HTMLButtonElement, RoundActionProps>(function RoundAction(
  { label, children, href, disabled, tone = "default", className, ...rest },
  ref,
) {
  const circle = cn(
    "grid size-10 place-items-center rounded-full border transition group-hover:-translate-y-0.5 group-active:scale-95",
    tone === "emerald"
      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 group-hover:bg-emerald-500/20 dark:text-emerald-300"
      : "border-border/70 bg-surface text-foreground group-hover:border-primary/40 group-hover:text-primary",
  );
  const body = (
    <>
      <span className={circle}>{children}</span>
      <span className="text-[10px] font-semibold text-muted-foreground group-hover:text-foreground">
        {label}
      </span>
    </>
  );
  const base = cn(
    "group flex flex-col items-center gap-1 rounded-xl py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring",
    disabled && "pointer-events-none opacity-40",
    className,
  );
  if (href && !disabled) {
    return (
      <a href={href} className={base} aria-label={label}>
        {body}
      </a>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      className={base}
      aria-label={label}
      disabled={disabled}
      {...rest}
    >
      {body}
    </button>
  );
});

function Section({
  title,
  icon,
  action,
  children,
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="px-4 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {icon}
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function InfoRow({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex min-w-0 items-center gap-2 text-xs text-foreground">
      <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
        {icon}
      </span>
      {children}
    </li>
  );
}
