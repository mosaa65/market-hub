import { useEffect, useRef, useState } from "react";
import { User, Phone, MapPin, Sparkles, X, Loader2, Check, Briefcase } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/components/ui/sonner";
import { CountrySelector } from "@/components/country-selector";
import { COUNTRIES, Country, DEFAULT_COUNTRY } from "@/lib/country-data";
import { formatPhoneE164 } from "@/lib/phone-utils";
import { AmountInput } from "@/components/ui/amount-input";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { VoiceInputButton } from "@/components/voice/voice-input-button";
import { attachFormNavigation } from "@/lib/keyboard/form-navigation";
import { useHrEmployeeMutations } from "@/hooks/use-hr-employees";
import { useHrContractMutation, useHrContracts } from "@/hooks/use-hr-employees";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import type { HrEmployee } from "@/lib/hr/types";

export interface EmployeeFormModalProps {
  open: boolean;
  onClose: () => void;
  employee?: HrEmployee | null;
}

/**
 * EmployeeFormModal — الفورم الوحيد لإضافة/تعديل الموظف.
 *
 * مبني على نفس نمط وشرائح `CustomerFormDialog` (بطاقة rounded-3xl،
 * أقسام Sparkles، حقول h-12 rounded-2xl، فوتر بحفظ أسود وإلغاء رمادي)
 * ليكون تجربة إضافة موظف مطابقة لإضافة عميل/مورد.
 *
 * الأساسيات فقط: الاسم، الهاتف، العنوان (إضافي قابل للطي)، الوظيفة،
 * الراتب الشهري، تاريخ التعيين/الانتهاء. كل ما عدا ذلك (بنك، فرع،
 * إدارة، بيانات شخصية زائدة) يبقى في القاعدة ولا يُمسّ عند الحفظ.
 *
 * الراتب الشهري يُحفظ في العقد النشط تلقائياً (مصدر الحقيقة للمحاسبة)
 * — المستخدم لا يرى كلمة "عقد".
 */

