import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Coins,
  Copy,
  FileText,
  HandCoins,
  Pencil,
  Phone,
  Receipt,
  ShieldCheck,
  User,
  UserRound,
} from "lucide-react";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { Ltr } from "@/components/ltr-value";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { VortexDateBadge } from "@/components/vortex-ui";
import { WhatsAppIcon } from "@/components/whatsapp-icon";
import { toSystemDigits } from "@/lib/format-preferences";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { PersonalLedgerParty, PersonalLedgerVoucher } from "@/lib/personal-ledger/types";
import {
  personalBalanceFor,
  personalMoney,
  personalMovementLabel,
  personalVoucherMethodLabel,
  personalVoucherTypeLabel,
} from "./personal-ledger-utils";
import type { PersonalVoucherDialogType } from "./personal-ledger-voucher-dialog";

export interface PersonalPartyDetailsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  party: PersonalLedgerParty | null;
  currencyCode: string;
  vouchers: PersonalLedgerVoucher[];
  loading?: boolean;
  onEdit?: () => void;
  onVoucher?: (type: PersonalVoucherDialogType) => void;
  onViewProfile?: () => void;
}

/**
 * PersonalPartyDetailsSheet — نفس تصميم وبنية نافذة تفاصيل العميل والمورد
 * (`VortexCustomerDetailsSheet` / `VortexSupplierDetailsSheet`):
 * هوية + زر الملف الشخصي + 3 بطاقات أرقام + شريط تفصيل + تواصل وحساب +
 * أرصدة العملات + ملاحظات + رابط الملف الكامل + شريط إجراءات في التذييل.
 */
