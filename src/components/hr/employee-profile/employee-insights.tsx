/**
 * لوحة مؤشرات ملف الموظف — شريط 4 بطاقات إجماليات + رسم نشاط آخر 12 شهراً.
 *
 * مطابقة تماماً لهيكل `customer-insights.tsx` و`ProfileStatCard` و`ProfileActivityChart`.
 * كل الأرقام تُحسب من السجل الموحّد للموظف (صرف راتب، سلف، مكافآت، خصومات).
 */
import { useMemo } from "react";
import { Award, Banknote, BarChart3, HandCoins, Wallet } from "lucide-react";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { monthKey } from "@/components/customers/profile/profile-months";
import { ProfileStatCard } from "@/components/contacts/profile/profile-stat-card";
import {
  ProfileActivityChart,
  type ChartMonth,
} from "@/components/contacts/profile/profile-activity-chart";
import type { PayrollRecord } from "@/components/hr/payroll-records";

export interface EmployeeProfileStats {
  monthlySalary: number;
  remainingThisMonth: number;
  withdrawnAdvances: number;
  totalDisbursed: number;
  bonusesTotal: number;
  deductionsTotal: number;
  vouchersCount: number;
  bonusesCount: number;
  deductionsCount: number;
  lastActivity: string | null;
}

/* ─────────────── بطاقات الإجماليات الأربع ─────────────── */

export function EmployeeKpiStrip({
  stats,
  canViewSalary,
  positionName,
  isAr,
}: {
  stats: EmployeeProfileStats;
  canViewSalary: boolean;
  positionName: string | null;
  isAr: boolean;
}) {
  const n = (v: number) => toSystemDigits(v);
  const netAdjustments = Math.round((stats.bonusesTotal - stats.deductionsTotal) * 100) / 100;
  const expectedBase = Math.max(0, stats.monthlySalary + netAdjustments);
  const remainingPct =
    canViewSalary && expectedBase > 0
      ? Math.min(100, Math.max(0, (stats.remainingThisMonth / expectedBase) * 100))
      : undefined;

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
      <ProfileStatCard
        icon={<Wallet />}
        title={isAr ? "الراتب الشهري" : "Monthly salary"}
        value={canViewSalary ? money(stats.monthlySalary) : "•••"}
        tone="emerald"
        highlight
        hintDot="bg-emerald-500"
        hint={positionName || (isAr ? "الراتب الأساسي المعتمد" : "Approved monthly salary")}
        rows={[
          {
            label: isAr ? "آخر حركة" : "Last activity",
            value: stats.lastActivity ? (
              <Ltr>{formatFormalDate(stats.lastActivity, { isRtl: isAr })}</Ltr>
            ) : (
              "—"
            ),
          },
        ]}
      />

      <ProfileStatCard
        icon={<Banknote />}
        title={isAr ? "المتبقي المتوقع" : "Est. remaining"}
        value={canViewSalary ? money(stats.remainingThisMonth) : "•••"}
        tone={stats.remainingThisMonth > 0.009 ? "primary" : "default"}
        iconTone="primary"
        meter={remainingPct}
        meterTone="primary"
        rows={[
          {
            label: isAr ? "المسحوب والسلف" : "Withdrawn",
            value: <Ltr>{money(stats.withdrawnAdvances)}</Ltr>,
            tone: stats.withdrawnAdvances > 0 ? "amber" : "default",
          },
          {
            label: isAr ? "صافي الإضافات" : "Net adj.",
            value: (
              <Ltr>
                {netAdjustments < 0 ? "−" : ""}
                {money(Math.abs(netAdjustments))}
              </Ltr>
            ),
            tone: netAdjustments >= 0 ? "emerald" : "rose",
          },
        ]}
      />

      <ProfileStatCard
        icon={<HandCoins />}
        title={isAr ? "المسحوب والسلف" : "Withdrawn & advances"}
        value={money(stats.withdrawnAdvances)}
        tone={stats.withdrawnAdvances > 0.009 ? "amber" : "default"}
        iconTone="amber"
        rows={[
          {
            label: isAr ? "إجمالي المنصرف" : "Total paid",
            value: <Ltr>{money(stats.totalDisbursed)}</Ltr>,
          },
          {
            label: isAr ? "سندات الصرف" : "Vouchers",
            value: n(stats.vouchersCount),
          },
        ]}
      />

      <ProfileStatCard
        icon={<Award />}
        title={isAr ? "المكافآت والخصومات" : "Bonuses & deductions"}
        value={money(Math.abs(netAdjustments))}
        tone={netAdjustments > 0 ? "emerald" : netAdjustments < 0 ? "rose" : "default"}
        hint={
          netAdjustments > 0
            ? isAr
              ? "صافي مكافآت مُضافة"
              : "Net bonus added"
            : netAdjustments < 0
              ? isAr
                ? "صافي خصومات مطبّقة"
                : "Net deduction applied"
              : isAr
                ? "لا توجد تعديلات معلّقة"
                : "Balanced"
        }
        rows={[
          {
            label: isAr
              ? `مكافآت (${n(stats.bonusesCount)})`
              : `Bonuses (${n(stats.bonusesCount)})`,
            value: <Ltr>{money(stats.bonusesTotal)}</Ltr>,
            tone: stats.bonusesTotal > 0 ? "emerald" : "default",
          },
          {
            label: isAr
              ? `خصومات (${n(stats.deductionsCount)})`
              : `Deductions (${n(stats.deductionsCount)})`,
            value: <Ltr>{money(stats.deductionsTotal)}</Ltr>,
            tone: stats.deductionsTotal > 0 ? "rose" : "default",
          },
        ]}
      />
    </div>
  );
}

/* ─────────────── نشاط آخر 12 شهراً ─────────────── */

export function EmployeeActivityChart({
  records,
  isAr,
}: {
  records: PayrollRecord[];
  isAr: boolean;
}) {
  const months = useMemo<ChartMonth[]>(() => {
    const now = new Date();
    const list: ChartMonth[] = [];
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      list.push({
        key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
        primary: 0,
        secondary: 0,
        count: 0,
      });
    }
    const index = new Map(list.map((row, i) => [row.key, i]));
    for (const r of records) {
      if (r.status === "CANCELLED") continue;
      const i = index.get(monthKey(r.createdAt));
      if (i === undefined) continue;
      list[i].count += 1;
      if (r.kind === "salary" || r.kind === "advance") {
        list[i].primary += r.amount;
      } else if (r.kind === "bonus") {
        list[i].secondary += r.amount;
      }
    }
    return list;
  }, [records]);

  return (
    <ProfileActivityChart
      months={months}
      isAr={isAr}
      icon={<BarChart3 />}
      title={isAr ? "الرواتب والحركات آخر 12 شهراً" : "Payroll · last 12 months"}
      primaryLabel={isAr ? "صرف وسلف" : "Disbursed"}
      secondaryLabel={isAr ? "مكافآت" : "Bonuses"}
      countUnit={isAr ? "سند" : "vouchers"}
      emptyText={
        isAr ? "لا حركات رواتب خلال آخر 12 شهراً" : "No payroll activity in last 12 months"
      }
    />
  );
}
