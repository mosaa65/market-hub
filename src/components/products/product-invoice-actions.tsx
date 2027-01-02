import { useNavigate } from "@tanstack/react-router";
import { ArrowDownToLine, ArrowUpFromLine } from "lucide-react";
import { useI18n } from "@/lib/i18n";

type ProductInvoiceActionsProps = {
  productId: string;
  canBuy?: boolean;
  canSell?: boolean;
};

/** إجراءات شراء وبيع سريعة للصنف من دون توسيع مساحة رأس التفاصيل. */
export function ProductInvoiceActions({
  productId,
  canBuy = true,
  canSell = true,
}: ProductInvoiceActionsProps) {
  const navigate = useNavigate();
  const { lang } = useI18n();
  const isRtl = lang === "ar";

  if (!canBuy && !canSell) return null;

  const buttonClass =
    "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-1.5"
      aria-label={isRtl ? "فواتير الصنف" : "Item invoices"}
    >
      {canBuy ? (
        <button
          type="button"
          title={
            isRtl ? "إنشاء فاتورة مشتريات لهذا الصنف" : "Create a purchase invoice for this item"
          }
          aria-label={isRtl ? "شراء هذا الصنف" : "Purchase this item"}
          onClick={() => void navigate({ to: "/purchase-invoice", search: { productId } } as never)}
          className={`${buttonClass} border-sky-500/25 bg-sky-500/5 text-sky-700 hover:border-sky-500/50 hover:bg-sky-500/10 dark:text-sky-300`}
        >
          <ArrowDownToLine className="size-3.5" aria-hidden="true" />
          <span>{isRtl ? "شراء" : "Purchase"}</span>
        </button>
      ) : null}
      {canSell ? (
        <button
          type="button"
          title={isRtl ? "إنشاء فاتورة مبيعات لهذا الصنف" : "Create a sales invoice for this item"}
          aria-label={isRtl ? "بيع هذا الصنف" : "Sell this item"}
          onClick={() =>
            void navigate({ to: "/sales-invoice/new", search: { productId } } as never)
          }
          className={`${buttonClass} border-primary/25 bg-primary/5 text-primary hover:border-primary/50 hover:bg-primary/10`}
        >
          <ArrowUpFromLine className="size-3.5" aria-hidden="true" />
          <span>{isRtl ? "بيع" : "Sell"}</span>
        </button>
      ) : null}
    </div>
  );
}
