/**
 * موقف راتب الموظف للشهر الحالي — مصدر واحد للنماذج (السحب، المكافأة، الخصم).
 *
 *   المتبقي = الراتب الأساسي
 *           + المكافآت المعلّقة (لم تُطبّق في مسير بعد)
 *           − الخصومات المعلّقة
 *           − المسحوب / السلف القائمة
 *
 * قبل هذا كان المتبقي = الراتب − السلف فقط، فبعد تسجيل خصم يبقى الراتب المعروض
 * كما هو. المكافآت والخصومات المعلّقة تُحتسب الآن فور حفظها لأن قائمتها تُحدَّث
 * (invalidate) بعد كل حفظ، وكذلك السلف بعد كل صرف.
 */
import { useMemo } from "react";
import { useHrEmployees } from "@/hooks/use-hr-employees";
import { useHrLoans } from "@/hooks/use-hr-phase7";
import { useHrPayrollAdjustments } from "@/hooks/use-hr-payroll";

export interface EmployeeSalaryPosition {
  employeeId: string;
  /** null عند عدم صلاحية رؤية الراتب. */
  monthlySalary: number | null;
  pendingBonuses: number;
  pendingDeductions: number;
  withdrawn: number;
  /** null عند عدم صلاحية رؤية الراتب. */
  remaining: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function useEmployeeSalaryPositions(options: { enabled?: boolean } = {}) {
  const enabled = options.enabled ?? true;
  const employeesQuery = useHrEmployees({ status: "ACTIVE" });
  const loansQuery = useHrLoans({ status: "ACTIVE" }, { enabled });
  const adjustmentsQuery = useHrPayrollAdjustments({ enabled });

  const employees = useMemo(
    () => employeesQuery.data?.employees ?? [],
    [employeesQuery.data?.employees],
  );
  const loans = loansQuery.data;
  const adjustments = adjustmentsQuery.data;

  const positions = useMemo(() => {
    const map = new Map<string, EmployeeSalaryPosition>();
    for (const emp of employees) {
      const salary =
        emp.basic_salary == null || emp.salary_secret ? null : Number(emp.basic_salary) || 0;
      map.set(emp.id, {
        employeeId: emp.id,
        monthlySalary: salary,
        pendingBonuses: 0,
        pendingDeductions: 0,
        withdrawn: 0,
        remaining: salary,
      });
    }
    for (const loan of loans ?? []) {
      if (loan.status !== "ACTIVE") continue;
      const pos = map.get(loan.employee_id);
      if (pos) pos.withdrawn += Number(loan.outstanding) || 0;
    }
    for (const adj of adjustments ?? []) {
      if (adj.status !== "PENDING") continue;
      const pos = map.get(adj.employee_id);
      if (!pos) continue;
      const value = Math.abs(Number(adj.amount) || 0);
      if (adj.component_type === "DEDUCTION") pos.pendingDeductions += value;
      else pos.pendingBonuses += value;
    }
    for (const pos of map.values()) {
      pos.withdrawn = round2(pos.withdrawn);
      pos.pendingBonuses = round2(pos.pendingBonuses);
      pos.pendingDeductions = round2(pos.pendingDeductions);
      pos.remaining =
        pos.monthlySalary == null
          ? null
          : round2(pos.monthlySalary + pos.pendingBonuses - pos.pendingDeductions - pos.withdrawn);
    }
    return map;
  }, [employees, loans, adjustments]);

  return {
    employees,
    positions,
    isLoading: employeesQuery.isLoading || loansQuery.isLoading || adjustmentsQuery.isLoading,
  };
}
