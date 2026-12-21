/**
 * بطاقة هوية الموظف — العمود الجانبي لملف الموظف.
 *
 * مطابقة تماماً لتصميم `CustomerProfileCard`: غلاف رفيع + صورة دائرية متداخلة +
 * الاسم وتاريخ التعيين + الشارات + أزرار إجراءات دائرية سريعة + زران رئيسيان +
 * قسم التواصل + بيانات العمل المبسطة فقط (بدون عقود أو بنك أو إجازات أو عُهد).
 */
import { PhoneText } from "@/components/phone-text";
import { forwardRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import {
  Award,
  Banknote,
  BriefcaseBusiness,
  Calendar,
  Check,
  Copy,
  FileText,
  Hash,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Wallet,
} from "lucide-react";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { Ltr } from "@/components/ltr-value";
import { HrMoney } from "@/components/hr/hr-money";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { EmploymentStatus, HrEmployee } from "@/lib/hr/types";

interface EmployeeProfileCardProps {
  employee: HrEmployee;
  baseSalary: number;
  canViewSalary: boolean;
  activeAdvancesCount: number;
  activeContractNumber?: string | null;
  isAr: boolean;
  statusLabel: string;
  onWhatsApp: () => void;
  onPayOrAdvance: () => void;
  onBonusOrDeduction: () => void;
  onEdit: () => void;
}

function statusChipTone(status: EmploymentStatus): "emerald" | "amber" | "rose" | "muted" {
  if (status === "ACTIVE") return "emerald";
  if (status === "ON_LEAVE" || status === "SUSPENDED") return "amber";
  if (status === "TERMINATED") return "rose";
  return "muted";
}

export function EmployeeProfileCard({
  employee,
  baseSalary,
  canViewSalary,
  activeAdvancesCount,
  activeContractNumber,
  isAr,
  statusLabel,
  onWhatsApp,
  onPayOrAdvance,
  onBonusOrDeduction,
  onEdit,
}: EmployeeProfileCardProps) {
  const [copiedPhone, setCopiedPhone] = useState(false);

  const copyPhone = () => {
    if (!employee.phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(employee.phone);
    setCopiedPhone(true);
    window.setTimeout(() => setCopiedPhone(false), 1400);
  };

  const dotClass =
    employee.status === "ACTIVE"
      ? "bg-emerald-500"
      : employee.status === "ON_LEAVE" || employee.status === "SUSPENDED"
        ? "bg-amber-500"
        : employee.status === "TERMINATED"
          ? "bg-rose-500"
          : "bg-muted-foreground";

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
            name={employee.full_name_ar}
            className="size-[72px] text-2xl ring-4 ring-card shadow-lg lg:size-[88px] lg:text-3xl"
          />
          <span
            className={cn(
              "absolute bottom-1 end-1 size-4 rounded-full border-[3px] border-card",
              dotClass,
            )}
            title={statusLabel}
          />
        </div>
        <div className="min-w-0 pb-1 lg:pb-0">
          <h1 className="truncate text-lg font-black leading-tight text-foreground lg:text-xl">
            {employee.full_name_ar}
          </h1>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground lg:justify-center">
            <Calendar className="size-3" />
            {isAr ? "تعيين" : "Hired"}{" "}
            <Ltr>{formatFormalDate(employee.hire_date, { isRtl: isAr })}</Ltr>
          </p>
        </div>
      </div>

      {/* الشارات */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-4 lg:justify-center">
        <Chip tone={statusChipTone(employee.status)}>{statusLabel}</Chip>
        {employee.position_name && (
          <Chip tone="sky">
            <BriefcaseBusiness className="size-3" />
            {employee.position_name}
          </Chip>
        )}
        {activeAdvancesCount > 0 && (
          <Chip tone="amber">
            {toSystemDigits(activeAdvancesCount)} {isAr ? "سلفة قائمة" : "active adv."}
          </Chip>
        )}
      </div>

      {/* إجراءات دائرية سريعة — مثل بطاقة العميل والمورد */}
      <div className="mt-4 grid grid-cols-4 gap-1 px-3">
        <RoundAction
          label={isAr ? "واتساب" : "WhatsApp"}
          tone="emerald"
          onClick={onWhatsApp}
          disabled={!employee.phone}
        >
          <WhatsAppIcon className="size-[18px]" />
        </RoundAction>
        <RoundAction
          label={isAr ? "اتصال" : "Call"}
          href={employee.phone ? `tel:${employee.phone}` : undefined}
          disabled={!employee.phone}
        >
          <Phone className="size-4" />
        </RoundAction>
        <RoundAction label={isAr ? "مكافأة/خصم" : "Bonus/Ded."} onClick={onBonusOrDeduction}>
          <Award className="size-4" />
        </RoundAction>
        <RoundAction label={isAr ? "تعديل" : "Edit"} onClick={onEdit}>
          <Pencil className="size-4" />
        </RoundAction>
      </div>

      {/* الإجراءان الأساسيان */}
      <div className="mt-3 grid grid-cols-2 gap-2 px-4">
        <button
          type="button"
          onClick={onPayOrAdvance}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-primary text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.98]"
        >
          <Banknote className="size-3.5" />
          {isAr ? "صرف / سحب راتب" : "Pay / Advance"}
        </button>
        <button
          type="button"
          onClick={onBonusOrDeduction}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-primary/25 bg-primary/10 text-xs font-bold text-primary transition hover:bg-primary/15 active:scale-[0.98]"
        >
          <Award className="size-3.5" />
          {isAr ? "مكافأة / خصم" : "Bonus / Ded."}
        </button>
      </div>

      <div className="mt-4 divide-y divide-border/60 border-t border-border/60">
        {/* التواصل */}
        <Section title={isAr ? "التواصل" : "Contact"}>
          {employee.phone || employee.email || employee.address ? (
            <ul className="space-y-1">
              {employee.phone && (
                <InfoRow icon={<Phone className="size-3.5" />}>
                  <a href={`tel:${employee.phone}`} className="font-mono hover:text-primary">
                    <PhoneText phone={employee.phone} />
                  </a>
                  <button
                    type="button"
                    onClick={copyPhone}
                    className="ms-auto grid size-6 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                    aria-label={isAr ? "نسخ الرقم" : "Copy number"}
                  >
                    {copiedPhone ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                </InfoRow>
              )}
              {employee.email && (
                <InfoRow icon={<Mail className="size-3.5" />}>
                  <a href={`mailto:${employee.email}`} className="truncate hover:text-primary">
                    {employee.email}
                  </a>
                </InfoRow>
              )}
              {employee.address && (
                <InfoRow icon={<MapPin className="size-3.5" />}>
                  <span className="line-clamp-2">{employee.address}</span>
                </InfoRow>
              )}
            </ul>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {isAr ? "لا توجد بيانات تواصل مسجلة" : "No contact details"}
            </p>
          )}
        </Section>

        {/* بيانات العمل المبسطة */}
        <Section title={isAr ? "بيانات العمل" : "Employment"}>
          <div className="space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <BriefcaseBusiness className="size-3.5 text-primary/80" />
                {isAr ? "المسمى الوظيفي" : "Position"}
              </span>
              <span className="font-semibold text-foreground">
                {employee.position_name || (isAr ? "بدون تحديد" : "Unspecified")}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Wallet className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                {isAr ? "الراتب الشهري" : "Monthly salary"}
              </span>
              <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                {canViewSalary ? <HrMoney amount={baseSalary} /> : "•••"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Calendar className="size-3.5 text-primary/80" />
                {isAr ? "تاريخ التعيين" : "Hire date"}
              </span>
              <span className="font-mono font-semibold text-foreground">
                <Ltr>{formatFormalDate(employee.hire_date, { isRtl: isAr })}</Ltr>
              </span>
            </div>
            {activeContractNumber && (
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <FileText className="size-3.5 text-primary/80" />
                  {isAr ? "العقد النشط" : "Active contract"}
                </span>
                <span className="font-mono font-semibold text-foreground" dir="ltr">
                  {activeContractNumber}
                </span>
              </div>
            )}
            {employee.employee_code && (
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Hash className="size-3.5 text-primary/80" />
                  {isAr ? "الرمز الوظيفي" : "Code"}
                </span>
                <span className="font-mono font-semibold text-foreground" dir="ltr">
                  {employee.employee_code}
                </span>
              </div>
            )}
          </div>
        </Section>

        {/* الملاحظات */}
        {employee.notes && (
          <Section title={isAr ? "ملاحظات" : "Notes"}>
            <p className="whitespace-pre-line text-[11px] leading-relaxed text-muted-foreground">
              {employee.notes}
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
  children,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="px-4 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {icon}
          {title}
        </h3>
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
