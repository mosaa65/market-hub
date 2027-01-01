import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, ChevronLeft } from "lucide-react";
import { ProfilePageSkeleton } from "@/components/contacts/profile/profile-skeleton";
import { CurrencySelect } from "@/components/currency/currency-select";
import { LuxuryPrintPreviewModal } from "@/components/luxury-print-preview-modal";
import { Button } from "@/components/ui/button";
import { PersonalPartyFormDialog } from "@/components/personal-ledger/personal-party-form-dialog";
import {
  PersonalLedgerVoucherDialog,
  type PersonalVoucherDialogType,
} from "@/components/personal-ledger/personal-ledger-voucher-dialog";
import { PersonalPartyProfileCard } from "@/components/personal-ledger/profile/personal-party-profile-card";
import {
  PersonalPartyActivityChart,
  PersonalPartyKpiStrip,
} from "@/components/personal-ledger/profile/personal-party-insights";
import { PersonalPartyActivityLedger } from "@/components/personal-ledger/profile/personal-party-activity-ledger";
import {
  personalBalanceFor,
  personalMovementLabel,
  personalVoucherMethodLabel,
  personalVoucherTypeLabel,
} from "@/components/personal-ledger/personal-ledger-utils";
import { useCurrencies } from "@/hooks/use-currencies";
import {
  usePersonalLedgerParties,
  usePersonalLedgerRealtime,
  usePersonalLedgerVouchers,
} from "@/hooks/use-personal-ledger";
import { getCurrencySymbol } from "@/lib/currencies";
import { useI18n } from "@/lib/i18n";
import type { PersonalLedgerVoucher } from "@/lib/personal-ledger/types";

export const Route = createFileRoute("/_app/personal-ledger/parties/$partyId")({
  head: () => ({ meta: [{ title: "ملف الشخص — الدفتر الشخصي" }] }),
  component: PersonalPartyProfilePage,
});

