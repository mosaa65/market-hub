/**
 * نموذج المحفظة الإلكترونية — مستقل عن نموذج البنك.
 *
 * يبدأ باختيار هوية المحفظة بشعارها (جيب أولًا، ثم فلوسك، ون كاش …)؛
 * الاسم يُقترح من الهوية، والرقم هو رقم المحفظة/الهاتف المسجلة به.
 */
import { useEffect, useState } from "react";
import { Phone, Settings2, Smartphone, Sparkles, User, Wallet } from "lucide-react";
import { CurrencySelect } from "@/components/currency/currency-select";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { useUpdateCompanyBankAccount } from "@/hooks/use-company-bank-accounts";
import { useCreateTreasuryVessel } from "@/hooks/use-treasury-vessels";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useVesselHasMovements } from "@/hooks/use-vessel-movements";
import { WALLET_BRANDS, resolveWalletBrand } from "@/lib/treasury/vessel-kinds";
import type { CompanyBankAccount } from "@/lib/payments/treasury-types";
import { VesselAvatar } from "../vessel-avatar";
import {
  ChoiceCard,
  Field,
  FormError,
  FormSection,
  FormShell,
  IconInput,
  SwitchRow,
  TextArea,
} from "./form-kit";
import { LedgerAccountSection, type LedgerAccountMode } from "./ledger-account-section";

export interface WalletFormDialogProps {
  open: boolean;
  onClose: () => void;
  initial?: CompanyBankAccount | null;
  onSaved?: () => void;
}

