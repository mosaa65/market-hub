/**
 * تسجيل سحب للمالك — بنفس تخطيط شاشة إنشاء المصروف وفاتورة المبيعات:
 * - عمود المستند (يمينًا): اختيار غرض السحب ثم جدول البند (الغرض • البيان • المبلغ)
 *   مع حقلَي المستفيد والملاحظات الاختياريين.
 * - لوحة القرار / السلة الجانبية (يسارًا، ممتدة لأسفل الواجهة): التاريخ، مصدر السحب،
 *   وبطاقة الإجمالي وزر الاعتماد والترحيل.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, HandCoins, Loader2 } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";
import { useFormNavigationScope } from "@/hooks/use-form-navigation";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import { AmountInput } from "@/components/ui/amount-input";
import { PosLabeledField, POS_FIELD_CLASS } from "@/components/commerce/pos-labeled-field";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { useDrawingsAccounts, useOwnerDrawingMutations } from "@/hooks/use-owner-drawings";
import {
  OWNER_DRAWING_PURPOSES,
  OWNER_DRAWING_PURPOSE_META,
  type OwnerDrawingPurpose,
} from "@/lib/owner-drawings/purposes";
import { OwnerDrawingPurposeIcon } from "./owner-drawing-purpose-icon";

const stepLabel =
  "flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground";

function StepBadge({ n }: { n: string }) {
  return (
    <span className="grid size-4 place-items-center rounded-full bg-primary/10 font-mono text-[9px] text-primary">
      {n}
    </span>
  );
}

/** البيان التلقائي حين يترك المستخدم البيان فارغًا — لكل الأغراض عدا «أخرى». */
function autoDescription(purpose: OwnerDrawingPurpose, ar: boolean): string {
  if (purpose === "OTHER") return "";
  const meta = OWNER_DRAWING_PURPOSE_META[purpose];
  return ar ? meta.ar : meta.en;
}

