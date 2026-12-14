/**
 * قسم العقود في ملف الموظف — مبسّط ومتناسق مع بطاقة سجل الحركات.
 *
 * يعرض عقود الموظف (الرقم، النوع، البداية والنهاية، الراتب الأساسي، الحالة)
 * مع إمكانية إضافة عقد جديد أو تعديل عقد قائم باستخدام PosDatePicker والتنقل بـ Enter.
 */
import { useEffect, useRef, useState } from "react";
import {
  Briefcase,
  Calendar,
  Check,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useHrContractMutation } from "@/hooks/use-hr-employees";
import { AmountInput } from "@/components/ui/amount-input";
import { QuantityInput } from "@/components/ui/quantity-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { Ltr } from "@/components/ltr-value";
import { HrMoney } from "@/components/hr/hr-money";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { attachFormNavigation } from "@/lib/keyboard/form-navigation";
import { toast } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import type { ContractStatus, ContractType, HrContract, PayFrequency } from "@/lib/hr/types";

interface EmployeeContractsSectionProps {
  employeeId: string;
  contracts: HrContract[];
  defaultSalary: number;
  defaultHireDate: string;
  canViewSalary: boolean;
  isAr: boolean;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function contractTypeKey(type: ContractType): string {
  if (type === "FIXED_TERM") return "fixed";
  if (type === "PART_TIME") return "part";
  if (type === "CONTRACTOR") return "contractor";
  return "permanent";
}

function statusPillClass(status: ContractStatus): string {
  if (status === "ACTIVE") {
    return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (status === "ENDED") return "bg-muted text-muted-foreground";
  if (status === "CANCELLED") return "bg-rose-500/10 text-rose-700 dark:text-rose-300";
  return "bg-sky-500/10 text-sky-700 dark:text-sky-300";
}

export function EmployeeContractsSection({
  employeeId,
  contracts,
  defaultSalary,
  defaultHireDate,
  canViewSalary,
  isAr,
}: EmployeeContractsSectionProps) {
  const { t } = useI18n();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<HrContract | null>(null);

  return (
    <section className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 p-3">
        <div className="flex items-center gap-2">
          <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
            <FileText className="size-4" />
          </span>
          <div>
            <h2 className="text-sm font-black text-foreground">
              {t("hr.contracts.title")}
              <span className="ms-1.5 text-[11px] font-semibold text-muted-foreground">
                {toSystemDigits(contracts.length)}
              </span>
            </h2>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.98]"
        >
          <Plus className="size-3.5" />
          {t("hr.contracts.new")}
        </button>
      </div>

      {contracts.length === 0 ? (
        <div className="py-10 text-center text-xs text-muted-foreground">
          {t("hr.contracts.empty")}
        </div>
      ) : (
        <>
          <div className="hidden border-b border-border/60 bg-muted/30 px-3 py-2 text-[10px] font-bold text-muted-foreground md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_92px_40px] md:items-center md:gap-3">
            <span>{isAr ? "رقم العقد والنوع" : "Contract & Type"}</span>
            <span>{isAr ? "المدة" : "Period"}</span>
            <span className="text-start">{t("hr.contracts.basic_salary")}</span>
            <span className="text-center">{t("hr.contracts.status")}</span>
            <span />
          </div>
          <ul className="divide-y divide-border/40">
            {contracts.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 text-xs transition hover:bg-primary/[0.03] md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_92px_40px] md:items-center md:gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-black text-foreground" dir="ltr">
                      {c.contract_number || "—"}
                    </span>
                    <span className="rounded-md border border-border/60 bg-surface-2 px-1.5 py-0.5 text-[10px] font-bold text-foreground">
                      {t(`hr.contracts.type_${contractTypeKey(c.contract_type)}`)}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {t(`hr.contracts.freq_${c.pay_frequency.toLowerCase()}`)}
                    </span>
                  </div>
                  {c.notes && (
                    <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{c.notes}</p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Calendar className="size-3.5 shrink-0 text-primary/70" />
                  <span className="font-mono font-semibold text-foreground">
                    <Ltr>{formatFormalDate(c.start_date, { isRtl: isAr })}</Ltr>
                  </span>
                  <span>←</span>
                  <span className="font-mono">
                    {c.end_date ? (
                      <Ltr>{formatFormalDate(c.end_date, { isRtl: isAr })}</Ltr>
                    ) : isAr ? (
                      "مفتوح"
                    ) : (
                      "Open"
                    )}
                  </span>
                </div>

                <div className="font-mono font-black text-foreground">
                  {canViewSalary ? (
                    <HrMoney amount={c.basic_salary ?? 0} currency={c.currency} />
                  ) : (
                    "•••"
                  )}
                </div>

                <div className="flex justify-center">
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-bold",
                      statusPillClass(c.status),
                    )}
                  >
                    {t(`hr.contracts.status_${c.status.toLowerCase()}`)}
                  </span>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(c);
                      setModalOpen(true);
                    }}
                    aria-label={t("hr.contracts.edit")}
                    title={t("hr.contracts.edit")}
                    className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border/60 bg-surface text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <EmployeeContractModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        employeeId={employeeId}
        editing={editing}
        defaultSalary={defaultSalary}
        defaultHireDate={defaultHireDate}
        isAr={isAr}
      />
    </section>
  );
}

interface ContractFormState {
  id?: string;
  contract_type: ContractType;
  status: ContractStatus;
  pay_frequency: PayFrequency;
  basic_salary: number | null;
  currency: string;
  start_date: string;
  end_date: string;
  probation_end_date: string;
  signed_date: string;
  notice_days: number | null;
  weekly_hours: number | null;
  notes: string;
}

function EmployeeContractModal({
  open,
  onClose,
  employeeId,
  editing,
  defaultSalary,
  defaultHireDate,
  isAr,
}: {
  open: boolean;
  onClose: () => void;
  employeeId: string;
  editing: HrContract | null;
  defaultSalary: number;
  defaultHireDate: string;
  isAr: boolean;
}) {
  const { t } = useI18n();
  const { currencyCode } = useCompanyCurrency();
  const save = useHrContractMutation();
  const formRef = useRef<HTMLFormElement | null>(null);
  const [showAdditional, setShowAdditional] = useState(false);

  const [form, setForm] = useState<ContractFormState>(() => ({
    contract_type: "PERMANENT",
    status: "ACTIVE",
    pay_frequency: "MONTHLY",
    basic_salary: defaultSalary || null,
    currency: currencyCode,
    start_date: defaultHireDate || todayIso(),
    end_date: "",
    probation_end_date: "",
    signed_date: "",
    notice_days: null,
    weekly_hours: null,
    notes: "",
  }));

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setForm({
        id: editing.id,
        contract_type: editing.contract_type,
        status: editing.status,
        pay_frequency: editing.pay_frequency,
        basic_salary: editing.basic_salary ?? null,
        currency: editing.currency || currencyCode,
        start_date: editing.start_date,
        end_date: editing.end_date ?? "",
        probation_end_date: editing.probation_end_date ?? "",
        signed_date: editing.signed_date ?? "",
        notice_days: editing.notice_days ?? null,
        weekly_hours: editing.weekly_hours ?? null,
        notes: editing.notes ?? "",
      });
      setShowAdditional(
        Boolean(
          editing.probation_end_date ||
          editing.signed_date ||
          editing.notice_days != null ||
          editing.weekly_hours != null ||
          editing.notes,
        ),
      );
    } else {
      setForm({
        contract_type: "PERMANENT",
        status: "ACTIVE",
        pay_frequency: "MONTHLY",
        basic_salary: defaultSalary > 0 ? defaultSalary : null,
        currency: currencyCode,
        start_date: defaultHireDate || todayIso(),
        end_date: "",
        probation_end_date: "",
        signed_date: "",
        notice_days: null,
        weekly_hours: null,
        notes: "",
      });
      setShowAdditional(false);
    }
  }, [open, editing, defaultSalary, defaultHireDate, currencyCode]);

  useEffect(() => {
    if (!open) return;
    const el = formRef.current;
    return el ? attachFormNavigation(el) : undefined;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !save.isPending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, save.isPending, onClose]);

  if (!open) return null;

  const set = <K extends keyof ContractFormState>(key: K, value: ContractFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  async function submit() {
    if (!form.start_date) {
      toast.error(isAr ? "تاريخ بداية العقد مطلوب" : "Start date is required");
      return;
    }
    if (form.end_date && form.end_date < form.start_date) {
      toast.error(
        isAr ? "تاريخ نهاية العقد لا يمكن أن يسبق بدايته" : "End date cannot precede start date",
      );
      return;
    }
    try {
      await save.mutateAsync({
        id: form.id,
        employee_id: employeeId,
        contract_type: form.contract_type,
        status: form.status,
        pay_frequency: form.pay_frequency,
        basic_salary: form.basic_salary ?? 0,
        currency: form.currency.trim() || currencyCode,
        start_date: form.start_date,
        end_date: form.end_date || null,
        probation_end_date: form.probation_end_date || null,
        signed_date: form.signed_date || null,
        notice_days: form.notice_days,
        weekly_hours: form.weekly_hours,
        notes: form.notes.trim() || null,
      });
      onClose();
    } catch {
      /* الرسالة تظهر من onError في الـ hook */
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/60 p-0 backdrop-blur-sm animate-in fade-in duration-200 sm:items-center sm:p-4"
      onClick={() => !save.isPending && onClose()}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-border/80 bg-background/95 p-5 shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-3 duration-200 sm:max-h-[90dvh] sm:rounded-3xl sm:p-7 sm:zoom-in-95"
        onClick={(e) => e.stopPropagation()}
        dir={isAr ? "rtl" : "ltr"}
      >
        <div className="flex shrink-0 items-start justify-between border-b border-border/60 pb-4">
          <div className="flex items-center gap-3.5">
            <div className="grid size-11 place-items-center rounded-2xl border border-primary/20 bg-primary/10 text-primary shadow-sm">
              <FileText className="size-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold tracking-tight text-foreground">
                {form.id ? t("hr.contracts.edit") : t("hr.contracts.new")}
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {isAr
                  ? "حدد نوع العقد والراتب الأساسي وتاريخ البداية والانتهاء"
                  : "Set contract type, basic salary, start and end dates"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={save.isPending}
            className="grid size-8 cursor-pointer place-items-center rounded-full bg-surface-2 text-muted-foreground transition hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          >
            <X className="size-4" />
          </button>
        </div>

        <form
          ref={formRef}
          data-form-nav-scope
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="mt-4 flex min-h-0 flex-1 flex-col"
        >
          <div className="custom-scrollbar flex-1 space-y-4 overflow-y-auto pe-1">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Briefcase className="size-3.5 text-primary" />
                <span>{isAr ? "بيانات العقد الأساسية" : "Contract Basics"}</span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    {t("hr.contracts.type")}
                  </label>
                  <select
                    data-form-nav
                    value={form.contract_type}
                    onChange={(e) => set("contract_type", e.target.value as ContractType)}
                    className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 px-4 text-sm font-medium transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="PERMANENT">{t("hr.contracts.type_permanent")}</option>
                    <option value="FIXED_TERM">{t("hr.contracts.type_fixed")}</option>
                    <option value="PART_TIME">{t("hr.contracts.type_part")}</option>
                    <option value="CONTRACTOR">{t("hr.contracts.type_contractor")}</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    {t("hr.contracts.status")}
                  </label>
                  <select
                    data-form-nav
                    value={form.status}
                    onChange={(e) => set("status", e.target.value as ContractStatus)}
                    className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 px-4 text-sm font-medium transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="ACTIVE">{t("hr.contracts.status_active")}</option>
                    <option value="DRAFT">{t("hr.contracts.status_draft")}</option>
                    <option value="ENDED">{t("hr.contracts.status_ended")}</option>
                    <option value="CANCELLED">{t("hr.contracts.status_cancelled")}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    {t("hr.contracts.basic_salary")}
                  </label>
                  <AmountInput
                    data-form-nav
                    min={0}
                    showInWords={false}
                    aria-label={t("hr.contracts.basic_salary")}
                    value={form.basic_salary}
                    onValueChange={(v) => set("basic_salary", v)}
                    className="h-12 rounded-2xl text-sm font-medium"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    {t("hr.contracts.pay_frequency")}
                  </label>
                  <select
                    data-form-nav
                    value={form.pay_frequency}
                    onChange={(e) => set("pay_frequency", e.target.value as PayFrequency)}
                    className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 px-4 text-sm font-medium transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="MONTHLY">{t("hr.contracts.freq_monthly")}</option>
                    <option value="BIWEEKLY">{t("hr.contracts.freq_biweekly")}</option>
                    <option value="WEEKLY">{t("hr.contracts.freq_weekly")}</option>
                    <option value="DAILY">{t("hr.contracts.freq_daily")}</option>
                    <option value="HOURLY">{t("hr.contracts.freq_hourly")}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    {t("hr.contracts.start")} <span className="text-rose-500">*</span>
                  </label>
                  <PosDatePicker
                    navField
                    compactMobile={false}
                    lang={isAr ? "ar" : "en"}
                    label={t("hr.contracts.start")}
                    value={form.start_date}
                    onChange={(v) => set("start_date", v)}
                    className="w-full"
                    controlClassName="h-12 rounded-2xl bg-surface/80"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">
                    {t("hr.contracts.end")}
                  </label>
                  <PosDatePicker
                    navField
                    allowEmpty
                    compactMobile={false}
                    lang={isAr ? "ar" : "en"}
                    label={t("hr.contracts.end")}
                    value={form.end_date}
                    onChange={(v) => set("end_date", v)}
                    className="w-full"
                    controlClassName="h-12 rounded-2xl bg-surface/80"
                  />
                </div>
              </div>
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowAdditional((prev) => !prev)}
                className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2 py-1.5 text-xs font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="size-3 text-primary" />
                  {isAr
                    ? "تفاصيل إضافية (فترة التجربة، التوقيع، الملاحظات)"
                    : "Additional Details (Probation, Signed Date, Notes)"}
                </span>
                <span className="text-[11px] text-primary">
                  {showAdditional ? (isAr ? "إخفاء ▲" : "Hide ▲") : isAr ? "إظهار ▼" : "Show ▼"}
                </span>
              </button>

              {showAdditional && (
                <div className="mt-2.5 space-y-3 animate-in fade-in duration-200">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-foreground">
                        {t("hr.contracts.probation_end")}
                      </label>
                      <PosDatePicker
                        navField
                        allowEmpty
                        compactMobile={false}
                        lang={isAr ? "ar" : "en"}
                        label={t("hr.contracts.probation_end")}
                        value={form.probation_end_date}
                        onChange={(v) => set("probation_end_date", v)}
                        className="w-full"
                        controlClassName="h-12 rounded-2xl bg-surface/80"
                      />
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-foreground">
                        {t("hr.contracts.signed_date")}
                      </label>
                      <PosDatePicker
                        navField
                        allowEmpty
                        compactMobile={false}
                        lang={isAr ? "ar" : "en"}
                        label={t("hr.contracts.signed_date")}
                        value={form.signed_date}
                        onChange={(v) => set("signed_date", v)}
                        className="w-full"
                        controlClassName="h-12 rounded-2xl bg-surface/80"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-foreground">
                        {t("hr.contracts.notice_days")}
                      </label>
                      <QuantityInput
                        data-form-nav
                        decimals={0}
                        min={0}
                        max={365}
                        value={form.notice_days}
                        onValueChange={(v) => set("notice_days", v)}
                        placeholder="30"
                        className="h-12 rounded-2xl text-sm font-medium"
                      />
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-foreground">
                        {t("hr.contracts.weekly_hours")}
                      </label>
                      <QuantityInput
                        data-form-nav
                        decimals={2}
                        min={0}
                        max={168}
                        value={form.weekly_hours}
                        onValueChange={(v) => set("weekly_hours", v)}
                        placeholder="48"
                        className="h-12 rounded-2xl text-sm font-medium"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-foreground">
                      {t("hr.employees.notes")}
                    </label>
                    <textarea
                      data-form-nav
                      rows={2}
                      value={form.notes}
                      onChange={(e) => set("notes", e.target.value)}
                      placeholder={isAr ? "بنود أو ملاحظات على العقد..." : "Contract notes..."}
                      className="w-full rounded-2xl border border-border/80 bg-surface/80 px-4 py-3 text-sm font-medium transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="mt-3 flex w-full items-center gap-2 border-t border-border/60 pt-4">
            <button
              data-form-nav
              type="submit"
              disabled={save.isPending}
              className="flex h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-foreground text-xs font-bold text-background shadow-lg shadow-foreground/15 transition hover:opacity-95 active:scale-[0.98] disabled:opacity-50 sm:text-sm"
            >
              {save.isPending ? (
                <Loader2 className="size-4 animate-spin text-primary" />
              ) : (
                <Check className="size-4 text-primary" />
              )}
              <span>
                {save.isPending ? (isAr ? "جاري الحفظ..." : "Saving...") : t("common.save")}
              </span>
            </button>
            <button
              type="button"
              disabled={save.isPending}
              onClick={onClose}
              className="flex h-12 cursor-pointer items-center justify-center gap-1.5 rounded-2xl bg-muted/80 px-5 text-xs font-bold text-muted-foreground transition hover:text-foreground active:scale-[0.98] sm:px-6 sm:text-sm"
            >
              <span>{t("common.cancel")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
