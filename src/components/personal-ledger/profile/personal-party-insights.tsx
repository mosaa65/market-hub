import { useMemo } from "react";
import { BarChart3, Coins, HandCoins, Receipt, Wallet } from "lucide-react";
import {
  ProfileActivityChart,
  type ChartMonth,
} from "@/components/contacts/profile/profile-activity-chart";
import { ProfileStatCard } from "@/components/contacts/profile/profile-stat-card";
import { monthKey } from "@/components/customers/profile/profile-months";
import { Ltr } from "@/components/ltr-value";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import type { PersonalLedgerBalance, PersonalLedgerVoucher } from "@/lib/personal-ledger/types";
import { personalMoney } from "../personal-ledger-utils";

export function PersonalPartyKpiStrip({
  isAr,
  currencyCode,
  balance,
  vouchers,
}: {
  isAr: boolean;
  currencyCode: string;
  balance: PersonalLedgerBalance;
  vouchers: PersonalLedgerVoucher[];
}) {
  const stats = useMemo(() => {
    const posted = vouchers.filter(
      (v) => v.currency_code === currencyCode && v.status === "POSTED",
    );
    const payments = posted.filter((v) => v.voucher_type === "PAYMENT");
    const receipts = posted.filter((v) => v.voucher_type === "RECEIPT");
    const totalPayments = payments.reduce((sum, v) => sum + (Number(v.amount) || 0), 0);
    const totalReceipts = receipts.reduce((sum, v) => sum + (Number(v.amount) || 0), 0);
    const totalVolume = totalPayments + totalReceipts;
    const movementCount = payments.length + receipts.length;
    const lastDate = posted.length
      ? [...posted].sort((a, b) => b.voucher_date.localeCompare(a.voucher_date))[0].voucher_date
      : null;

    return {
      totalPayments,
      paymentCount: payments.length,
      totalReceipts,
      receiptCount: receipts.length,
      totalCount: posted.length,
      avgVoucher: movementCount > 0 ? totalVolume / movementCount : 0,
      lastDate,
    };
  }, [vouchers, currencyCode]);

  const owes = balance.net > 0.005;
  const hasCredit = balance.net < -0.005;
  const n = (v: number) => toSystemDigits(String(v));
  const collectionRate =
    stats.totalPayments > 0 ? Math.min(100, (stats.totalReceipts / stats.totalPayments) * 100) : 0;

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
      <ProfileStatCard
        icon={<Wallet />}
        title={
          owes
            ? isAr
              ? "لك عنده"
              : "Owes you"
            : hasCredit
              ? isAr
                ? "له عندك"
                : "You owe"
              : isAr
                ? "الرصيد الحالي"
                : "Current balance"
        }
        value={<Ltr>{personalMoney(Math.abs(balance.net), currencyCode)}</Ltr>}
        tone={owes ? "amber" : hasCredit ? "emerald" : "default"}
        highlight
        hintDot={owes ? "bg-amber-500" : hasCredit ? "bg-emerald-500" : "bg-muted-foreground"}
        hint={
          owes
            ? isAr
              ? "مستحق لك تحصيله"
              : "To collect"
            : hasCredit
              ? isAr
                ? "مستحق عليك سداده"
                : "To pay"
              : isAr
                ? "الحساب خالص"
                : "Settled"
        }
        rows={[
          {
            label: isAr ? "آخر حركة" : "Last activity",
            value: stats.lastDate ? (
              <Ltr>{formatFormalDate(stats.lastDate, { isRtl: isAr })}</Ltr>
            ) : (
              "—"
            ),
          },
        ]}
      />
      <ProfileStatCard
        icon={<HandCoins />}
        title={isAr ? "إجمالي الصرف" : "Total paid out"}
        value={<Ltr>{personalMoney(stats.totalPayments, currencyCode)}</Ltr>}
        tone="rose"
        rows={[
          { label: isAr ? "عدد سندات الصرف" : "Payments", value: n(stats.paymentCount) },
          {
            label: isAr ? "متوسط السند" : "Avg. voucher",
            value: <Ltr>{personalMoney(stats.avgVoucher, currencyCode)}</Ltr>,
          },
        ]}
      />
      <ProfileStatCard
        icon={<Receipt />}
        title={isAr ? "إجمالي القبض" : "Total received"}
        value={<Ltr>{personalMoney(stats.totalReceipts, currencyCode)}</Ltr>}
        tone="emerald"
        meter={stats.totalPayments > 0 ? collectionRate : undefined}
        rows={[
          {
            label: isAr ? "نسبة الاسترداد" : "Recovery rate",
            value: stats.totalPayments > 0 ? `${n(Math.round(collectionRate))}٪` : "—",
            tone: "emerald",
          },
          { label: isAr ? "سندات القبض" : "Receipts", value: n(stats.receiptCount) },
        ]}
      />
      <ProfileStatCard
        icon={<Coins />}
        title={isAr ? "إجمالي الحركات" : "Total movements"}
        value={n(stats.totalCount)}
        tone="sky"
        rows={[
          { label: isAr ? "العملة" : "Currency", value: currencyCode },
          {
            label: isAr ? "سندات صرف وقبض" : "Pay & Rec",
            value: `${n(stats.paymentCount)} / ${n(stats.receiptCount)}`,
          },
        ]}
      />
    </div>
  );
}

export function PersonalPartyActivityChart({
  vouchers,
  currencyCode,
  isAr,
}: {
  vouchers: PersonalLedgerVoucher[];
  currencyCode: string;
  isAr: boolean;
}) {
  const months: ChartMonth[] = useMemo(() => {
    const now = new Date();
    const list: ChartMonth[] = [];
    const byKey = new Map<string, ChartMonth>();
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const row: ChartMonth = { key, primary: 0, secondary: 0, count: 0 };
      list.push(row);
      byKey.set(key, row);
    }
    for (const v of vouchers) {
      if (v.currency_code !== currencyCode || v.status !== "POSTED") continue;
      if (v.voucher_type === "OPENING") continue;
      const bucket = byKey.get(monthKey(v.voucher_date));
      if (!bucket) continue;
      bucket.count += 1;
      if (v.voucher_type === "PAYMENT") bucket.primary += Number(v.amount) || 0;
      else if (v.voucher_type === "RECEIPT") bucket.secondary += Number(v.amount) || 0;
    }
    return list;
  }, [vouchers, currencyCode]);

  return (
    <ProfileActivityChart
      months={months}
      isAr={isAr}
      icon={<BarChart3 className="size-4 text-primary" />}
      title={isAr ? "النشاط الشهري (آخر 12 شهراً)" : "Monthly activity (last 12 months)"}
      primaryLabel={isAr ? "صرف" : "Paid out"}
      secondaryLabel={isAr ? "قبض" : "Received"}
      countUnit={isAr ? "سند" : "voucher"}
      emptyText={isAr ? "لا توجد حركات خلال آخر 12 شهراً" : "No movements in the last 12 months"}
    />
  );
}
