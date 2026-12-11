import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/ui/modal";
import { FormGrid, FormSection, FormActions } from "@/components/ui/form-layout";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { AmountInput } from "@/components/ui/amount-input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { useHrDepartments } from "@/hooks/use-hr";
import { useHrPositions } from "@/hooks/use-hr";
import { useHrEmployeeMutations } from "@/hooks/use-hr-employees";
import { useHrContractMutation, useHrContracts } from "@/hooks/use-hr-employees";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import type { EmploymentStatus, HrEmployee } from "@/lib/hr/types";

export interface EmployeeFormModalProps {
  open: boolean;
  onClose: () => void;
  employee?: HrEmployee | null;
}

interface FormState {
  id?: string;
  full_name_ar: string;
  full_name_en: string;
  national_id: string;
  birth_date: string;
  gender: "" | "male" | "female";
  marital_status: "" | "single" | "married" | "divorced" | "widowed";
  phone: string;
  email: string;
  address: string;
  emergency_contact: string;
  branch_id: string;
  department_id: string;
  position_id: string;
  hire_date: string;
  termination_date: string;
  monthly_salary: number | null;
  status: EmploymentStatus;
  bank_name: string;
  bank_account: string;
  iban: string;
  salary_secret: boolean;
  notes: string;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function emptyForm(): FormState {
  return {
    full_name_ar: "",
    full_name_en: "",
    national_id: "",
    birth_date: "",
    gender: "",
    marital_status: "",
    phone: "",
    email: "",
    address: "",
    emergency_contact: "",
    branch_id: "",
    department_id: "",
    position_id: "",
    hire_date: today(),
    termination_date: "",
    monthly_salary: null,
    status: "ACTIVE",
    bank_name: "",
    bank_account: "",
    iban: "",
    salary_secret: false,
    notes: "",
  };
}

export function EmployeeFormModal({ open, onClose, employee }: EmployeeFormModalProps) {
  const { t } = useI18n();
  const [form, setForm] = useState<FormState>(emptyForm);
  const { data: departments = [] } = useHrDepartments();
  const { data: positions = [] } = useHrPositions();
  const save = useHrEmployeeMutations();
  const saveContract = useHrContractMutation();
  const { currencyCode } = useCompanyCurrency();
  // عقد نشط موجود (وضع التعديل) — لتحديث راتبه بدل إنشاء عقد ثانٍ.
  const { data: contractsData } = useHrContracts(open && employee?.id ? employee.id : undefined);
  const activeContract = (contractsData?.contracts ?? []).find((c) => c.status === "ACTIVE");

  useEffect(() => {
    if (!open) return;
    if (!employee) {
      setForm(emptyForm());
      return;
    }
    setForm({
      id: employee.id,
      full_name_ar: employee.full_name_ar,
      full_name_en: employee.full_name_en ?? "",
      national_id: employee.national_id ?? "",
      birth_date: employee.birth_date ?? "",
      gender: (employee.gender as FormState["gender"]) ?? "",
      marital_status: (employee.marital_status as FormState["marital_status"]) ?? "",
      phone: employee.phone ?? "",
      email: employee.email ?? "",
      address: employee.address ?? "",
      emergency_contact: employee.emergency_contact ?? "",
      branch_id: employee.branch_id ?? "",
      department_id: employee.department_id ?? "",
      position_id: employee.position_id ?? "",
      hire_date: employee.hire_date,
      termination_date: employee.termination_date ?? "",
      status: employee.status,
      bank_name: employee.bank_name ?? "",
      bank_account: employee.bank_account ?? "",
      iban: employee.iban ?? "",
      salary_secret: employee.salary_secret ?? false,
      notes: employee.notes ?? "",
      monthly_salary: null,
    });
  }, [open, employee]);

  // عند تحميل العقد النشط، اعرض راتبه كقيمة مبدئية لحقل الراتب الشهري.
  useEffect(() => {
    if (!open || !employee?.id) return;
    if (activeContract && form.monthly_salary === null) {
      setForm((prev) => ({ ...prev, monthly_salary: activeContract.basic_salary ?? null }));
    }
  }, [open, employee?.id, activeContract, form.monthly_salary]);

  const positionsForDept = form.department_id
    ? positions.filter((p) => !p.department_id || p.department_id === form.department_id)
    : positions;

  async function submit() {
    if (!form.full_name_ar.trim()) {
      toast.error(t("hr.employees.name_ar"));
      return;
    }
    try {
      const saved = await save.mutateAsync({
        id: form.id,
        full_name_ar: form.full_name_ar.trim(),
        full_name_en: form.full_name_en.trim() || null,
        national_id: form.national_id.trim() || null,
        birth_date: form.birth_date || null,
        gender: form.gender || null,
        marital_status: form.marital_status || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        emergency_contact: form.emergency_contact.trim() || null,
        branch_id: form.branch_id || null,
        department_id: form.department_id || null,
        position_id: form.position_id || null,
        hire_date: form.hire_date,
        termination_date: form.termination_date || null,
        status: form.status,
        bank_name: form.bank_name.trim() || null,
        bank_account: form.bank_account.trim() || null,
        iban: form.iban.trim() || null,
        salary_secret: form.salary_secret,
        notes: form.notes.trim() || null,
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
          start_date: activeContract?.start_date ?? form.hire_date,
          end_date: activeContract?.end_date ?? null,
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
    <Modal
      open={open}
      onClose={onClose}
      title={form.id ? t("hr.employees.edit") : t("hr.employees.new")}
      size="xl"
      footer={
        <FormActions
          cancel={
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
          }
          submit={
            <Button
              onClick={() => void submit()}
              loading={save.isPending || saveContract.isPending}
            >
              {t("common.save")}
            </Button>
          }
        />
      }
    >
      <div className="space-y-5">
        <FormSection title={t("hr.employees.section_personal")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.employees.name_ar")} required>
              <Input
                value={form.full_name_ar}
                onChange={(e) => set("full_name_ar", e.target.value)}
                autoFocus
              />
            </FormField>
            <FormField label={t("hr.employees.name_en")}>
              <Input
                value={form.full_name_en}
                onChange={(e) => set("full_name_en", e.target.value)}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.employees.national_id")}>
              <Input
                value={form.national_id}
                onChange={(e) => set("national_id", e.target.value)}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.employees.birth_date")}>
              <Input
                type="date"
                value={form.birth_date}
                onChange={(e) => set("birth_date", e.target.value)}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.employees.gender")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.gender}
                onChange={(e) => set("gender", e.target.value as FormState["gender"])}
              >
                <option value="">{t("hr.common.none")}</option>
                <option value="male">{t("hr.employees.gender_male")}</option>
                <option value="female">{t("hr.employees.gender_female")}</option>
              </select>
            </FormField>
            <FormField label={t("hr.employees.marital")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.marital_status}
                onChange={(e) =>
                  set("marital_status", e.target.value as FormState["marital_status"])
                }
              >
                <option value="">{t("hr.common.none")}</option>
                <option value="single">{t("hr.employees.marital_single")}</option>
                <option value="married">{t("hr.employees.marital_married")}</option>
                <option value="divorced">{t("hr.employees.marital_divorced")}</option>
                <option value="widowed">{t("hr.employees.marital_widowed")}</option>
              </select>
            </FormField>
            <FormField label={t("hr.employees.phone")}>
              <Input value={form.phone} onChange={(e) => set("phone", e.target.value)} dir="ltr" />
            </FormField>
            <FormField label={t("hr.employees.email")}>
              <Input value={form.email} onChange={(e) => set("email", e.target.value)} dir="ltr" />
            </FormField>
            <FormField label={t("hr.employees.emergency")}>
              <Input
                value={form.emergency_contact}
                onChange={(e) => set("emergency_contact", e.target.value)}
              />
            </FormField>
            <FormField label={t("hr.employees.address")} span={3}>
              <Textarea
                value={form.address}
                onChange={(e) => set("address", e.target.value)}
                rows={2}
              />
            </FormField>
          </FormGrid>
        </FormSection>

        <FormSection title={t("hr.employees.section_job")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.employees.department")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.department_id}
                onChange={(e) => set("department_id", e.target.value)}
              >
                <option value="">{t("hr.common.none")}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name_ar}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.employees.position")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.position_id}
                onChange={(e) => set("position_id", e.target.value)}
              >
                <option value="">{t("hr.common.none")}</option>
                {positionsForDept.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title_ar}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.employees.status")}>
              <select
                className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                value={form.status}
                onChange={(e) => set("status", e.target.value as EmploymentStatus)}
              >
                {(["DRAFT", "ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED"] as const).map((s) => (
                  <option key={s} value={s}>
                    {t(`hr.employees.status_${s.toLowerCase()}`)}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t("hr.employees.hire_date")} required>
              <Input
                type="date"
                value={form.hire_date}
                onChange={(e) => set("hire_date", e.target.value)}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.employees.termination_date")}>
              <Input
                type="date"
                value={form.termination_date}
                onChange={(e) => set("termination_date", e.target.value)}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.employees.monthly_salary")}>
              <AmountInput
                value={form.monthly_salary}
                onValueChange={(v) => set("monthly_salary", v)}
              />
            </FormField>
          </FormGrid>
        </FormSection>

        <FormSection title={t("hr.employees.section_bank")}>
          <FormGrid cols={3}>
            <FormField label={t("hr.employees.bank_name")}>
              <Input value={form.bank_name} onChange={(e) => set("bank_name", e.target.value)} />
            </FormField>
            <FormField label={t("hr.employees.bank_account")}>
              <Input
                value={form.bank_account}
                onChange={(e) => set("bank_account", e.target.value)}
                dir="ltr"
              />
            </FormField>
            <FormField label={t("hr.employees.iban")}>
              <Input value={form.iban} onChange={(e) => set("iban", e.target.value)} dir="ltr" />
            </FormField>
          </FormGrid>
        </FormSection>

        <FormSection title={t("hr.employees.notes")}>
          <FormGrid cols={2}>
            <FormField label={t("hr.employees.salary_secret")}>
              <div className="flex h-10 items-center gap-2">
                <Switch
                  checked={form.salary_secret}
                  onCheckedChange={(v) => set("salary_secret", v)}
                />
              </div>
            </FormField>
          </FormGrid>
          <FormField label={t("hr.employees.notes")}>
            <Textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} rows={2} />
          </FormField>
        </FormSection>
      </div>
    </Modal>
  );
}
