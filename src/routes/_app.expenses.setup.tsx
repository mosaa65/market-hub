import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Building2, ShieldCheck, Tags } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ExpenseCategoriesSection } from "@/components/settings/sections/expense-categories-section";
import { ExpenseCostCentersSection } from "@/components/settings/sections/expense-cost-centers-section";
import { ExpenseApprovalRulesSection } from "@/components/settings/sections/expense-approval-rules-section";
import { ModuleGuard } from "@/lib/modules";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_app/expenses/setup")({
  validateSearch: (search: Record<string, unknown>) => ({
    section:
      search.section === "cost-centers"
        ? "cost-centers"
        : search.section === "approvals"
          ? "approvals"
          : "categories",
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
      id: "cost-centers" as const,
      label: isAr ? "مراكز التكلفة" : "Cost Centers",
      icon: Building2,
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
            ? "إدارة بنود المصروفات وربطها بدليل الحسابات ومراكز التكلفة وصلاحيات الاعتماد."
            : "Manage expense items, posting accounts, cost centers, and approval thresholds."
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

      {/* شرح النموذج المحاسبي: بند يحدد نوع المصروف، الحساب يحدد مكان القيد ويُربط آلياً، مركز التكلفة يحدد النشاط */}
      <div className="grid gap-2 rounded-2xl border border-primary/20 bg-primary/5 p-4 text-xs leading-relaxed text-muted-foreground sm:grid-cols-3">
        <p>
          <span className="font-bold text-foreground">{isAr ? "بند المصروف" : "Expense item"}</span>{" "}
          {isAr
            ? "تصنيف المصروف الذي يراه المستخدم عند التسجيل (كهرباء، أجور، تعبئة)."
            : "What the user picks when recording an expense."}
        </p>
        <p>
          <span className="font-bold text-foreground">
            {isAr ? "الحساب في الدليل" : "Ledger account"}
          </span>{" "}
          {isAr
            ? "حساب 5xxx الذي يُرحّل إليه القيد آلياً — يُربط عند إنشاء البند ولا يجوز تغييره بعد أول ترحيل حمايةً من أخطاء القيود."
            : "The 5xxx account that journals post to automatically."}
        </p>
        <p>
          <span className="font-bold text-foreground">{isAr ? "مركز التكلفة" : "Cost center"}</span>{" "}
          {isAr
            ? "النشاط أو الجهة التي تُحمّل عليها تكلفة البند (الطحن، الإدارة، مشروع…). اختياري وللتحليل."
            : "Which activity absorbs the cost. Optional, for analysis."}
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
      ) : section === "cost-centers" ? (
        <ExpenseCostCentersSection canEdit={canEdit} lang={lang} />
      ) : (
        <ExpenseApprovalRulesSection canEdit={canEdit} lang={lang} />
      )}
    </div>
  );
}
