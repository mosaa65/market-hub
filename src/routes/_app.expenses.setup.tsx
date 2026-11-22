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
  head: () => ({ meta: [{ title: "إعدادات وبنود المصروفات — فورتكس ERP" }] }),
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
      label: isAr ? "دليل بنود المصروفات" : "Expense Items & Categories",
      icon: Tags,
    },
    {
      id: "approvals" as const,
      label: isAr ? "قواعد وسقوف الاعتماد" : "Approval Rules & Limits",
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={isAr ? "إعدادات وبنود المصروفات" : "Expense Setup & Items"}
        subtitle={
          isAr
            ? "إدارة بنود المصروفات المرتبطة بحساباتها في الدليل وقواعد الاعتماد."
            : "Manage expense items linked to ledger accounts and approval thresholds."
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

      <div className="grid gap-2 rounded-2xl border border-primary/20 bg-primary/5 p-4 text-xs leading-relaxed text-muted-foreground sm:grid-cols-2">
        <p>
          <span className="font-bold text-foreground">{isAr ? "بند المصروف" : "Expense item"}</span>{" "}
          {isAr
            ? "اسم واضح يختاره المستخدم عند التسجيل، ويرتبط بحساب مصروف واحد في الدليل."
            : "A clear label selected when recording an expense, linked to one expense account."}
        </p>
        <p>
          <span className="font-bold text-foreground">
            {isAr ? "حساب الدليل" : "Ledger account"}
          </span>{" "}
          {isAr
            ? "هو الذي يحدد القيد ونطاق التكلفة؛ لا يحتاج المستخدم إلى اختيار مركز تكلفة."
            : "Each category maps directly to an active posting expense account. Multiple categories can share one account."}
        </p>
      </div>

      <nav
        aria-label={isAr ? "إعدادات المصروفات" : "Expense settings"}
        className="flex flex-wrap gap-2 rounded-2xl border border-border/70 bg-card/70 p-2"
      >
        {sections.map(({ id, label, icon: Icon }) => (
          <Link
            key={id}
            to="/expenses/setup"
            search={{ section: id } as any}
            aria-current={section === id ? "page" : undefined}
            className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-xs font-bold transition-all sm:text-sm ${
              section === id
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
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
