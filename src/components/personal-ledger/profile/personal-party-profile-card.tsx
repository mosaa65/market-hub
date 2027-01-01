import { forwardRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import {
  Calendar,
  Check,
  Coins,
  Copy,
  FileText,
  HandCoins,
  Pencil,
  Phone,
  Receipt,
} from "lucide-react";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { Ltr } from "@/components/ltr-value";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { PersonalLedgerParty } from "@/lib/personal-ledger/types";
import { personalMoney } from "../personal-ledger-utils";

interface PersonalPartyProfileCardProps {
  party: PersonalLedgerParty;
  isAr: boolean;
  currencyCode: string;
  netBalance: number;
  onReceipt: () => void;
  onPayment: () => void;
  onEdit: () => void;
}

/**
 * بطاقة هوية شخص الدفتر الشخصي — نفس تصميم `CustomerProfileCard` / `SupplierProfileCard`:
 * غلاف رفيع، صورة دائرية وحالة النشاط، شارات، 4 إجراءات دائرية سريعة، إجراءان أساسيان
 * (سند قبض / سند صرف)، ثم أقسام التواصل والأرصدة والملاحظات.
 */
export function PersonalPartyProfileCard({
  party,
  isAr,
  currencyCode,
  netBalance,
  onReceipt,
  onPayment,
  onEdit,
}: PersonalPartyProfileCardProps) {
  const [copied, setCopied] = useState(false);
  const phone = party.phone?.trim() || "";
  const whatsappUrl = phone ? `https://wa.me/${phone.replace(/[^\d]/g, "")}` : undefined;

  const copyPhone = () => {
    if (!phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(phone);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <aside className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm lg:sticky lg:top-4">
      {/* الغلاف الرفيع */}
      <div className="relative h-16 bg-gradient-to-l from-primary/35 via-primary/10 to-emerald-500/20 lg:h-20">
        <div className="absolute inset-0 opacity-50 [background-image:radial-gradient(circle_at_15%_40%,rgba(255,255,255,0.35),transparent_40%),radial-gradient(circle_at_85%_60%,rgba(255,255,255,0.2),transparent_35%)]" />
      </div>

      {/* الهوية */}
      <div className="relative -mt-9 flex items-end gap-3 px-4 lg:-mt-11 lg:flex-col lg:items-center lg:text-center">
        <div className="relative shrink-0">
          <PartyAvatar
            name={party.name}
            className="size-[72px] text-2xl shadow-lg ring-4 ring-card lg:size-[88px] lg:text-3xl"
          />
          <span
            className={cn(
              "absolute bottom-1 end-1 size-4 rounded-full border-[3px] border-card",
              party.is_active ? "bg-emerald-500" : "bg-muted-foreground",
            )}
            title={party.is_active ? (isAr ? "نشط" : "Active") : isAr ? "موقوف" : "Inactive"}
          />
        </div>
        <div className="min-w-0 pb-1 lg:pb-0">
          <h1 className="truncate text-lg font-black leading-tight text-foreground lg:text-xl">
            {party.name}
          </h1>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground lg:justify-center">
            <Calendar className="size-3" />
            {isAr ? "مسجل منذ" : "Since"}{" "}
            <Ltr>{formatFormalDate(party.created_at, { isRtl: isAr })}</Ltr>
          </p>
        </div>
      </div>

      {/* الشارات */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-4 lg:justify-center">
        <Chip tone={party.is_active ? "emerald" : "muted"}>
          {party.is_active ? (isAr ? "نشط" : "Active") : isAr ? "موقوف" : "Inactive"}
        </Chip>
        {netBalance > 0.005 ? (
          <Chip tone="amber">{isAr ? "لك عنده" : "Owes you"}</Chip>
        ) : netBalance < -0.005 ? (
          <Chip tone="sky">{isAr ? "له عندك" : "You owe"}</Chip>
        ) : (
          <Chip tone="muted">{isAr ? "حساب خالص" : "Settled"}</Chip>
        )}
        {party.balances.length > 1 ? (
          <Chip tone="primary">
            {toSystemDigits(String(party.balances.length))} {isAr ? "عملات" : "currencies"}
          </Chip>
        ) : null}
      </div>

      {/* إجراءات دائرية سريعة */}
      <div className="mt-4 grid grid-cols-4 gap-1 px-3">
        <RoundAction label={isAr ? "واتساب" : "WhatsApp"} href={whatsappUrl} tone="emerald">
          <WhatsAppIcon className="size-[18px]" />
        </RoundAction>
        <RoundAction label={isAr ? "اتصال" : "Call"} href={phone ? `tel:${phone}` : undefined}>
          <Phone className="size-4" />
        </RoundAction>
        <RoundAction
          label={isAr ? "سند قبض" : "Receipt"}
          onClick={onReceipt}
          disabled={!party.is_active}
        >
          <Receipt className="size-4" />
        </RoundAction>
        <RoundAction label={isAr ? "تعديل" : "Edit"} onClick={onEdit}>
          <Pencil className="size-4" />
        </RoundAction>
      </div>

      {/* الإجراءان الأساسيان */}
      {party.is_active ? (
        <div className="mt-3 grid grid-cols-2 gap-2 px-4">
          <button
            type="button"
            onClick={onReceipt}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-primary text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.98]"
          >
            <Receipt className="size-3.5" />
            {isAr ? "سند قبض" : "Receipt"}
          </button>
          <button
            type="button"
            onClick={onPayment}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs font-bold text-rose-600 transition hover:bg-rose-500/15 active:scale-[0.98] dark:text-rose-400"
          >
            <HandCoins className="size-3.5" />
            {isAr ? "سند صرف" : "Payment"}
          </button>
        </div>
      ) : null}

      <div className="mt-4 divide-y divide-border/60 border-t border-border/60">
        {/* التواصل */}
        <Section title={isAr ? "التواصل" : "Contact"}>
          {phone ? (
            <ul className="space-y-1">
              <InfoRow icon={<Phone className="size-3.5" />}>
                <a href={`tel:${phone}`} className="font-mono hover:text-primary">
                  <Ltr>{toSystemDigits(phone)}</Ltr>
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
            </ul>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {isAr ? "لا يوجد رقم هاتف مسجل" : "No contact details"}
            </p>
          )}
        </Section>

        {/* الأرصدة حسب العملة */}
        {party.balances.length > 0 ? (
          <Section
            title={isAr ? "الأرصدة حسب العملة" : "Balances by currency"}
            icon={<Coins className="size-3.5 text-primary" />}
          >
            <div className="space-y-1.5">
              {party.balances.map((b) => {
                const active = b.currencyCode === currencyCode;
                return (
                  <div
                    key={b.currencyCode}
                    className={cn(
                      "flex items-center justify-between rounded-xl border px-2.5 py-2 text-[11px]",
                      active
                        ? "border-primary/30 bg-primary/[0.06]"
                        : "border-border/50 bg-muted/20",
                    )}
                  >
                    <span className="font-mono font-bold text-foreground">{b.currencyCode}</span>
                    <span
                      className={cn(
                        "font-mono font-bold tabular-nums",
                        b.net > 0.005
                          ? "text-amber-600 dark:text-amber-400"
                          : b.net < -0.005
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-muted-foreground",
                      )}
                    >
                      <Ltr>{personalMoney(Math.abs(b.net), b.currencyCode)}</Ltr>
                      <span className="ms-1 text-[9px] font-medium opacity-80">
                        {b.net > 0.005
                          ? isAr
                            ? "عليه"
                            : "due"
                          : b.net < -0.005
                            ? isAr
                              ? "له"
                              : "credit"
                            : ""}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </Section>
        ) : null}

        {/* الملاحظات */}
        {party.notes ? (
          <Section
            title={isAr ? "ملاحظات" : "Notes"}
            icon={<FileText className="size-3.5 text-primary" />}
          >
            <p className="whitespace-pre-line text-[11px] leading-relaxed text-muted-foreground">
              {party.notes}
            </p>
          </Section>
        ) : null}
      </div>
    </aside>
  );
}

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
    <div className="space-y-2 px-4 py-3.5">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-foreground">
        {icon}
        <span>{title}</span>
      </div>
      {children}
    </div>
  );
}

function InfoRow({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="shrink-0 text-muted-foreground/80">{icon}</span>
      {children}
    </li>
  );
}

function Chip({
  tone,
  children,
}: {
  tone: "emerald" | "amber" | "sky" | "primary" | "muted";
  children: ReactNode;
}) {
  const styles = {
    emerald: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    amber: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    sky: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    primary: "border-primary/25 bg-primary/10 text-primary",
    muted: "border-border bg-muted/60 text-muted-foreground",
  }[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
        styles,
      )}
    >
      {children}
    </span>
  );
}

const RoundAction = forwardRef<
  HTMLButtonElement,
  {
    label: string;
    href?: string;
    tone?: "default" | "emerald";
    disabled?: boolean;
    children: ReactNode;
  } & ButtonHTMLAttributes<HTMLButtonElement>
>(({ label, href, tone = "default", disabled, children, className, ...props }, ref) => {
  const isDisabled = disabled || (!href && !props.onClick);
  const circleClass = cn(
    "mx-auto grid size-10 place-items-center rounded-full border transition",
    tone === "emerald"
      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400"
      : "border-border/80 bg-surface/80 text-foreground hover:border-primary/40 hover:text-primary",
    isDisabled && "pointer-events-none opacity-40",
    className,
  );
  if (href) {
    return (
      <a
        href={href}
        target={href.startsWith("http") ? "_blank" : undefined}
        rel={href.startsWith("http") ? "noreferrer" : undefined}
        className="flex flex-col items-center gap-1 text-center"
      >
        <span className={circleClass}>{children}</span>
        <span className="text-[10px] font-semibold text-muted-foreground">{label}</span>
      </a>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      disabled={isDisabled}
      className="flex cursor-pointer flex-col items-center gap-1 text-center disabled:cursor-not-allowed"
      {...props}
    >
      <span className={circleClass}>{children}</span>
      <span className="text-[10px] font-semibold text-muted-foreground">{label}</span>
    </button>
  );
});
RoundAction.displayName = "RoundAction";
