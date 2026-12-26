/**
 * سجل جلسات الكاشير وتقرير الجلسة (E8).
 */
import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, CheckCircle2, Loader2, LockKeyhole, Plus, RefreshCw } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { toSystemDigits } from "@/lib/format-preferences";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/sonner";
import type { Tone } from "@/design/styles";
import { useAuth } from "@/lib/auth";
import { useBaseCurrency } from "@/hooks/use-base-currency";
import {
  useApproveCashierSession,
  useCanApproveCashierSession,
  useCashierSession,
  useCashierSessions,
} from "@/hooks/use-cashier-sessions";
import {
  SESSION_STATUS_LABEL,
  summarizeVariances,
  type CashierSession,
  type CashierSessionStatus,
} from "@/lib/cashier/sessions";
import { OpenSessionDialog } from "./open-session-dialog";
import { CloseSessionDialog } from "./close-session-dialog";
import { SessionVarianceTable } from "./session-variance-table";

const STATUS_TONE: Record<CashierSessionStatus, Tone> = {
  OPEN: "info",
  CLOSED: "warning",
  APPROVED: "success",
};

function formatStamp(value: string | null | undefined, isAr: boolean): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return toSystemDigits(
    d.toLocaleString(isAr ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" }),
  );
}

function SessionStatus({ status, isAr }: { status: CashierSessionStatus; isAr: boolean }) {
  return (
    <StatusBadge tone={STATUS_TONE[status]} dot>
      {isAr ? SESSION_STATUS_LABEL[status].ar : SESSION_STATUS_LABEL[status].en}
    </StatusBadge>
  );
}

