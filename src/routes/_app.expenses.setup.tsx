import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ExpenseCategoriesSection } from "@/components/settings/sections/expense-categories-section";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_app/expenses/setup")({
  head: () => ({ meta: [{ title: "دليل بنود المصروفات — فورتكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="expenses">
      <ExpenseSetupPage />
    </ModuleGuard>
  ),
});

function ExpenseSetupPage() {
  const { hasRole } = useAuth();
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const canEdit = hasRole("owner") || hasRole("manager");

  return (
    <div className="space-y-4 pb-12">
      <PageHeader
        title={isAr ? "دليل بنود المصروفات" : "Expense items catalogue"}
        subtitle={
          isAr
            ? "البنود الرائجة للمصروفات اليومية وحساباتها. بنود الإنتاج والمطحنة والرواتب تُدار من شاشاتها."
            : "Common day-to-day expense items and their accounts. Production, milling and payroll items live in their own screens."
        }
        actions={
          <Link
            to="/expenses"
            search={{} as any}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold hover:bg-muted"
          >
            <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" />
            {isAr ? "لوحة المصروفات" : "Expense Dashboard"}
          </Link>
        }
      />

      <ExpenseCategoriesSection canEdit={canEdit} lang={lang} />
    </div>
  );
}
