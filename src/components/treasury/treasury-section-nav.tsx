/**
 * شريط تنقل قسم «الخزينة»: لوحة الخزينة ثم الصناديق والبنوك والمحافظ
 * وطرق الدفع — كل منها شاشة مستقلة، لا تبويبات داخل الإعدادات.
 */
import { Link, useRouterState } from "@tanstack/react-router";
import { Banknote, CreditCard, Landmark, LayoutDashboard, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";

const ITEMS = [
  { to: "/treasury", ar: "الخزينة", en: "Treasury", icon: LayoutDashboard },
  { to: "/treasury/cashboxes", ar: "الصناديق", en: "Cashboxes", icon: Banknote },
  { to: "/treasury/banks", ar: "البنوك", en: "Banks", icon: Landmark },
  { to: "/treasury/wallets", ar: "المحافظ", en: "Wallets", icon: Wallet },
  { to: "/treasury/payment-methods", ar: "طرق الدفع", en: "Payment methods", icon: CreditCard },
] as const;

export function TreasurySectionNav({ className }: { className?: string }) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <nav
      aria-label={isAr ? "أقسام الخزينة" : "Treasury sections"}
      className={cn("no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1", className)}
    >
      {ITEMS.map((item) => {
        const active = pathname === item.to || pathname === `${item.to}/`;
        const Icon = item.icon;
        return (
          <Link
            key={item.to}
            to={item.to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition",
              active
                ? "border-primary/40 bg-primary text-primary-foreground shadow-sm"
                : "border-border/70 bg-surface/70 text-muted-foreground hover:border-primary/30 hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {isAr ? item.ar : item.en}
          </Link>
        );
      })}
    </nav>
  );
}