function parseEmployeePhone(raw?: string | null): { country: Country; local: string } {
  if (!raw || !raw.trim()) {
    return { country: DEFAULT_COUNTRY, local: "" };
  }
  const clean = raw.trim();
  for (const c of COUNTRIES) {
    if (clean.startsWith(c.dialCode)) {
      return { country: c, local: clean.slice(c.dialCode.length).trim() };
    }
  }
  for (const c of COUNTRIES) {
    const dialNoPlus = c.dialCode.replace("+", "");
    if (clean.startsWith("00" + dialNoPlus)) {
      return { country: c, local: clean.slice(("00" + dialNoPlus).length).trim() };
    }
    if (clean.startsWith(dialNoPlus) && clean.length >= dialNoPlus.length + 6) {
      return { country: c, local: clean.slice(dialNoPlus.length).trim() };
    }
  }
  return { country: DEFAULT_COUNTRY, local: clean };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function dateOnly(value: string | null | undefined, fallback = today()): string {
  const candidate = value?.slice(0, 10) ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(candidate) ? candidate : fallback;
}

interface FormState {
  id?: string;
  full_name_ar: string;
  phone: string;
  address: string;
  position_name: string;
  hire_date: string;
  termination_date: string;
  monthly_salary: number | null;
}

function emptyForm(): FormState {
  return {
    full_name_ar: "",
    phone: "",
    address: "",
    position_name: "",
    hire_date: today(),
    termination_date: "",
    monthly_salary: null,
  };
}

export function EmployeeFormModal({ open, onClose, employee }: EmployeeFormModalProps) {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const formRef = useRef<HTMLFormElement | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [country, setCountry] = useState<Country>(DEFAULT_COUNTRY);
  const [phone, setPhone] = useState("");
  const [showAdditional, setShowAdditional] = useState(false);
  const save = useHrEmployeeMutations();
  const saveContract = useHrContractMutation();
  const { currencyCode } = useCompanyCurrency();
  // عقد نشط موجود (وضع التعديل) — لتحديث راتبه بدل إنشاء عقد ثانٍ.
  const { data: contractsData } = useHrContracts(open && employee?.id ? employee.id : undefined);
  const activeContract = (contractsData?.contracts ?? []).find((c) => c.status === "ACTIVE");
  const [salaryLoaded, setSalaryLoaded] = useState(false);

  // إعادة تعبئة الفورم عند كل فتح.
  useEffect(() => {
    if (!open) return;
    setSalaryLoaded(false);
    if (!employee) {
      setForm(emptyForm());
      setCountry(DEFAULT_COUNTRY);
      setPhone("");
      setShowAdditional(false);
      return;
    }
    setForm({
      id: employee.id,
      full_name_ar: employee.full_name_ar,
      phone: "",
      address: employee.address ?? "",
      position_name: employee.position_name ?? "",
      hire_date: dateOnly(employee.hire_date),
      termination_date: dateOnly(employee.termination_date, ""),
      monthly_salary: null,
    });
    const parsed = parseEmployeePhone(employee.phone);
    setCountry(parsed.country);
    setPhone(parsed.local);
    setShowAdditional(Boolean(employee.address || employee.termination_date));
  }, [open, employee]);
  // عند تحميل العقد النشط، اعرض راتبه كقيمة مبدئية لحقل الراتب الشهري.
  useEffect(() => {
    if (!open || !employee?.id || salaryLoaded) return;
    if (activeContract) {
      setForm((prev) => ({ ...prev, monthly_salary: activeContract.basic_salary ?? null }));
      setSalaryLoaded(true);
    }
  }, [open, employee?.id, activeContract, salaryLoaded]);

  useEffect(() => {
    if (!open) return;
    const el = formRef.current;
    return el ? attachFormNavigation(el) : undefined;
  }, [open]);

  // الإغلاق بزر Escape — نفس سلوك نوافذ النظام الأخرى.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !save.isPending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, save.isPending, onClose]);

  // مغلقة = لا تُرسم إطلاقاً (كما في فورم العميل) — وإلا تظهر الخلفية
  // والبطاقة ظاهرتين دائماً خلف الصفحة وكأن الفورم مفتوح لا يُغلق.
  if (!open) return null;

  async function submit() {
    if (!form.full_name_ar.trim()) {
      toast.error(isAr ? "الاسم الكامل مطلوب" : "Full name is required");
      return;
    }
    try {
      // لا نرسل إلا الحقول التي يديرها هذا الفورم — بقية بيانات الموظف
      // (بنك، فرع، إدارة، بيانات شخصية…) تبقى كما هي دون مساس.
      const finalPhone = phone.trim() ? formatPhoneE164(phone.trim(), country.dialCode) : null;
      const saved = await save.mutateAsync({
        id: form.id,
        full_name_ar: form.full_name_ar.trim(),
        phone: finalPhone,
        address: form.address.trim() || null,
        position_name: form.position_name.trim() || null,
        hire_date: dateOnly(form.hire_date),
        termination_date: form.termination_date ? dateOnly(form.termination_date) : null,
        status: employee?.status ?? "ACTIVE",
      });

      // الراتب الشهري يُحفظ في العقد (مصدر الحقيقة للمحاسبة).
      const employeeId = saved?.id ?? form.id;
      const salary = form.monthly_salary ?? 0;
      if (employeeId && salary > 0) {
        await saveContract.mutateAsync({
          id: activeContract?.id,
          employee_id: employeeId,
          contract_type: activeContract?.contract_type ?? "PERMANENT",
          status: "ACTIVE",
          start_date: dateOnly(activeContract?.start_date, dateOnly(form.hire_date)),
          end_date: activeContract?.end_date ? dateOnly(activeContract.end_date) : null,
          pay_frequency: "MONTHLY",
          basic_salary: salary,
          currency: activeContract?.currency ?? currencyCode,
        });
      }
      onClose();
    } catch {
      /* الرسالة تظهر من onError في الـ hook */
    }
  }

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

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
              <User className="size-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold tracking-tight text-foreground">
                {form.id
                  ? isAr
                    ? "تعديل بيانات الموظف"
                    : "Edit Employee"
                  : isAr
                    ? "إضافة موظف جديد"
                    : "New Employee"}
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {isAr
                  ? "سجّل الاسم والوظيفة والراتب الشهري — الباقي اختياري"
                  : "Name, position and monthly salary — the rest is optional"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={save.isPending}
            className="grid size-8 place-items-center rounded-full bg-surface-2 text-muted-foreground transition hover:text-foreground disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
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
          className="flex min-h-0 flex-1 flex-col mt-4"
        >
          <div className="flex-1 overflow-y-auto space-y-4 pe-1 custom-scrollbar">
            {/* القسم 1: البيانات الأساسية */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Sparkles className="size-3.5 text-primary" />
                <span>{isAr ? "البيانات الأساسية" : "Primary Information"}</span>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {t("hr.employees.name_ar")} <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground z-10" />
                  <input
                    data-form-nav
                    required
                    autoFocus
                    value={form.full_name_ar}
                    onChange={(e) => set("full_name_ar", e.target.value)}
                    placeholder={isAr ? "اسم الموظف" : "Employee Name"}
                    className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 ps-11 pe-12 text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                  <div className="absolute end-2.5 top-1/2 -translate-y-1/2 z-10">
                    <VoiceInputButton
                      fieldLabel={isAr ? "اسم الموظف" : "Employee Name"}
                      currentValue={form.full_name_ar}
                      onTranscript={(text) => set("full_name_ar", text)}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {isAr ? "رقم الهاتف" : "Phone Number"}
                </label>
                <div className="flex gap-2">
                  <CountrySelector value={country} onChange={setCountry} />
                  <div className="relative flex-1">
                    <Phone className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground z-10" />
                    <input
                      data-form-nav
                      type="tel"
                      dir="ltr"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="770000000"
                      maxLength={15}
                      className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 pl-11 pr-4 text-left font-mono text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* القسم 2: الوظيفة والراتب */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Briefcase className="size-3.5 text-primary" />
                <span>{isAr ? "الوظيفة والراتب" : "Job & Salary"}</span>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {t("hr.employees.position")}
                </label>
                <div className="relative">
                  <Briefcase className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground z-10" />
                  <input
                    data-form-nav
                    value={form.position_name}
                    onChange={(e) => set("position_name", e.target.value)}
                    placeholder={
                      isAr ? "مثال: محاسب، بائع، سائق..." : "e.g. Accountant, Cashier..."
                    }
                    className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 ps-11 pe-12 text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                  <div className="absolute end-2.5 top-1/2 -translate-y-1/2 z-10">
                    <VoiceInputButton
                      fieldLabel={t("hr.employees.position")}
                      currentValue={form.position_name}
                      onTranscript={(text) => set("position_name", text)}
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {t("hr.employees.monthly_salary")}
                </label>
                <AmountInput
                  data-form-nav
                  min={0}
                  showInWords={false}
                  aria-label={isAr ? "الراتب الشهري" : "Monthly salary"}
                  value={form.monthly_salary}
                  onValueChange={(v) => set("monthly_salary", v)}
                  className="h-12 rounded-2xl text-sm font-medium"
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {isAr
                    ? "الراتب الشهري الثابت قبل السلف والخصومات."
                    : "Fixed monthly salary before advances and deductions."}
                </p>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {t("hr.employees.hire_date")}
                </label>
                <PosDatePicker
                  navField
                  compactMobile={false}
                  lang={isAr ? "ar" : "en"}
                  label={t("hr.employees.hire_date")}
                  value={form.hire_date}
                  onChange={(v) => set("hire_date", v)}
                  className="w-full"
                  controlClassName="h-12 rounded-2xl bg-surface/80"
                />
              </div>
            </div>

            {/* معلومات إضافية قابلة للطي: العنوان وتاريخ الانتهاء */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowAdditional(!showAdditional)}
                className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground transition cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="size-3 text-primary" />
                  {isAr
                    ? "معلومات إضافية (العنوان، تاريخ انتهاء الخدمة)"
                    : "Additional Information (Address, End Date)"}
                </span>
                <span className="text-[11px] text-primary">
                  {showAdditional ? (isAr ? "إخفاء ▲" : "Hide ▲") : isAr ? "إظهار ▼" : "Show ▼"}
                </span>
              </button>

              {showAdditional && (
                <div className="mt-2.5 space-y-3 animate-in fade-in duration-200">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-foreground">
                      {t("hr.employees.address")}
                    </label>
                    <div className="relative">
                      <MapPin className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground z-10" />
                      <input
                        data-form-nav
                        value={form.address}
                        onChange={(e) => set("address", e.target.value)}
                        placeholder={isAr ? "المدينة، الحي، الشارع" : "City, District, Street"}
                        className="h-12 w-full rounded-2xl border border-border/80 bg-surface/80 ps-11 pe-12 text-sm font-medium transition placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                      />
                      <div className="absolute end-2.5 top-1/2 -translate-y-1/2 z-10">
                        <VoiceInputButton
                          fieldLabel={isAr ? "العنوان" : "Address"}
                          currentValue={form.address}
                          onTranscript={(text) => set("address", text)}
                        />
                      </div>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-foreground">
                      {t("hr.employees.termination_date")}
                    </label>
                    <PosDatePicker
                      navField
                      allowEmpty
                      compactMobile={false}
                      lang={isAr ? "ar" : "en"}
                      label={t("hr.employees.termination_date")}
                      value={form.termination_date}
                      onChange={(v) => set("termination_date", v)}
                      className="w-full"
                      controlClassName="h-12 rounded-2xl bg-surface/80"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* الفوتر — نفس نمط فورم العميل */}
          <div className="flex items-center gap-2 w-full pt-4 mt-3 border-t border-border/60">
            <button
              data-form-nav
              type="submit"
              disabled={save.isPending || saveContract.isPending}
              className="flex-1 h-12 rounded-2xl bg-foreground text-background font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg shadow-foreground/15 hover:opacity-95 active:scale-[0.98] transition cursor-pointer disabled:opacity-50"
            >
              {save.isPending || saveContract.isPending ? (
                <Loader2 className="size-4 animate-spin text-primary" />
              ) : (
                <Check className="size-4 text-primary" />
              )}
              <span>
                {save.isPending || saveContract.isPending
                  ? isAr
                    ? "جاري الحفظ..."
                    : "Saving..."
                  : form.id
                    ? isAr
                      ? "حفظ التعديلات"
                      : "Save Changes"
                    : isAr
                      ? "إضافة موظف"
                      : "Add Employee"}
              </span>
            </button>
            <button
              type="button"
              disabled={save.isPending}
              onClick={onClose}
              className="h-12 px-5 sm:px-6 rounded-2xl bg-muted/80 text-muted-foreground hover:text-foreground font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer"
            >
              <span>{t("common.cancel")}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
