import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, ShieldCheck, Tags } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ExpenseCategoriesSection } from "@/components/settings/sections/expense-categories-section";
import { ExpenseApprovalRulesSection } from "@/components/settings/sections/expense-approval-rules-section";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_app/expenses/setup")({
  validateSearch: (search: Record<string, unknown>) => ({
    section: search.section === "approvals" ? "approvals" : "categories",
  }),
  head: () => ({ meta: [{ title: "دليل بنود المصروفات — فورتكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="expenses">
      <ExpenseSetupPage />
    </ModuleGuard>
  ),
});

function ExpenseSetupPage() {
  const { section } = Route.useSearch();
  const { hasRole } = useAuth();
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const canEdit = hasRole("owner") || hasRole("manager");

  const sections = [
    {
      id: "categories" as const,
      label: isAr ? "بنود المصروفات" : "Expense items",
      icon: Tags,
    },
    {
      id: "approvals" as const,
      label: isAr ? "قواعد وسقوف الاعتماد" : "Approval Rules & Limits",
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="space-y-4 pb-12">
      <PageHeader
        title={isAr ? "دليل بنود المصروفات" : "Expense items catalogue"}
        subtitle={
          isAr
            ? "البنود الرائجة للمصروفات اليومية وحساباتها، وقواعد الاعتماد. بنود الإنتاج والمطحنة والرواتب تُدار من شاشاتها."
            : "Common day-to-day expense items, their accounts and approval rules. Production, milling and payroll items live in their own screens."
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

      {/* تابات موحّدة بنفس نمط تابات الفواتير — بدل الأزرار الملوّنة الكبيرة */}
      <nav
        aria-label={isAr ? "دليل بنود المصروفات" : "Expense items catalogue"}
        className="flex w-full gap-1 rounded-2xl border border-border/70 bg-surface-2/35 p-1 sm:w-fit"
      >
        {sections.map(({ id, label, icon: Icon }) => (
          <Link
            key={id}
            to="/expenses/setup"
            search={{ section: id } as any}
            aria-current={section === id ? "page" : undefined}
            className={`inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl px-3 text-xs font-semibold transition sm:flex-none sm:px-4 ${
              section === id
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
            }`}
          >
            <Icon className="size-4" aria-hidden="true" />
            {label}
          </Link>
        ))}
      </nav>

      {section === "categories" ? (
        <ExpenseCategoriesSection canEdit={canEdit} lang={lang} />
      ) : (
        <ExpenseApprovalRulesSection canEdit={canEdit} lang={lang} />
      )}
    </div>
  );
}