export function PersonalPartyDetailsSheet({
  open,
  onOpenChange,
  party,
  currencyCode,
  vouchers,
  loading = false,
  onEdit,
  onVoucher,
  onViewProfile,
}: PersonalPartyDetailsSheetProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const [copiedPhone, setCopiedPhone] = useState(false);

  const closeAfter = (fn?: () => void) =>
    fn
      ? () => {
          fn();
          onOpenChange(false);
        }
      : undefined;

  const balance = useMemo(() => personalBalanceFor(party, currencyCode), [party, currencyCode]);
  const inCurrency = useMemo(
    () => vouchers.filter((v) => v.currency_code === currencyCode),
    [vouchers, currencyCode],
  );

  const stats = useMemo(() => {
    const posted = inCurrency.filter((v) => v.status === "POSTED");
    const payments = posted.filter((v) => v.voucher_type === "PAYMENT");
    const receipts = posted.filter((v) => v.voucher_type === "RECEIPT");
    const opening = posted.filter((v) => v.voucher_type === "OPENING");
    const reversedCount = inCurrency.filter((v) => v.status === "REVERSED").length;
    const lastDate = inCurrency.length
      ? [...inCurrency].sort((a, b) => b.voucher_date.localeCompare(a.voucher_date))[0].voucher_date
      : null;

    return {
      totalPayments: payments.reduce((sum, v) => sum + (Number(v.amount) || 0), 0),
      paymentCount: payments.length,
      totalReceipts: receipts.reduce((sum, v) => sum + (Number(v.amount) || 0), 0),
      receiptCount: receipts.length,
      openingAmount: opening.reduce(
        (sum, v) =>
          sum + (v.relation_type === "OPENING_PAYABLE" ? -1 : 1) * (Number(v.amount) || 0),
        0,
      ),
      hasOpening: opening.length > 0,
      reversedCount,
      totalCount: inCurrency.length,
      lastDate,
      recent: [...inCurrency]
        .sort(
          (a, b) =>
            b.voucher_date.localeCompare(a.voucher_date) ||
            b.created_at.localeCompare(a.created_at),
        )
        .slice(0, 5),
    };
  }, [inCurrency]);

  if (!party) return null;

  const isActive = party.is_active;
  const net = balance.net;
  const phone = party.phone?.trim() || "";
  const whatsappUrl = phone ? `https://wa.me/${phone.replace(/[^\d]/g, "")}` : null;

  const balanceState =
    net > 0.005
      ? {
          label: isAr ? "لك عنده" : "Owed to you",
          hint: isAr ? "مستحق لك تحصيله" : "To collect",
          value: "text-amber-600 dark:text-amber-400",
          dot: "bg-amber-500",
        }
      : net < -0.005
        ? {
            label: isAr ? "له عندك" : "You owe",
            hint: isAr ? "مستحق عليك سداده" : "To pay",
            value: "text-emerald-600 dark:text-emerald-400",
            dot: "bg-emerald-500",
          }
        : {
            label: isAr ? "الرصيد الحالي" : "Current balance",
            hint: isAr ? "الحساب خالص" : "Settled",
            value: "text-foreground",
            dot: "bg-muted-foreground",
          };

  const handleCopyPhone = () => {
    if (!phone || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(phone);
    setCopiedPhone(true);
    window.setTimeout(() => setCopiedPhone(false), 1600);
  };

  const numberOrSkeleton = (content: React.ReactNode) =>
    loading ? <span className="mt-1 block h-6 w-24 animate-pulse rounded-md bg-muted" /> : content;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isAr ? "left" : "right"}
        className="w-full sm:max-w-xl md:max-w-2xl p-0 flex flex-col h-full bg-background/95 backdrop-blur-xl border-s border-border/80 shadow-2xl overflow-hidden"
        dir={isAr ? "rtl" : "ltr"}
      >
        <div className="pointer-events-none absolute -top-12 -right-12 size-48 rounded-full bg-primary/15 blur-3xl" />

        {/* ─── الرأس ─── */}
        <div className="shrink-0 border-b border-border/60 bg-muted/20 p-5 sm:p-6">
          <div className="flex min-w-0 items-center gap-3 pe-10">
            <PartyAvatar name={party.name} className="size-12 select-none text-base" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="truncate text-lg font-black tracking-tight text-foreground sm:text-xl">
                  {party.name}
                </SheetTitle>
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold",
                    isActive
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-border bg-muted/60 text-muted-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      isActive ? "bg-emerald-500" : "bg-muted-foreground",
                    )}
                  />
                  {isActive ? (isAr ? "نشط" : "Active") : isAr ? "موقوف" : "Inactive"}
                </span>
              </div>
              <SheetDescription className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">
                  {isAr ? "شخص — الدفتر الشخصي" : "Personal Ledger Person"}
                </span>
                {party.created_at ? (
                  <>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1">
                      {isAr ? "منذ" : "Since"}
                      <VortexDateBadge date={party.created_at} variant="formal" />
                    </span>
                  </>
                ) : null}
              </SheetDescription>
            </div>
            {onViewProfile ? (
              <button
                type="button"
                onClick={closeAfter(onViewProfile)}
                title={isAr ? "فتح الملف الشخصي" : "Open profile"}
                className="ms-auto inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 text-[11px] font-bold text-primary transition hover:bg-primary/15 active:scale-95"
              >
                <UserRound className="size-3.5" />
                <span className="hidden sm:inline">{isAr ? "الملف الشخصي" : "Profile"}</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* ─── الجسم ─── */}
        <div className="custom-scrollbar flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
          {/* 1. بطاقات الأرقام */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div className="col-span-2 space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5 sm:col-span-1">
              <span className="block text-[11px] font-bold text-muted-foreground">
                {balanceState.label}
              </span>
              <p
                className={cn(
                  "font-mono text-lg font-black tabular-nums sm:text-xl",
                  balanceState.value,
                )}
              >
                <Ltr>{personalMoney(Math.abs(net), currencyCode)}</Ltr>
              </p>
              <span className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
                <span className={cn("size-1.5 rounded-full", balanceState.dot)} />
                {balanceState.hint}
              </span>
            </div>

            <div className="space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5">
              <span className="block text-[11px] font-bold text-muted-foreground">
                {isAr ? "إجمالي الصرف" : "Total paid out"}
              </span>
              {numberOrSkeleton(
                <p className="font-mono text-lg font-black tabular-nums text-rose-600 dark:text-rose-400 sm:text-xl">
                  <Ltr>{personalMoney(stats.totalPayments, currencyCode)}</Ltr>
                </p>,
              )}
              <span className="text-[10px] font-medium text-muted-foreground">
                {toSystemDigits(String(stats.paymentCount))} {isAr ? "سند صرف" : "payments"}
              </span>
            </div>

            <div className="space-y-0.5 rounded-2xl border border-border/70 bg-card p-3.5">
              <span className="block text-[11px] font-bold text-muted-foreground">
                {isAr ? "إجمالي القبض" : "Total received"}
              </span>
              {numberOrSkeleton(
                <p className="font-mono text-lg font-black tabular-nums text-emerald-600 dark:text-emerald-400 sm:text-xl">
                  <Ltr>{personalMoney(stats.totalReceipts, currencyCode)}</Ltr>
                </p>,
              )}
              <span className="text-[10px] font-medium text-muted-foreground">
                {toSystemDigits(String(stats.receiptCount))} {isAr ? "سند قبض" : "receipts"}
              </span>
            </div>
          </div>

          {/* شريط التفصيل */}
          <div className="grid grid-cols-3 gap-2 rounded-2xl border border-border/60 bg-muted/30 p-3 text-center text-xs">
            <div>
              <span className="block text-[10px] font-medium text-muted-foreground">
                {isAr ? "عدد السندات" : "Vouchers"}
              </span>
              <span className="font-mono font-bold text-foreground">
                {toSystemDigits(String(stats.totalCount))}
              </span>
            </div>
            <div>
              <span className="block text-[10px] font-medium text-muted-foreground">
                {isAr ? "سندات معكوسة" : "Reversed"}
              </span>
              <span
                className={cn(
                  "font-mono font-bold",
                  stats.reversedCount > 0
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-muted-foreground",
                )}
              >
                {toSystemDigits(String(stats.reversedCount))}
              </span>
            </div>
            <div>
              <span className="block text-[10px] font-medium text-muted-foreground">
                {isAr ? "آخر حركة" : "Last activity"}
              </span>
              {stats.lastDate ? (
                <VortexDateBadge
                  date={stats.lastDate}
                  variant="subtle"
                  size="sm"
                  className="justify-center"
                />
              ) : (
                <span className="font-bold text-muted-foreground">—</span>
              )}
            </div>
          </div>

          {/* 2. التواصل والحساب */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <User className="size-4 text-primary" />
                {isAr ? "التواصل" : "Contact"}
              </span>
              {phone ? (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <a
                    href={`tel:${phone}`}
                    dir="ltr"
                    className="flex items-center gap-1.5 font-mono font-medium text-foreground hover:text-primary"
                  >
                    <Phone className="size-3.5 text-muted-foreground" />
                    <span>{toSystemDigits(phone)}</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyPhone}
                    title={isAr ? "نسخ الرقم" : "Copy number"}
                    aria-label={isAr ? "نسخ الرقم" : "Copy number"}
                    className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {copiedPhone ? (
                      <Check className="size-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground/70">
                  {isAr ? "لا يوجد رقم هاتف مسجل" : "No phone registered"}
                </p>
              )}
            </div>

            <div className="space-y-2 rounded-2xl border border-border/70 bg-card p-4">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <ShieldCheck className="size-4 text-primary" />
                {isAr ? "ملخص الحساب" : "Account summary"}
              </span>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{isAr ? "العملة المعروضة" : "Displayed currency"}</span>
                <span className="font-mono font-semibold text-foreground">{currencyCode}</span>
              </div>
              <div className="flex items-center justify-between border-t border-border/40 pt-2 text-xs text-muted-foreground">
                <span>{isAr ? "الرصيد الافتتاحي" : "Opening balance"}</span>
                <span className="font-mono font-semibold text-foreground">
                  {stats.hasOpening ? (
                    <span className="inline-flex items-center gap-1.5">
                      <Ltr>{personalMoney(Math.abs(stats.openingAmount), currencyCode)}</Ltr>
                      <span
                        className={cn(
                          "text-[10px] font-bold",
                          stats.openingAmount > 0.005
                            ? "text-amber-600 dark:text-amber-400"
                            : stats.openingAmount < -0.005
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-muted-foreground",
                        )}
                      >
                        {stats.openingAmount > 0.005
                          ? isAr
                            ? "(لك)"
                            : "(Dr)"
                          : stats.openingAmount < -0.005
                            ? isAr
                              ? "(له)"
                              : "(Cr)"
                            : ""}
                      </span>
                    </span>
                  ) : (
                    "—"
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* 3. الأرصدة بجميع العملات */}
          {party.balances.length > 0 ? (
            <div className="space-y-2.5 rounded-2xl border border-border/70 bg-card p-4">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Coins className="size-4 text-primary" />
                {isAr ? "الأرصدة حسب العملة" : "Balances by currency"}
              </span>
              <div className="space-y-1.5">
                {party.balances.map((b) => (
                  <div
                    key={b.currencyCode}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/50 bg-muted/25 px-3 py-2 text-xs"
                  >
                    <span className="font-mono font-bold text-foreground">{b.currencyCode}</span>
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      <span className="text-[11px] text-amber-600 dark:text-amber-400">
                        {isAr ? "عليه:" : "Owed:"}{" "}
                        <Ltr>{personalMoney(b.receivable, b.currencyCode)}</Ltr>
                      </span>
                      <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                        {isAr ? "له:" : "Credit:"}{" "}
                        <Ltr>{personalMoney(b.payable, b.currencyCode)}</Ltr>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* 4. الملاحظات */}
          {party.notes ? (
            <div className="space-y-1 rounded-2xl border border-border/70 bg-card p-3.5 text-xs">
              <span className="flex items-center gap-1.5 font-bold text-foreground">
                <FileText className="size-3.5 text-primary" />
                {isAr ? "ملاحظات" : "Notes"}
              </span>
              <p className="whitespace-pre-line ps-5 leading-relaxed text-muted-foreground">
                {party.notes}
              </p>
            </div>
          ) : null}

          {/* 5. آخر الحركات */}
          <div className="space-y-2.5 rounded-2xl border border-border/70 bg-card p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                <Receipt className="size-4 text-primary" />
                {isAr ? "آخر الحركات" : "Recent movements"} · {currencyCode}
              </span>
              <span className="text-[10px] text-muted-foreground">
                {toSystemDigits(String(stats.totalCount))} {isAr ? "إجمالي" : "total"}
              </span>
            </div>
            {loading ? (
              <div className="space-y-2">
                <div className="h-12 animate-pulse rounded-xl bg-muted/60" />
                <div className="h-12 animate-pulse rounded-xl bg-muted/60" />
              </div>
            ) : stats.recent.length ? (
              <div className="space-y-1.5">
                {stats.recent.map((voucher) => (
                  <div
                    key={voucher.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-muted/20 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-bold text-foreground">
                        {personalVoucherTypeLabel(voucher.voucher_type, isAr)} ·{" "}
                        <span className="font-mono text-primary">
                          {toSystemDigits(voucher.voucher_number)}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                        {toSystemDigits(voucher.voucher_date)} ·{" "}
                        {voucher.voucher_type === "OPENING"
                          ? personalMovementLabel(voucher, isAr)
                          : personalVoucherMethodLabel(voucher, isAr)}
                      </div>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 font-mono text-xs font-bold tabular-nums",
                        voucher.status === "REVERSED"
                          ? "text-muted-foreground line-through"
                          : voucher.voucher_type === "RECEIPT"
                            ? "text-emerald-600 dark:text-emerald-400"
                            : voucher.voucher_type === "PAYMENT"
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-foreground",
                      )}
                    >
                      {voucher.voucher_type === "RECEIPT"
                        ? "+ "
                        : voucher.voucher_type === "PAYMENT"
                          ? "− "
                          : ""}
                      <Ltr>{personalMoney(voucher.amount, voucher.currency_code)}</Ltr>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
                {isAr ? "لا توجد حركات بهذه العملة." : "No movements in this currency."}
              </div>
            )}
          </div>

          {/* 6. الطريق إلى الملف الكامل */}
          {onViewProfile ? (
            <button
              type="button"
              onClick={closeAfter(onViewProfile)}
              className="group flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-dashed border-border/80 px-4 py-3 text-start transition hover:border-primary/40 hover:bg-primary/5"
            >
              <span className="min-w-0">
                <span className="block text-xs font-bold text-foreground">
                  {isAr ? "الملف الكامل للشخص" : "Full person profile"}
                </span>
                <span className="block text-[11px] text-muted-foreground">
                  {isAr
                    ? "الإحصائيات والنشاط الشهري وجميع السندات والأرصدة بالتفصيل"
                    : "Insights, monthly activity, all vouchers and balances in detail"}
                </span>
              </span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition group-hover:text-primary rtl:-scale-x-100" />
            </button>
          ) : null}
        </div>

        {/* ─── التذييل ─── */}
        <div className="shrink-0 border-t border-border/60 bg-muted/20 p-4">
          <div className="flex flex-col items-stretch justify-between gap-2.5 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-background px-3 text-xs font-semibold text-emerald-600 transition hover:bg-emerald-500/10"
                >
                  <WhatsAppIcon className="size-3.5 shrink-0" />
                  <span>{isAr ? "واتساب" : "WhatsApp"}</span>
                </a>
              ) : null}
              {onEdit ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={closeAfter(onEdit)}
                  className="h-9 gap-1.5 rounded-xl border-amber-500/35 text-xs font-bold text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
                >
                  <Pencil className="size-3.5 shrink-0" />
                  <span>{isAr ? "تعديل" : "Edit"}</span>
                </Button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {isActive && onVoucher ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={closeAfter(() => onVoucher("PAYMENT"))}
                    className="h-9 flex-1 gap-1.5 rounded-xl border-rose-500/30 text-xs font-bold text-rose-600 hover:bg-rose-500/10 sm:flex-initial dark:text-rose-400"
                  >
                    <HandCoins className="size-3.5 shrink-0" />
                    <span>{isAr ? "سند صرف" : "Payment"}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={closeAfter(() => onVoucher("RECEIPT"))}
                    className="h-9 flex-1 gap-1.5 rounded-xl text-xs font-bold sm:flex-initial"
                  >
                    <Receipt className="size-3.5 shrink-0" />
                    <span>{isAr ? "سند قبض" : "Receipt"}</span>
                  </Button>
                </>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                className="h-9 rounded-xl text-xs"
              >
                {isAr ? "إغلاق" : "Close"}
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
