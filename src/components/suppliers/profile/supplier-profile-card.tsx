/**
 * بطاقة هوية المورد — العمود الجانبي لملف المورد.
 *
 * توأم بطاقة هوية العميل: غلاف رفيع + صورة دائرية ملونة + الاسم والشارات، ثم
 * إجراءات دائرية سريعة، ثم أقسام صغيرة للتواصل وحالة الحساب. ثابتة بجانب السجل
 * على سطح المكتب، ورأس أفقي مضغوط على الجوال بدل البطل الضخم السابق الذي كان
 * يأخذ نصف الشاشة.
 */
import { forwardRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import {
  Banknote,
  BookOpen,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Info,
  Mail,
  MapPin,
  Pencil,
  Phone,
  ShieldCheck,
  ShoppingCart,
  HandCoins,
} from "lucide-react";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

export interface ProfileSupplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  is_active: boolean;
  is_system?: boolean;
  created_at: string;
}

interface SupplierProfileCardProps {
  supplier: ProfileSupplier;
  isAr: boolean;
  balance: number;
  /** مورد النقد النظامي: لا تُصدر له سندات صرف. */
  isCashSupplier: boolean;
  whatsappEnabled: boolean;
  onWhatsApp: () => void;
  onStatement: () => void;
  onLedger: () => void;
  onPay: () => void;
  /** سند قبض لاسترداد الدفعة المقدمة؛ يظهر فقط حين يكون لنا رصيد عند المورد. */
  onRefund?: () => void;
  onNewPurchase: () => void;
  /** غير مُمرَّر للحساب النقدي النظامي المحمي من التعديل. */
  onEdit?: () => void;
}