function VarianceSummary({ session, isAr }: { session: CashierSession; isAr: boolean }) {
  if (session.status === "OPEN" || session.variances.length === 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const summary = summarizeVariances(session.variances);
  if (summary.balanced) {
    return (
      <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
        {isAr ? "مطابق" : "Balanced"}
      </span>
    );
  }
  return (
    <span className="text-xs font-semibold">
      {summary.shortages.length > 0 && (
        <span className="text-rose-600 dark:text-rose-400">
          {isAr ? "عجز: " : "Short: "}
          {summary.shortages.join("، ")}
        </span>
      )}
      {summary.shortages.length > 0 && summary.overages.length > 0 && " · "}
      {summary.overages.length > 0 && (
        <span className="text-amber-600 dark:text-amber-400">
          {isAr ? "زيادة: " : "Over: "}
          {summary.overages.join("، ")}
        </span>
      )}
    </span>
  );
}

export function CashierSessionsRegister() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const [status, setStatus] = useState<CashierSessionStatus | "ALL">("ALL");
  const [openDialog, setOpenDialog] = useState(false);
  const sessionsQ = useCashierSessions({ status });
  const sessions = useMemo(() => sessionsQ.data ?? [], [sessionsQ.data]);

  const filters: Array<{ id: CashierSessionStatus | "ALL"; ar: string; en: string }> = [
    { id: "ALL", ar: "الكل", en: "All" },
    { id: "OPEN", ar: "مفتوحة", en: "Open" },
    { id: "CLOSED", ar: "بانتظار الاعتماد", en: "Awaiting approval" },
    { id: "APPROVED", ar: "معتمدة", en: "Approved" },
  ];

  return (
    <div dir={isAr ? "rtl" : "ltr"} className="mx-auto w-full max-w-5xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{isAr ? "جلسات الكاشير" : "Cashier sessions"}</h1>
          <p className="text-sm text-muted-foreground">
            {isAr
              ? "فتح الوردية بعهدة لكل عملة، وعدّ الإغلاق، ومقارنة المتوقع بالفعلي، واعتماد المدير."
              : "Open shifts with a float per currency, count at close, compare expected vs actual, manager approval."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void sessionsQ.refetch()}
            disabled={sessionsQ.isFetching}
          >
            <RefreshCw className={sessionsQ.isFetching ? "size-4 animate-spin" : "size-4"} />
          </Button>
          <Button size="sm" onClick={() => setOpenDialog(true)}>
            <Plus className="size-4" />
            {isAr ? "فتح جلسة" : "Open session"}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setStatus(f.id)}
            className={
              status === f.id
                ? "rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary"
                : "rounded-full border border-border px-3 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
            }
          >
            {isAr ? f.ar : f.en}
          </button>
        ))}
      </div>

      {sessionsQ.isLoading ? (
        <div className="grid place-items-center rounded-xl border border-border/80 p-10 text-sm text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </div>
      ) : sessionsQ.error ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-sm text-rose-700 dark:text-rose-300">
          {(sessionsQ.error as Error).message}
        </div>
      ) : sessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          {isAr
            ? "لا توجد جلسات بعد. افتح أول جلسة من هنا أو من نقطة البيع."
            : "No sessions yet. Open one here or from the POS."}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border/80">
          <table className="w-full min-w-[680px] text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start">{isAr ? "رقم الجلسة" : "Session"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "الصندوق" : "Cashbox"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "الفتح" : "Opened"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "الإغلاق" : "Closed"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "العملات" : "Currencies"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "الفرق" : "Variance"}</th>
                <th className="px-3 py-2 text-start">{isAr ? "الحالة" : "Status"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {sessions.map((s) => (
                <tr
                  key={s.id}
                  className="cursor-pointer hover:bg-muted/40"
                  onClick={() =>
                    void navigate({
                      to: "/cashier-sessions/$sessionId",
                      params: { sessionId: s.id },
                    } as never)
                  }
                >
                  <td className="px-3 py-2 font-mono font-semibold">{s.session_number}</td>
                  <td className="px-3 py-2">{s.cashbox?.name_ar ?? "—"}</td>
                  <td className="px-3 py-2 text-xs">{formatStamp(s.opened_at, isAr)}</td>
                  <td className="px-3 py-2 text-xs">{formatStamp(s.closed_at, isAr)}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {s.lines.map((l) => l.currency_code).join(" · ")}
                  </td>
                  <td className="px-3 py-2">
                    <VarianceSummary session={s} isAr={isAr} />
                  </td>
                  <td className="px-3 py-2">
                    <SessionStatus status={s.status} isAr={isAr} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <OpenSessionDialog
        open={openDialog}
        onOpenChange={setOpenDialog}
        isAr={isAr}
        onOpened={(r) =>
          void navigate({
            to: "/cashier-sessions/$sessionId",
            params: { sessionId: r.sessionId },
          } as never)
        }
      />
    </div>
  );
}

export function CashierSessionReport({ sessionId }: { sessionId: string }) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { user } = useAuth();
  const base = useBaseCurrency();
  const canApprove = useCanApproveCashierSession();
  const sessionQ = useCashierSession(sessionId);
  const approve = useApproveCashierSession();
  const [closeOpen, setCloseOpen] = useState(false);
  const session = sessionQ.data ?? null;

  if (sessionQ.isLoading) {
    return (
      <div className="grid place-items-center p-10">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (sessionQ.error || !session) {
    return (
      <div dir={isAr ? "rtl" : "ltr"} className="mx-auto max-w-3xl space-y-3 p-4">
        <Link
          to="/cashier-sessions"
          className="inline-flex items-center gap-1 text-sm text-primary"
        >
          <ArrowRight className="size-4 rtl:rotate-0 ltr:rotate-180" />
          {isAr ? "جلسات الكاشير" : "Cashier sessions"}
        </Link>
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-4 text-sm text-rose-700 dark:text-rose-300">
          {sessionQ.error
            ? (sessionQ.error as Error).message
            : isAr
              ? "الجلسة غير موجودة"
              : "Session not found"}
        </div>
      </div>
    );
  }

  const canClose = session.status === "OPEN" && (session.cashier_id === user?.id || canApprove);
  const summary = summarizeVariances(session.variances);

  async function onApprove() {
    try {
      await approve.mutateAsync({ sessionId: session!.id });
      toast.success(
        isAr
          ? summary.balanced
            ? "اعتُمدت الجلسة"
            : "اعتُمدت الجلسة ورُحّل قيد العجز/الزيادة"
          : "Session approved",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : isAr ? "تعذّر الاعتماد" : "Approval failed");
    }
  }

  return (
    <div dir={isAr ? "rtl" : "ltr"} className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <Link to="/cashier-sessions" className="inline-flex items-center gap-1 text-sm text-primary">
        <ArrowRight className="size-4 ltr:rotate-180" />
        {isAr ? "جلسات الكاشير" : "Cashier sessions"}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border/80 bg-card p-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h1 className="font-mono text-lg font-bold">{session.session_number}</h1>
            <SessionStatus status={session.status} isAr={isAr} />
          </div>
          <p className="text-sm text-muted-foreground">
            {(isAr ? "الصندوق: " : "Cashbox: ") + (session.cashbox?.name_ar ?? "—")}
          </p>
          <p className="text-xs text-muted-foreground">
            {(isAr ? "الفتح: " : "Opened: ") + formatStamp(session.opened_at, isAr)}
            {session.closed_at &&
              ` · ${isAr ? "الإغلاق: " : "Closed: "}${formatStamp(session.closed_at, isAr)}`}
            {session.approved_at &&
              ` · ${isAr ? "الاعتماد: " : "Approved: "}${formatStamp(session.approved_at, isAr)}`}
          </p>
          {session.note && <p className="text-xs">{session.note}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {canClose && (
            <Button onClick={() => setCloseOpen(true)}>
              <LockKeyhole className="size-4" />
              {isAr ? "إغلاق الجلسة والعدّ" : "Close & count"}
            </Button>
          )}
          {session.status === "CLOSED" && canApprove && (
            <Button onClick={onApprove} disabled={approve.isPending}>
              {approve.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CheckCircle2 className="size-4" />
              )}
              {isAr ? "اعتماد الإغلاق" : "Approve close"}
            </Button>
          )}
        </div>
      </div>

      {session.status === "CLOSED" && !canApprove && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-800 dark:text-amber-200">
          {isAr
            ? "الجلسة مغلقة وبانتظار اعتماد المدير أو المالك."
            : "Closed and awaiting manager/owner approval."}
        </div>
      )}
      {session.status !== "OPEN" && !summary.balanced && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-sm text-rose-700 dark:text-rose-300">
          {isAr
            ? `يوجد فرق في: ${[...summary.shortages, ...summary.overages].join("، ")}. ${session.status === "CLOSED" ? "يُرحَّل قيد العجز/الزيادة لكل عملة عند الاعتماد." : ""}`
            : `Variance in: ${[...summary.shortages, ...summary.overages].join(", ")}.`}
        </div>
      )}

      <SessionVarianceTable session={session} baseCurrency={base.code} isAr={isAr} />

      {canClose && (
        <CloseSessionDialog
          session={session}
          open={closeOpen}
          onOpenChange={setCloseOpen}
          isAr={isAr}
        />
      )}
    </div>
  );
}