export function OwnerDrawingCreatePage() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const navigate = useNavigate();
  const scopeRef = useFormNavigationScope<HTMLDivElement>();

  const accountsQuery = useDrawingsAccounts();
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const { create } = useOwnerDrawingMutations();

  const [drawingDate, setDrawingDate] = useState(todayKey());
  const [amount, setAmount] = useState<number | null>(null);
  const [purpose, setPurpose] = useState<OwnerDrawingPurpose>("HOUSEHOLD");
  const [accountId, setAccountId] = useState("");
  const [description, setDescription] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [settlement, setSettlement] = useState<PaymentSettlementSelection>({
    method: "cash",
    paymentMethodId: "cash",
  });
  const [showErrors, setShowErrors] = useState(false);
  const requestKey = useRef(crypto.randomUUID());

  // الحساب الافتراضي: مسحوبات المالك 3211 إن وُجد، وإلا أول حساب مسحوبات.
  useEffect(() => {
    if (accountId || accounts.length === 0) return;
    setAccountId((accounts.find((a) => a.code === "3211") ?? accounts[0]).id);
  }, [accounts, accountId]);

  const value = amount ?? 0;
  const effectiveDescription = description.trim() || autoDescription(purpose, ar);
  const vesselLabel =
    settlement.cashboxName ||
    settlement.bankAccountName ||
    (ar ? "الصندوق / البنك / المحفظة" : "Cashbox / bank / wallet");

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!(value > 0)) e.amount = ar ? "أدخل مبلغ السحب" : "Enter an amount";
    if (!effectiveDescription)
      e.description = ar ? "اكتب بيان السحب عند اختيار «أخرى»" : "Enter a description for “Other”";
    if (!accountId)
      e.account = accountsQuery.isLoading
        ? ar
          ? "جارٍ تحميل حساب المسحوبات…"
          : "Loading the drawings account…"
        : ar
          ? "لا يوجد حساب مسحوبات (3211) في شجرة الحسابات"
          : "No drawings account (3211) in the chart of accounts";
    // بدون اختيار صندوق أو بنك يُصرف من الصندوق الافتراضي، كبقية الشاشات.
    if (settlement.method === "cheque" || settlement.method === "credit")
      e.vessel = ar ? "المسحوبات تُصرف نقدًا أو من بنك أو محفظة" : "Pay from cash, bank, or wallet";
    return e;
  }, [value, accountId, accountsQuery.isLoading, effectiveDescription, settlement, ar]);
  const err = (k: string) => (showErrors ? errors[k] : undefined);

  const submit = async () => {
    setShowErrors(true);
    const first = Object.values(errors)[0];
    if (first) {
      toast.error(first);
      return;
    }
    try {
      const res = await create.mutateAsync({
        drawingDate,
        amount: value,
        purpose,
        ownerAccountId: accountId,
        description: effectiveDescription,
        beneficiaryName: beneficiary.trim() || null,
        referenceNo: settlement.reference || null,
        notes: notes.trim() || null,
        cashboxId: settlement.bankAccountId ? null : settlement.cashboxId || null,
        bankAccountId: settlement.bankAccountId || null,
        paymentMethodId: settlement.paymentMethodId || paymentMethod,
        paymentMethod: settlement.method || paymentMethod,
        requestKey: requestKey.current,
      });
      toast.success(
        ar
          ? `تم تسجيل السحب ${res.drawingNumber} وترحيل القيد ${res.journalEntryNumber ?? ""}`
          : `Drawing ${res.drawingNumber} posted`,
      );
      // سحب بالسالب: نُعلم المالك بمقدار العجز وأنه سيُغطّى من أول إيداع في الوعاء.
      if (Number(res.overdraftAmount ?? 0) > 0) {
        const after = res.balanceAfter != null ? toSystemDigits(money(res.balanceAfter)) : "";
        toast.warning(
          ar
            ? `سحب بالسالب: تجاوز رصيد ${vesselLabel} بمبلغ ${toSystemDigits(money(Number(res.overdraftAmount)))}` +
                (after ? ` — الرصيد الآن ${after}` : "") +
                ". أول إيداع في الوعاء يُخصم منه هذا العجز تلقائيًا."
            : `Overdrawn by ${money(Number(res.overdraftAmount))}. The next deposit into this vessel covers the deficit first.`,
          { duration: 9000 },
        );
      }
      requestKey.current = crypto.randomUUID();
      void navigate({ to: "/owner-drawings" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const activePurposeMeta = OWNER_DRAWING_PURPOSE_META[purpose];

  return (
    <div
      ref={scopeRef}
      data-form-nav-scope
      dir={ar ? "rtl" : "ltr"}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-1 sm:p-2 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-3 lg:overflow-hidden">
        {/* ═════════ عمود المستند (يمينًا في العربية) ═════════ */}
        <section className="flex min-w-0 flex-col lg:h-full lg:min-h-0 lg:overflow-hidden">
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-visible rounded-2xl border border-border/80 bg-card p-3 shadow-sm lg:overflow-y-auto custom-scrollbar">
            {/* اختيار غرض السحب */}
            <div className="space-y-2">
              <h2 className="text-xs font-bold text-foreground">
                {ar ? "غرض السحب" : "Purpose"}
              </h2>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-5">
                {OWNER_DRAWING_PURPOSES.map((p) => {
                  const meta = OWNER_DRAWING_PURPOSE_META[p];
                  const active = purpose === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      data-form-nav
                      onClick={() => setPurpose(p)}
                      aria-pressed={active}
                      title={ar ? meta.hintAr : meta.hintEn}
                      className={cn(
                        "flex h-10 items-center gap-2 rounded-xl border px-2.5 text-start transition-all active:scale-[0.98]",
                        active
                          ? "border-primary/50 bg-primary/[0.08] shadow-sm ring-1 ring-primary/30"
                          : "border-border/70 bg-surface/50 hover:border-primary/30 hover:bg-muted/40",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-6 shrink-0 place-items-center rounded-lg",
                          active
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        <OwnerDrawingPurposeIcon purpose={p} className="size-3.5" />
                      </span>
                      <span className="truncate text-xs font-bold text-foreground">
                        {ar ? meta.ar : meta.en}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* جدول البند: الغرض | البيان | المبلغ (بنفس تنسيق بنود المصروفات) */}
            <div className="overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[500px] border-collapse text-start text-xs">
                  <thead className="bg-muted">
                    <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
                      <th className="w-[30%] px-3 py-2.5 text-start">
                        {ar ? "الغرض" : "Purpose"}
                      </th>
                      <th className="px-3 py-2.5 text-start">
                        {purpose === "OTHER"
                          ? ar
                            ? "البيان (إلزامي)"
                            : "Description (required)"
                          : ar
                            ? "البيان"
                            : "Description"}
                      </th>
                      <th className="w-40 px-3 py-2.5 text-center">
                        {ar ? "المبلغ" : "Amount"}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="bg-primary/[0.02]">
                      <td className="px-3 py-2.5 align-middle">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                            <OwnerDrawingPurposeIcon purpose={purpose} className="size-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-semibold text-foreground">
                              {ar ? activePurposeMeta.ar : activePurposeMeta.en}
                            </span>
                            <span className="block truncate text-[10px] text-muted-foreground">
                              {ar ? activePurposeMeta.hintAr : activePurposeMeta.hintEn}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <input
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          data-form-nav
                          placeholder={
                            purpose === "OTHER"
                              ? ar
                                ? "اكتب بيان السحب"
                                : "Describe this drawing"
                              : autoDescription(purpose, ar)
                          }
                          aria-label={ar ? "بيان السحب" : "Drawing description"}
                          className={cn(
                            "h-9 w-full min-w-0 rounded-lg border border-border/70 bg-background px-2.5 text-xs text-foreground outline-none transition placeholder:text-muted-foreground/55 hover:border-border focus:border-primary/60 focus:ring-2 focus:ring-primary/15",
                            err("description") && "border-rose-500/60 ring-2 ring-rose-500/15",
                          )}
                        />
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <AmountInput
                          value={amount}
                          onValueChange={setAmount}
                          min={0}
                          showInWords={false}
                          placeholder="0"
                          invalid={Boolean(err("amount"))}
                          aria-label={ar ? "مبلغ السحب" : "Amount"}
                          data-form-nav
                          className={cn(
                            "h-9 rounded-lg border-border/70 bg-background text-center font-bold [text-align:center]",
                            err("amount") && "border-rose-500/60 ring-2 ring-rose-500/15",
                          )}
                          containerClassName="[&_input]:h-9 [&_input]:text-center"
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* بيانات اختيارية (المستفيد والملاحظات) */}
            <div className="grid gap-2.5 sm:grid-cols-2">
              <PosLabeledField label={ar ? "المستفيد (اختياري)" : "Paid to (optional)"}>
                <input
                  value={beneficiary}
                  onChange={(e) => setBeneficiary(e.target.value)}
                  data-form-nav
                  placeholder={ar ? "مثال: مدرسة النور، مالك العقار" : "e.g. school, landlord"}
                  className={cn(POS_FIELD_CLASS, "w-full")}
                />
              </PosLabeledField>
              <PosLabeledField label={ar ? "ملاحظات (اختياري)" : "Notes (optional)"}>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  data-form-nav
                  placeholder={ar ? "مثال: رسوم الفصل الثاني لابنين" : "Any extra detail"}
                  className={cn(POS_FIELD_CLASS, "w-full")}
                />
              </PosLabeledField>
            </div>
          </div>
        </section>

        {/* ═════════ لوحة القرار / السلة (يسارًا في العربية وممتدة لأسفل الواجهة) ═════════ */}
        <aside className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-sm lg:h-full lg:max-h-full">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">
            {/* ترويسة: التاريخ */}
            <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-b from-muted/45 to-transparent px-3 py-2">
              <PosDatePicker
                value={drawingDate}
                onChange={setDrawingDate}
                lang={lang}
                label={ar ? "تاريخ السحب" : "Drawing date"}
                fiscalGuard
              />
              <span className="ms-auto inline-flex items-center gap-1 rounded-md border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                <HandCoins className="size-3.5 text-primary" />
                {ar ? "سحب شخصي" : "Personal"}
              </span>
            </div>

            {/* ① مصدر السحب */}
            <div className="space-y-1.5 px-3 py-2.5">
              <span className={stepLabel}>
                <StepBadge n={ar ? "١" : "1"} />
                {ar ? "سُحب من" : "Paid from"}
              </span>
              <DynamicPaymentSelector
                context="expenses"
                value={paymentMethod}
                onChange={setPaymentMethod}
                settlement={settlement}
                onSettlementChange={(next) => {
                  setSettlement(next);
                  if (next.paymentMethodId) setPaymentMethod(next.paymentMethodId);
                }}
                includeCredit={false}
              />
              <p className="text-[10px] leading-relaxed text-muted-foreground">
                {ar
                  ? "يُسمح بالسحب بالسالب حتى لو لم يكفِ رصيد الوعاء؛ يصبح الرصيد بالسالب، وأول إيداع لاحق يُخصم منه العجز أولًا."
                  : "Overdraft is allowed when the vessel balance is insufficient; the vessel goes negative and the next deposit covers the deficit first."}
              </p>
              {err("vessel") ? (
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-destructive">
                  <AlertTriangle className="size-3.5" />
                  {err("vessel")}
                </p>
              ) : null}
            </div>
          </div>

          {/* ═══ بطاقة الإجمالي + الحفظ — مثبّتة أسفل السلة ═══ */}
          <div className="sticky bottom-0 z-10 shrink-0 border-t border-border/70 bg-card/95 px-3 pb-2.5 pt-2 backdrop-blur lg:static lg:bg-card">
            <div className="relative overflow-hidden rounded-2xl border border-primary/20 bg-primary/[0.055] px-3 py-2.5 text-card-foreground shadow-sm dark:border-primary/30 dark:bg-primary/[0.12]">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    {ar ? "إجمالي مبلغ السحب" : "Total drawing amount"}
                  </span>
                  <span className="block font-mono text-2xl font-black leading-tight tabular-nums text-foreground">
                    {toSystemDigits(money(value))}
                  </span>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/70 bg-surface px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                  <OwnerDrawingPurposeIcon purpose={purpose} className="size-3" />
                  {ar ? activePurposeMeta.ar : activePurposeMeta.en}
                </span>
              </div>
            </div>

            <button
              type="button"
              data-form-nav
              onClick={() => void submit()}
              disabled={create.isPending}
              className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-bold text-white shadow-md shadow-emerald-600/20 outline-none transition-all hover:bg-emerald-700 focus:bg-emerald-800 focus:ring-4 focus:ring-emerald-400/45 focus:ring-offset-2 focus:ring-offset-background active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {create.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CheckCircle2 className="size-4" />
              )}
              {ar ? "تسجيل وترحيل السحب" : "Record & post"}
              <kbd className="ms-1 hidden rounded border border-current/30 px-1 text-[9px] font-medium opacity-80 sm:inline">
                Ctrl+↵
              </kbd>
            </button>
            <Link
              to="/owner-drawings"
              className="mt-1.5 inline-flex h-9 w-full items-center justify-center rounded-xl border border-border/80 bg-surface text-xs font-semibold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
            >
              {ar ? "إلغاء" : "Cancel"}
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