export function WalletFormDialog({ open, onClose, initial, onSaved }: WalletFormDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { currency: baseCurrency } = useCompanyCurrency();
  const create = useCreateTreasuryVessel();
  const update = useUpdateCompanyBankAccount();
  // E4: عملة البنك/المحفظة ثابتة بعد أول حركة (الخادم يرفض تغييرها أيضاً).
  const movements = useVesselHasMovements("bank_account", initial?.id, open && Boolean(initial));
  const currencyLocked = Boolean(initial) && movements.data === true;

  const [brandKey, setBrandKey] = useState("jaib");
  const [nameAr, setNameAr] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [walletNumber, setWalletNumber] = useState("");
  const [holder, setHolder] = useState("");
  const [currency, setCurrency] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState("");
  const [mode, setMode] = useState<LedgerAccountMode>("auto");
  const [linkedAccountId, setLinkedAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const brand = resolveWalletBrand(initial?.brand_key, initial?.name_ar, initial?.bank_name);
    setBrandKey(brand?.key ?? (initial ? "other" : "jaib"));
    setNameAr(initial?.name_ar ?? "");
    setNameTouched(Boolean(initial));
    setWalletNumber(initial?.account_number ?? "");
    setHolder(initial?.name_en ?? "");
    setCurrency(initial?.currency_code ?? initial?.currency ?? baseCurrency ?? "");
    setIsDefault(Boolean(initial?.is_default));
    setIsActive(initial?.is_active ?? true);
    setNotes(initial?.notes ?? "");
    setMode("auto");
    setLinkedAccountId(null);
    setError(null);
  }, [open, initial, baseCurrency]);

  const brand = WALLET_BRANDS.find((b) => b.key === brandKey);

  useEffect(() => {
    if (nameTouched) return;
    if (!brand || brand.key === "other") {
      setNameAr("");
      return;
    }
    setNameAr(brand.nameAr);
  }, [brand, nameTouched]);

  const saving = create.isPending || update.isPending;
  const canSubmit =
    nameAr.trim().length > 0 && (Boolean(initial) || mode === "auto" || Boolean(linkedAccountId));
  const providerName = brand && brand.key !== "other" ? `محفظة ${brand.nameAr}` : nameAr.trim();

  async function submit() {
    setError(null);
    try {
      if (initial) {
        await update.mutateAsync({
          id: initial.id,
          kind: "WALLET",
          name_ar: nameAr.trim(),
          name_en: holder.trim() || null,
          bank_name: providerName || initial.bank_name,
          account_number: walletNumber.trim() || null,
          currency: currency || initial.currency,
          currency_code: currency || null,
          is_default: isDefault,
          is_active: isDefault ? true : isActive,
          notes: notes.trim() || null,
          brand_key: brandKey === "other" ? null : brandKey,
        });
        toast.success(isAr ? "تم حفظ المحفظة" : "Wallet saved");
      } else {
        const result = await create.mutateAsync({
          kind: "WALLET",
          nameAr,
          nameEn: holder,
          bankName: providerName,
          accountNumber: walletNumber,
          currencyCode: currency,
          isDefault,
          notes,
          brandKey: brandKey === "other" ? null : brandKey,
          accountId: mode === "link" ? linkedAccountId : null,
        });
        toast.success(
          isAr
            ? `تم إنشاء المحفظة على الحساب ${result.account_code}`
            : `Wallet created on ${result.account_code}`,
        );
      }
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <FormShell
      open={open}
      onClose={onClose}
      onSubmit={() => void submit()}
      saving={saving}
      canSubmit={canSubmit}
      icon={
        <VesselAvatar
          kind="WALLET"
          brandKey={brandKey}
          size="md"
          className="size-full rounded-none border-0"
        />
      }
      iconClassName="border-sky-500/25 bg-sky-500/10 p-0"
      title={
        initial
          ? isAr
            ? "تعديل المحفظة"
            : "Edit wallet"
          : isAr
            ? "إضافة محفظة إلكترونية"
            : "New e-wallet"
      }
      subtitle={
        isAr
          ? "محفظة دفع إلكتروني بحساب مستقل وكشف خاص"
          : "A mobile wallet with its own ledger account"
      }
      submitLabel={
        initial ? (isAr ? "حفظ التعديلات" : "Save changes") : isAr ? "إضافة المحفظة" : "Add wallet"
      }
      footerNote={<FormError message={error} />}
    >
      <FormSection icon={<Smartphone />} title={isAr ? "هوية المحفظة" : "Wallet provider"}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {WALLET_BRANDS.map((option) => (
            <ChoiceCard
              key={option.key}
              selected={brandKey === option.key}
              onClick={() => setBrandKey(option.key)}
              icon={
                <VesselAvatar
                  kind="WALLET"
                  brandKey={option.key === "other" ? null : option.key}
                  size="sm"
                  className="size-full rounded-none border-0"
                />
              }
              title={isAr ? option.nameAr : option.nameEn}
            />
          ))}
        </div>
      </FormSection>

      <FormSection icon={<Sparkles />} title={isAr ? "بيانات المحفظة" : "Wallet details"}>
        <Field label={isAr ? "اسم المحفظة في النظام" : "Wallet display name"} required>
          <IconInput
            icon={<Wallet />}
            required
            value={nameAr}
            onChange={(e) => {
              setNameTouched(true);
              setNameAr(e.target.value);
            }}
            maxLength={80}
            placeholder={isAr ? "مثال: جيب — رقم المبيعات" : "e.g. Jaib — sales line"}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={isAr ? "رقم المحفظة / الهاتف" : "Wallet / phone number"}>
            <IconInput
              icon={<Phone />}
              mono
              dir="ltr"
              type="tel"
              inputMode="tel"
              value={walletNumber}
              onChange={(e) => setWalletNumber(e.target.value)}
              maxLength={20}
              placeholder="77X XXX XXX"
            />
          </Field>
          <Field label={isAr ? "اسم صاحب المحفظة" : "Wallet holder"}>
            <IconInput
              icon={<User />}
              value={holder}
              onChange={(e) => setHolder(e.target.value)}
              maxLength={80}
              placeholder={isAr ? "باسم المنشأة أو المفوّض" : "Company or authorised person"}
            />
          </Field>
        </div>
        <Field
          label={isAr ? "عملة المحفظة" : "Wallet currency"}
          hint={
            currencyLocked
              ? isAr
                ? "مقفلة: للمحفظة حركات مسجلة — أنشئ محفظة جديدة لعملة أخرى"
                : "Locked: the wallet has movements — create a new wallet for another currency"
              : undefined
          }
        >
          <CurrencySelect
            value={currency}
            onChange={setCurrency}
            disabled={currencyLocked}
            showRate={false}
            className="w-full"
            triggerClassName="h-12"
            aria-label={isAr ? "عملة المحفظة" : "Wallet currency"}
          />
        </Field>
      </FormSection>

      <FormSection icon={<Settings2 />} title={isAr ? "التشغيل" : "Operation"}>
        <SwitchRow
          title={isAr ? "المحفظة الافتراضية" : "Default wallet"}
          description={
            isAr ? "تُختار تلقائيًا عند الدفع بالمحفظة" : "Auto-selected for wallet payments"
          }
          checked={isDefault}
          disabled={Boolean(initial?.is_default)}
          onChange={setIsDefault}
        />
        {initial ? (
          <SwitchRow
            title={isAr ? "المحفظة نشطة" : "Wallet active"}
            checked={isDefault ? true : isActive}
            disabled={isDefault}
            onChange={setIsActive}
          />
        ) : null}
      </FormSection>

      <LedgerAccountSection
        kind="WALLET"
        open={open}
        mode={mode}
        onModeChange={setMode}
        linkedAccountId={linkedAccountId}
        onLinkedAccountChange={setLinkedAccountId}
        existingAccount={initial?.account ?? null}
        previewName={nameAr}
      />

      <Field label={isAr ? "ملاحظات" : "Notes"}>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
      </Field>
    </FormShell>
  );
}
