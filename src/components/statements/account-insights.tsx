/**
 * StatementAccountInsights — لوحة «تحليل الحساب» أعلى الكشف (emad-fi-98)
 * ---------------------------------------------------------------------------
 * تعطي المستخدم صورة تفصيلية عن الجهة المختارة دون الحاجة لقراءة كل الحركات:
 *   - العميل/المورد: بيانات التواصل، الحد الائتماني ونسبة استخدامه، عدد الفواتير
 *     وقيمتها، السدادات وآخر سداد، المرتجعات، المستندات المفتوحة والمتبقي عليها
 *     وأقدم مستحق، متوسط قيمة الفاتورة.
 *   - الصندوق/البنك/المحفظة: عدد ومجموع الوارد والصادر، التحويلات، توزيع طرق
 *     الدفع، وأكثر الأطراف تعاملاً.
 * كل الأرقام مشتقة من حركات الكشف نفسها ومن تفاصيل مستنداتها — لا تقدير ولا افتراض.
 */

import { useMemo } from "react";
import {
  CalendarClock,
  FileText,
  HandCoins,
  Phone,
  RotateCcw,
  ShieldAlert,
  Users,
} from "lucide-react";
import { Ltr } from "@/components/ltr-value";
import { withCurrencySymbol } from "@/lib/format";
import { fmtAmount, fmtDate, paymentMethodLabel } from "@/lib/statements/format";
import type {
  StatementEntityType,
  StatementResult,
  StatementTransaction,
} from "@/lib/statements/types";

interface Props {
  result: StatementResult;
  entityType: StatementEntityType;
  lang: "ar" | "en";
  currencySymbol?: string;
}

interface Stat {
  key: string;
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "warn" | "danger" | "good";
  icon?: React.ReactNode;
}

function isInvoiceRow(row: StatementTransaction) {
  return (
    row.kind === "sale" &&
    (row.referenceType === "sales_invoice" || row.referenceType === "purchase_invoice")
  );
}

function amountOf(row: StatementTransaction) {
  return Math.max(row.debit, row.credit);
}