function PersonalPartyProfilePage() {
  const { partyId } = Route.useParams();
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const navigate = useNavigate();
  const { activeCurrencies, baseCurrency } = useCurrencies();

  const [currencyCode, setCurrencyCode] = useState(baseCurrency);
  const [editOpen, setEditOpen] = useState(false);
  const [voucherType, setVoucherType] = useState<PersonalVoucherDialogType | null>(null);
  const [printTarget, setPrintTarget] = useState<PersonalLedgerVoucher | null>(null);

  usePersonalLedgerRealtime();
  const partiesQuery = usePersonalLedgerParties();
  const vouchersQuery = usePersonalLedgerVouchers({ partyId, limit: 5000 });

  const party = useMemo(
    () => (partiesQuery.data ?? []).find((item) => item.id === partyId) ?? null,
    [partiesQuery.data, partyId],
  );
  const vouchers = useMemo(() => vouchersQuery.data ?? [], [vouchersQuery.data]);

  useEffect(() => {
    if (!activeCurrencies.some((c) => c.code === currencyCode) && baseCurrency) {
      setCurrencyCode(baseCurrency);
    }
  }, [activeCurrencies, baseCurrency, currencyCode]);

  const balance = useMemo(() => personalBalanceFor(party, currencyCode), [party, currencyCode]);

  if (partiesQuery.isLoading) {
    return <ProfilePageSkeleton />;
  }

  if (!party) {
    return (
      <div className="grid min-h-[60vh] place-items-center space-y-3 text-center">
        <p className="text-sm text-muted-foreground">
          {isAr ? "لم يتم العثور على هذا الشخص" : "Person not found"}
        </p>
        <Button
          variant="outline"
          icon={<ArrowRight className="size-4" />}
          onClick={() => void navigate({ to: "/personal-ledger/parties" })}
        >
          {isAr ? "عودة لقائمة الأشخاص" : "Back to people"}
        </Button>
      </div>
    );
  }

  const printDoc = printTarget
    ? {
        docType: "payment_receipt" as const,
        title: personalVoucherTypeLabel(printTarget.voucher_type, isAr),
        number: printTarget.voucher_number,
        date: `${printTarget.voucher_date}T00:00:00`,
        partyLabel:
          printTarget.voucher_type === "RECEIPT"
            ? isAr
              ? "استلمت من:"
              : "Received from:"
            : isAr
              ? "دفعت إلى:"
              : "Paid to:",
        partyName: printTarget.party_name,
        payment:
          printTarget.voucher_type === "OPENING"
            ? ""
            : personalVoucherMethodLabel(printTarget, isAr),
        status:
          printTarget.status === "POSTED"
            ? isAr
              ? "ساري"
              : "Posted"
            : isAr
              ? "معكوس"
              : "Reversed",
        subtotal: printTarget.amount,
        tax: 0,
        discount: 0,
        total: printTarget.amount,
        paid: printTarget.amount,
        currencyCode: printTarget.currency_code,
        currency: getCurrencySymbol(printTarget.currency_code),
        notes: [printTarget.description, printTarget.notes].filter(Boolean).join(" · "),
        lines: [
          {
            product: printTarget.description || personalMovementLabel(printTarget, isAr),
            qty: 1,
            unit: isAr ? "سند شخصي" : "personal voucher",
            price: printTarget.amount,
            total: printTarget.amount,
          },
        ],
        company: { name: isAr ? "دفتر المالك الشخصي" : "Owner's personal ledger" },
      }
    : null;

  return (
    <div className="space-y-3 pb-8" dir={isAr ? "rtl" : "ltr"}>
      {/* مسار التنقل + اختيار العملة */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav className="flex items-center gap-1 text-xs text-muted-foreground">
          <button
            type="button"
            onClick={() => void navigate({ to: "/personal-ledger/parties" })}
            className="cursor-pointer font-semibold transition hover:text-primary"
          >
            {isAr ? "الأشخاص" : "People"}
          </button>
          <ChevronLeft className="size-3.5 ltr:rotate-180" />
          <span className="truncate font-bold text-foreground">{party.name}</span>
        </nav>
        {activeCurrencies.length > 1 ? (
          <CurrencySelect
            value={currencyCode}
            onChange={(code) => {
              if (code) setCurrencyCode(code);
            }}
            showRate={false}
            size="sm"
            label={isAr ? "عملة العرض" : "Display currency"}
            className="w-[160px]"
          />
        ) : null}
      </div>

      {/* نفس تخطيط ملف العميل والمورد */}
      <div className="grid items-start gap-3 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)]">
        <PersonalPartyProfileCard
          party={party}
          isAr={isAr}
          currencyCode={currencyCode}
          netBalance={balance.net}
          onReceipt={() => setVoucherType("RECEIPT")}
          onPayment={() => setVoucherType("PAYMENT")}
          onEdit={() => setEditOpen(true)}
        />

        <div className="min-w-0 space-y-3">
          <PersonalPartyKpiStrip
            isAr={isAr}
            currencyCode={currencyCode}
            balance={balance}
            vouchers={vouchers}
          />

          <PersonalPartyActivityChart vouchers={vouchers} currencyCode={currencyCode} isAr={isAr} />

          <PersonalPartyActivityLedger
            vouchers={vouchers}
            currencyCode={currencyCode}
            isAr={isAr}
            loading={vouchersQuery.isFetching}
            onPrint={(voucher) => setPrintTarget(voucher)}
          />
        </div>
      </div>

      <PersonalPartyFormDialog open={editOpen} initial={party} onClose={() => setEditOpen(false)} />

      <PersonalLedgerVoucherDialog
        open={voucherType !== null}
        onOpenChange={(open) => {
          if (!open) setVoucherType(null);
        }}
        voucherType={voucherType ?? "RECEIPT"}
        partyId={party.id}
      />

      <LuxuryPrintPreviewModal
        open={Boolean(printTarget)}
        onClose={() => setPrintTarget(null)}
        doc={printDoc as never}
        documentType="payment_receipt"
        rtl={isAr}
        title={printTarget ? personalVoucherTypeLabel(printTarget.voucher_type, isAr) : undefined}
      />
    </div>
  );
}
