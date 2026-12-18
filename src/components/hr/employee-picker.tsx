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
  /** يفتح القائمة مع التركيز التلقائي (اختيار سريع بلوحة المفاتيح). */
  openOnFocus?: boolean;
  className?: string;
  /**
   * المتبقي من راتب الشهر لكل موظف — يظهر كشارة داخل المنتقي نفسه (في الحقل
   * وفي كل صف) بدل بطاقة موظف منفصلة مكررة تحته.
   */
  balances?: ReadonlyMap<string, number | null | undefined>;
  balanceLabel?: string;
  /** ينقل التركيز بعد الاختيار (الخطوة التالية في النموذج). */
  onSelectForward?: () => void;
  id?: string;
}

/**
 * EmployeePicker — منتقي موظفين موحّد مبني على `PartyPicker` المعتمد في النظام:
 * الأفاتار الملوّن بحرف الاسم + المسمى الوظيفي + المتبقي من الراتب في مكون واحد.
 */
export function EmployeePicker({
  employees,
  value,
  onChange,
  placeholder,
  autoFocus,
  openOnFocus,
  className,
  balances,
  balanceLabel,
  onSelectForward,
  id,
}: EmployeePickerProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";

  const options = useMemo(
    () =>
      employees.map((emp) => {
        const balance = balances?.get(emp.id);
        return {
          id: emp.id,
          name: emp.full_name_ar,
          phone: emp.position_name ?? null,
          balance: balance == null ? null : balance,
        };
      }),
    [employees, balances],
  );

  return (
    <PartyPicker
      kind="customer"
      entity="employee"
      lang={lang}
      label={isRtl ? "الموظفون" : "Employees"}
      value={value}
      onChange={onChange}
      autoFocus={autoFocus}
      openOnFocus={openOnFocus}
      className={className}
      emptyLabel={placeholder ?? (isRtl ? "اختر موظفاً..." : "Select employee...")}
      options={options}
      onSelectForward={onSelectForward}
      id={id}
      invertBalanceTone
      balanceLabel={
        balanceLabel ?? (isRtl ? "المتبقي من راتب الشهر" : "Remaining salary this month")
      }
    />
  );
}
