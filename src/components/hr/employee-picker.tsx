import { useMemo } from "react";
import { PartyPicker } from "@/components/commerce/party-picker";
import { useI18n } from "@/lib/i18n";
import type { HrEmployee } from "@/lib/hr/types";

export interface EmployeePickerProps {
  employees: Pick<HrEmployee, "id" | "full_name_ar" | "position_name">[];
  value: string;
  onChange: (employeeId: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
}

/**
 * EmployeePicker — منتقي موظفين موحّد مبني على `PartyPicker` المعتمد في النظام.
 * يعرض الاسم والمسمى الوظيفي بدون رقم/كود الموظف.
 */
export function EmployeePicker({
  employees,
  value,
  onChange,
  placeholder,
  autoFocus,
  className,
}: EmployeePickerProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";

  const options = useMemo(
    () =>
      employees.map((emp) => ({
        id: emp.id,
        name: emp.full_name_ar,
        phone: emp.position_name ?? null,
      })),
    [employees],
  );

  return (
    <PartyPicker
      kind="customer"
      lang={lang}
      label={isRtl ? "الموظفون" : "Employees"}
      value={value}
      onChange={onChange}
      autoFocus={autoFocus}
      className={className}
      emptyLabel={placeholder ?? (isRtl ? "اختر موظفاً..." : "Select employee...")}
      options={options}
    />
  );
}