export function StatementAccountInsights({ result, entityType, lang, currencySymbol }: Props) {
  const ar = lang === "ar";
  const money = (v: number) => withCurrencySymbol(fmtAmount(v), currencySymbol);

  const stats = useMemo<Stat[]>(() => {
    const rows = result.transactions;
    const out: Stat[] = [];
    if (entityType === "cash") {
      const inflow = rows.filter((r) => r.debit > 0.004);
      const outflow = rows.filter((r) => r.credit > 0.004);
      const transfers = rows.filter((r) => r.kind === "transfer");
      out.push({
        key: "in",
        label: ar ? "حركات الوارد" : "Inflows",
        value: String(inflow.length),
        hint: money(inflow.reduce((s, r) => s + r.debit, 0)),
        tone: "good",
        icon: <HandCoins className="size-3.5" />,
      });
      out.push({
        key: "out",
        label: ar ? "حركات الصادر" : "Outflows",
        value: String(outflow.length),
        hint: money(outflow.reduce((s, r) => s + r.credit, 0)),
        tone: "danger",
        icon: <HandCoins className="size-3.5" />,
      });
      out.push({
        key: "tr",
        label: ar ? "تحويلات بين الأوعية" : "Transfers",
        value: String(transfers.length),
        hint: money(transfers.reduce((s, r) => s + amountOf(r), 0)),
      });
      const byMethod = new Map<string, number>();
      for (const r of rows) {
        const m = String(r.meta?.paymentMethod ?? "")
          .trim()
          .toLowerCase();
        if (!m) continue;
        byMethod.set(m, (byMethod.get(m) ?? 0) + amountOf(r));
      }
      const topMethods = [...byMethod.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
      if (topMethods.length) {
        out.push({
          key: "methods",
          label: ar ? "أكثر طرق الدفع" : "Top methods",
          value: paymentMethodLabel(topMethods[0][0], lang),
          hint: topMethods
            .map(([m, v]) => `${paymentMethodLabel(m, lang)}: ${fmtAmount(v)}`)
            .join(" · "),
        });
      }
      const byParty = new Map<string, { count: number; total: number }>();
      for (const r of rows) {
        const p = r.details?.counterparty ?? (r.meta?.counterparty as string | undefined);
        if (!p) continue;
        const cur = byParty.get(p) ?? { count: 0, total: 0 };
        cur.count += 1;
        cur.total += amountOf(r);
        byParty.set(p, cur);
      }
      const topParty = [...byParty.entries()].sort((a, b) => b[1].total - a[1].total)[0];
      if (topParty) {
        out.push({
          key: "party",
          label: ar ? "أكثر طرف تعاملاً" : "Top counterparty",
          value: topParty[0],
          hint: `${topParty[1].count} ${ar ? "حركة" : "moves"} · ${money(topParty[1].total)}`,
          icon: <Users className="size-3.5" />,
        });
      }
      return out;
    }

    // ── عميل / مورد ──
    const seenInvoices = new Set<string>();
    const invoices = rows.filter((r) => {
      if (!isInvoiceRow(r)) return false;
      const id = r.referenceId ?? r.id;
      if (seenInvoices.has(id)) return false;
      seenInvoices.add(id);
      return true;
    });
    const invoiceTotal = invoices.reduce(
      (s, r) => s + (r.details?.documentTotal ?? r.documentTotal ?? amountOf(r)),
      0,
    );
    const payments = rows.filter((r) => r.kind === "payment");
    const returns = rows.filter((r) => r.kind === "return");
    const open = invoices.filter(
      (r) => (r.details?.remainingAmount ?? r.remainingAmount ?? 0) > 0.004,
    );
    const openTotal = open.reduce(
      (s, r) => s + (r.details?.remainingAmount ?? r.remainingAmount ?? 0),
      0,
    );
    const oldest = open.reduce<number | null>((max, r) => {
      const age = r.details?.ageDays;
      return age == null ? max : Math.max(max ?? 0, age);
    }, null);
    const lastPayment = [...payments].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
    const lastMove = [...rows].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];

    out.push({
      key: "inv",
      label:
        entityType === "customer"
          ? ar
            ? "فواتير البيع"
            : "Sales invoices"
          : ar
            ? "فواتير الشراء"
            : "Purchase invoices",
      value: String(invoices.length),
      hint: money(invoiceTotal),
      icon: <FileText className="size-3.5" />,
    });
    if (invoices.length) {
      out.push({
        key: "avg",
        label: ar ? "متوسط قيمة الفاتورة" : "Average invoice",
        value: money(invoiceTotal / invoices.length),
      });
    }
    out.push({
      key: "pay",
      label:
        entityType === "customer"
          ? ar
            ? "سندات التحصيل"
            : "Collections"
          : ar
            ? "سندات السداد"
            : "Payments",
      value: String(payments.length),
      hint: money(payments.reduce((s, r) => s + amountOf(r), 0)),
      tone: "good",
      icon: <HandCoins className="size-3.5" />,
    });
    out.push({
      key: "ret",
      label: ar ? "المرتجعات" : "Returns",
      value: String(returns.length),
      hint: money(returns.reduce((s, r) => s + amountOf(r), 0)),
      icon: <RotateCcw className="size-3.5" />,
    });
    out.push({
      key: "open",
      label: ar ? "مستندات غير مسددة" : "Open documents",
      value: String(open.length),
      hint: money(openTotal),
      tone: open.length ? "warn" : "good",
      icon: <ShieldAlert className="size-3.5" />,
    });
    if (oldest != null) {
      out.push({
        key: "age",
        label: ar ? "أقدم مستحق" : "Oldest due",
        value: ar ? `${oldest} يوم` : `${oldest} days`,
        tone: oldest > 90 ? "danger" : oldest > 30 ? "warn" : "default",
        icon: <CalendarClock className="size-3.5" />,
      });
    }
    out.push({
      key: "lastpay",
      label:
        entityType === "customer"
          ? ar
            ? "آخر تحصيل"
            : "Last collection"
          : ar
            ? "آخر سداد"
            : "Last payment",
      value: lastPayment ? fmtDate(lastPayment.occurredAt, lang) : "—",
      hint: lastPayment ? money(amountOf(lastPayment)) : undefined,
    });
    out.push({
      key: "lastmove",
      label: ar ? "آخر حركة" : "Last movement",
      value: lastMove ? fmtDate(lastMove.occurredAt, lang) : "—",
      hint: `${rows.length} ${ar ? "حركة في الفترة" : "movements in period"}`,
    });
    const limit = result.entity?.creditLimit;
    if (entityType === "customer" && limit && limit > 0) {
      const usage = Math.max(0, result.closingBalance) / limit;
      out.push({
        key: "limit",
        label: ar ? "استخدام الحد الائتماني" : "Credit limit usage",
        value: `${Math.round(usage * 100)}%`,
        hint: `${ar ? "الحد" : "Limit"}: ${money(limit)} · ${ar ? "المتاح" : "Available"}: ${money(Math.max(0, limit - Math.max(0, result.closingBalance)))}`,
        tone: usage >= 1 ? "danger" : usage >= 0.8 ? "warn" : "good",
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, entityType, lang, currencySymbol]);

  const entity = result.entity;
  const contact =
    entityType !== "cash" && entity
      ? [entity.phone, entity.email, entity.address].filter(Boolean)
      : [];

  if (!stats.length && !contact.length) return null;

  const toneClass: Record<NonNullable<Stat["tone"]>, string> = {
    default: "text-foreground",
    good: "text-emerald-600",
    warn: "text-amber-600",
    danger: "text-rose-600",
  };

  return (
    <section
      className="rounded-2xl border border-border/60 bg-surface/50 p-3 shadow-[var(--shadow-control)]"
      aria-label={ar ? "تحليل الحساب" : "Account analysis"}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold">{ar ? "تحليل الحساب" : "Account analysis"}</h3>
        {contact.length ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <Phone className="size-3" aria-hidden />
            {contact.map((c) => (
              <Ltr key={String(c)} className="truncate">
                {c}
              </Ltr>
            ))}
          </div>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((stat) => (
          <div
            key={stat.key}
            className="min-w-0 rounded-xl border border-border/50 bg-background/60 px-2.5 py-2"
          >
            <div className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
              {stat.icon}
              <span className="truncate">{stat.label}</span>
            </div>
            <div
              className={`mt-0.5 truncate text-sm font-bold ${toneClass[stat.tone ?? "default"]}`}
              title={stat.value}
            >
              {stat.value}
            </div>
            {stat.hint ? (
              <div className="truncate text-[10px] text-muted-foreground" title={stat.hint}>
                {stat.hint}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