export function SupplierProfileCard({
  supplier,
  isAr,
  balance,
  isCashSupplier,
  whatsappEnabled,
  onWhatsApp,
  onStatement,
  onLedger,
  onPay,
  onRefund,
  onNewPurchase,
  onEdit,
}: SupplierProfileCardProps) {
  const [copied, setCopied] = useState(false);
  const copyPhone = () => {
    if (!supplier.phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(supplier.phone);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const isPayable = balance > 0.009;
  const isAdvance = balance < -0.009;

  return (
    <aside className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm lg:sticky lg:top-4">
      {/* الغلاف الرفيع */}
      <div className="relative h-16 bg-gradient-to-l from-primary/35 via-primary/10 to-sky-500/20 lg:h-20">
        <div className="absolute inset-0 opacity-50 [background-image:radial-gradient(circle_at_15%_40%,rgba(255,255,255,0.35),transparent_40%),radial-gradient(circle_at_85%_60%,rgba(255,255,255,0.2),transparent_35%)]" />
      </div>

      {/* الهوية: أفقية على الجوال، عمودية في العمود الجانبي */}
      <div className="relative -mt-9 flex items-end gap-3 px-4 lg:-mt-11 lg:flex-col lg:items-center lg:text-center">
        <div className="relative shrink-0">
          <PartyAvatar
            name={supplier.name}
            className="size-[72px] text-2xl ring-4 ring-card shadow-lg lg:size-[88px] lg:text-3xl"
          />
          <span
            className={cn(
              "absolute bottom-1 end-1 size-4 rounded-full border-[3px] border-card",
              supplier.is_active ? "bg-emerald-500" : "bg-muted-foreground",
            )}
            title={supplier.is_active ? (isAr ? "نشط" : "Active") : isAr ? "غير نشط" : "Inactive"}
          />
        </div>
        <div className="min-w-0 pb-1 lg:pb-0">
          <h1 className="truncate text-lg font-black leading-tight text-foreground lg:text-xl">
            {supplier.name}
          </h1>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground lg:justify-center">
            <Calendar className="size-3" />
            {isAr ? "مورد منذ" : "Since"}{" "}
            <Ltr>{formatFormalDate(supplier.created_at, { isRtl: isAr })}</Ltr>
          </p>
        </div>
      </div>

      {/* الشارات */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-4 lg:justify-center">
        <Chip tone={supplier.is_active ? "emerald" : "muted"}>
          {supplier.is_active ? (isAr ? "نشط" : "Active") : isAr ? "موقوف" : "Inactive"}
        </Chip>
        {isPayable && <Chip tone="amber">{isAr ? "له مستحقات" : "Payable"}</Chip>}
        {isAdvance && <Chip tone="sky">{isAr ? "لدينا دفعة مقدمة" : "Advance"}</Chip>}
        {supplier.is_system && (
          <Chip tone="sky">
            <ShieldCheck className="size-3" />
            {isAr ? "مورد نقدي نظامي" : "System cash"}
          </Chip>
        )}
      </div>

      {/* إجراءات دائرية سريعة */}
      <div className="mt-4 grid grid-cols-4 gap-1 px-3">
        <RoundAction
          label={isAr ? "واتساب" : "WhatsApp"}
          tone="emerald"
          onClick={onWhatsApp}
          disabled={!whatsappEnabled}
        >
          <WhatsAppIcon className="size-[18px]" />
        </RoundAction>
        <RoundAction
          label={isAr ? "اتصال" : "Call"}
          href={supplier.phone ? `tel:${supplier.phone}` : undefined}
          disabled={!supplier.phone}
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
          onClick={onNewPurchase}
          className={cn(
            "inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-primary text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.98]",
            isCashSupplier && "col-span-2",
          )}
        >
          <ShoppingCart className="size-3.5" />
          {isAr ? "شراء جديد" : "New purchase"}
        </button>
        {!isCashSupplier && (
          <button
            type="button"
            onClick={onPay}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-primary/25 bg-primary/10 text-xs font-bold text-primary transition hover:bg-primary/15 active:scale-[0.98]"
          >
            <Banknote className="size-3.5" />
            {isAr ? "سند صرف" : "Pay"}
          </button>
        )}
        {!isCashSupplier && isAdvance && onRefund && (
          <button
            type="button"
            onClick={onRefund}
            className="col-span-2 inline-flex h-9 items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] px-3 text-xs font-bold text-emerald-700 transition hover:bg-emerald-500/[0.12] active:scale-[0.98] dark:text-emerald-300"
          >
            <span className="inline-flex items-center gap-1.5">
              <HandCoins className="size-3.5" />
              {isAr ? "استرداد الدفعة المقدمة" : "Refund prepayment"}
            </span>
            <Ltr className="font-mono text-[11px]">{money(Math.abs(balance))}</Ltr>
          </button>
        )}
      </div>

      <div className="mt-4 divide-y divide-border/60 border-t border-border/60">
        {/* التواصل */}
        <Section title={isAr ? "التواصل" : "Contact"}>
          {supplier.phone || supplier.email || supplier.address ? (
            <ul className="space-y-1">
              {supplier.phone && (
                <InfoRow icon={<Phone className="size-3.5" />}>
                  <a href={`tel:${supplier.phone}`} className="font-mono hover:text-primary">
                    <Ltr>{supplier.phone}</Ltr>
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
              {supplier.email && (
                <InfoRow icon={<Mail className="size-3.5" />}>
                  <a href={`mailto:${supplier.email}`} className="truncate hover:text-primary">
                    {supplier.email}
                  </a>
                </InfoRow>
              )}
              {supplier.address && (
                <InfoRow icon={<MapPin className="size-3.5" />}>
                  <span className="line-clamp-2">{supplier.address}</span>
                </InfoRow>
              )}
            </ul>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {isAr ? "لا توجد بيانات تواصل مسجلة" : "No contact details"}
            </p>
          )}
        </Section>

        {/* حالة الحساب */}
        <Section
          title={isAr ? "حالة الحساب" : "Account"}
          action={
            <button
              type="button"
              onClick={onLedger}
              className="inline-flex items-center gap-1 text-[10px] font-bold text-primary hover:underline"
            >
              <BookOpen className="size-3" />
              {isAr ? "كشف الحساب" : "Statement"}
              <ExternalLink className="size-3" />
            </button>
          }
        >
          <div
            className={cn(
              "flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11px]",
              isPayable
                ? "border-amber-500/20 bg-amber-500/5"
                : isAdvance
                  ? "border-sky-500/20 bg-sky-500/5"
                  : "border-border/60 bg-muted/30",
            )}
          >
            <span className="text-muted-foreground">
              {isPayable
                ? isAr
                  ? "مطلوب سداده للمورد"
                  : "Owed to supplier"
                : isAdvance
                  ? isAr
                    ? "دفعة مقدمة لدى المورد"
                    : "Advance with supplier"
                  : isAr
                    ? "الحساب خالص"
                    : "Settled"}
            </span>
            <span
              className={cn(
                "font-mono font-bold",
                isPayable
                  ? "text-amber-700 dark:text-amber-300"
                  : isAdvance
                    ? "text-sky-700 dark:text-sky-300"
                    : "text-foreground",
              )}
            >
              <Ltr>{money(Math.abs(balance))}</Ltr>
            </span>
          </div>
          {isAdvance && (
            <p className="mt-1.5 flex items-start gap-1 text-[10px] leading-relaxed text-muted-foreground">
              <Info className="mt-px size-3 shrink-0 text-sky-500" />
              {isAr
                ? "تُخصم تلقائياً من فواتير الشراء الآجلة القادمة حتى تُستنفد."
                : "Offset automatically against upcoming credit purchases."}
            </p>
          )}
        </Section>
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
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="px-4 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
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
