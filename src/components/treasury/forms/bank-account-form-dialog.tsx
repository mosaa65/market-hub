/**
 * نموذج الحساب البنكي — مستقل تمامًا عن المحفظة.
 *
 * ما يخص البنك: اسم البنك (مع اختصارات لأشهر البنوك المحلية)، رقم الحساب،
 * IBAN بتحقق شكلي وعرض مجمّع، وعملة الحساب الثابتة.
 */
import { useEffect, useState } from "react";
import { Building2, CreditCard, Hash, Landmark, Settings2, Sparkles, Type } from "lucide-react";
import { CurrencySelect } from "@/components/currency/currency-select";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useUpdateCompanyBankAccount } from "@/hooks/use-company-bank-accounts";
import { useCreateTreasuryVessel } from "@/hooks/use-treasury-vessels";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { useVesselHasMovements } from "@/hooks/use-vessel-movements";
import { formatIban, isPlausibleIban, normalizeIban } from "@/lib/treasury/vessel-kinds";
import type { CompanyBankAccount } from "@/lib/payments/treasury-types";
import {
  Field,
  FormError,
  FormSection,
  FormShell,
  IconInput,
  SwitchRow,
  TextArea,
} from "./form-kit";
import { LedgerAccountSection, type LedgerAccountMode } from "./ledger-account-section";

const COMMON_BANKS = [
  "بنك الكريمي",
  "بنك اليمن الدولي",
  "بنك التضامن",
  "بنك اليمن والكويت",
  "البنك الأهلي اليمني",
  "كاك بنك",
  "بنك سبأ الإسلامي",
] as const;

export interface BankAccountFormDialogProps {
  open: boolean;
  onClose: () => void;
  initial?: CompanyBankAccount | null;
  onSaved?: () => void;
}

export function BankAccountFormDialog({
  open,
  onClose,
  initial,
  onSaved,
}: BankAccountFormDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { currency: baseCurrency } = useCompanyCurrency();
  const create = useCreateTreasuryVessel();
  const update = useUpdateCompanyBankAccount();
  // E4: عملة البنك/المحفظة ثابتة بعد أول حركة (الخادم يرفض تغييرها أيضاً).
  const movements = useVesselHasMovements("bank_account", initial?.id, open && Boolean(initial));
  const currencyLocked = Boolean(initial) && movements.data === true;

  const [bankName, setBankName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [nameEn, setNameEn] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [iban, setIban] = useState("");
  const [currency, setCurrency] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState("");
  const [mode, setMode] = useState<LedgerAccountMode>("auto");
  const [linkedAccountId, setLinkedAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBankName(initial?.bank_name ?? "");
    setNameAr(initial?.name_ar ?? "");
    setNameTouched(Boolean(initial));
    setNameEn(initial?.name_en ?? "");
    setAccountNumber(initial?.account_number ?? "");
    setIban(formatIban(initial?.iban));
    setCurrency(initial?.currency_code ?? initial?.currency ?? baseCurrency ?? "");
    setIsDefault(Boolean(initial?.is_default));
    setIsActive(initial?.is_active ?? true);
    setNotes(initial?.notes ?? "");
    setMode("auto");
    setLinkedAccountId(null);
    setError(null);
  }, [open, initial, baseCurrency]);

  // اسم الحساب يقترح نفسه من البنك والعملة حتى يكتبه المستخدم بنفسه.
  useEffect(() => {
    if (nameTouched) return;
    const bank = bankName.trim();
    setNameAr(bank ? `${bank}${currency ? ` — ${currency}` : ""}` : "");
  }, [bankName, currency, nameTouched]);

  const ibanInvalid = iban.trim().length > 0 && !isPlausibleIban(iban);
  const saving = create.isPending || update.isPending;
  const canSubmit =
    bankName.trim().length > 0 &&
    nameAr.trim().length > 0 &&
    !ibanInvalid &&
    (Boolean(initial) || mode === "auto" || Boolean(linkedAccountId));

  async function submit() {
    setError(null);
    try {
      if (initial) {
        await update.mutateAsync({
          id: initial.id,
          kind: "BANK",
          name_ar: nameAr.trim(),
          name_en: nameEn.trim() || null,
          bank_name: bankName.trim(),
          account_number: accountNumber.trim() || null,
          iban: normalizeIban(iban) || null,
          currency: currency || initial.currency,
          currency_code: currency || null,
          is_default: isDefault,
          is_active: isDefault ? true : isActive,
          notes: notes.trim() || null,
        });
        toast.success(isAr ? "تم حفظ الحساب البنكي" : "Bank account saved");
      } else {
        const result = await create.mutateAsync({
          kind: "BANK",
          nameAr,
          nameEn,
          bankName,
          accountNumber,
          iban: normalizeIban(iban),
          currencyCode: currency,
          isDefault,
          notes,
          accountId: mode === "link" ? linkedAccountId : null,
        });
        toast.success(
          isAr
            ? `تم إنشاء الحساب البنكي على الحساب ${result.account_code}`
            : `Bank account created on ${result.account_code}`,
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
      icon={<Landmark />}
      iconClassName="border-indigo-500/25 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
      title={
        initial
          ? isAr
            ? "تعديل الحساب البنكي"
            : "Edit bank account"
          : isAr
            ? "إضافة حساب بنكي"
            : "New bank account"
      }
      subtitle={
        isAr
          ? "حساب المنشأة لدى البنك — للتحويلات والحوالات والشيكات المحصّلة"
          : "The company's account at a bank — transfers and cleared cheques"
      }
      submitLabel={
        initial ? (isAr ? "حفظ التعديلات" : "Save changes") : isAr ? "إضافة الحساب" : "Add account"
      }
      footerNote={<FormError message={error} />}
    >
      <FormSection icon={<Building2 />} title={isAr ? "البنك" : "Bank"}>
        <Field label={isAr ? "اسم البنك" : "Bank name"} required>
          <IconInput
            icon={<Landmark />}
            required
            autoFocus
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            maxLength={80}
            placeholder={isAr ? "مثال: بنك الكريمي" : "e.g. Al-Kuraimi Bank"}
          />
        </Field>
        <div
          className="-mt-1 flex flex-wrap gap-1.5"
          aria-label={isAr ? "بنوك شائعة" : "Common banks"}
        >
          {COMMON_BANKS.map((bank) => (
            <button
              key={bank}
              type="button"
              onClick={() => setBankName(bank)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[10.5px] font-semibold transition",
                bankName.trim() === bank
                  ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                  : "border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground",
              )}
            >
              {bank}
            </button>
          ))}
        </div>
      </FormSection>

      <FormSection icon={<CreditCard />} title={isAr ? "بيانات الحساب" : "Account details"}>
        <Field
          label={isAr ? "اسم الحساب في النظام" : "Account display name"}
          required
          hint={
            isAr
              ? "يظهر في السندات والكشوف. يُقترح من البنك والعملة."
              : "Shown on vouchers and statements."
          }
        >
          <IconInput
            icon={<Sparkles />}
            value={nameAr}
            onChange={(e) => {
              setNameTouched(true);
              setNameAr(e.target.value);
            }}
            maxLength={80}
            placeholder={isAr ? "بنك الكريمي — جاري ريال" : "Kuraimi — current YER"}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={isAr ? "رقم الحساب" : "Account number"}>
            <IconInput
              icon={<Hash />}
              mono
              dir="ltr"
              inputMode="numeric"
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
              maxLength={40}
              placeholder="0012 3456 789"
            />
          </Field>
          <Field
            label={isAr ? "عملة الحساب" : "Account currency"}
            hint={
              currencyLocked
                ? isAr
                  ? "مقفلة: للحساب حركات مسجلة — أنشئ حسابًا جديدًا لعملة أخرى"
                  : "Locked: the account has movements — create a new account for another currency"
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
              aria-label={isAr ? "عملة الحساب البنكي" : "Bank account currency"}
            />
          </Field>
        </div>
        <Field
          label="IBAN"
          error={
            ibanInvalid
              ? isAr
                ? "صيغة IBAN غير صحيحة (حرفان ثم رقمان ثم الأرقام)"
                : "Invalid IBAN format"
              : null
          }
          hint={
            isAr
              ? "اختياري — يُحفظ بلا مسافات ويُعرض على مجموعات"
              : "Optional — stored without spaces"
          }
        >
          <IconInput
            icon={<Type />}
            mono
            dir="ltr"
            value={iban}
            onChange={(e) => setIban(formatIban(e.target.value))}
            maxLength={42}
            placeholder="YE00 XXXX 0000 0000 0000 00"
            aria-invalid={ibanInvalid}
          />
        </Field>
        <Field label={isAr ? "الاسم بالإنجليزية" : "English name"}>
          <IconInput
            dir="ltr"
            value={nameEn}
            onChange={(e) => setNameEn(e.target.value)}
            maxLength={80}
            placeholder="Kuraimi current account"
          />
        </Field>
      </FormSection>

      <FormSection icon={<Settings2 />} title={isAr ? "التشغيل" : "Operation"}>
        <SwitchRow
          title={isAr ? "الحساب البنكي الافتراضي" : "Default bank account"}
          description={
            isAr ? "يُختار تلقائيًا عند الدفع بالتحويل البنكي" : "Auto-selected for bank transfers"
          }
          checked={isDefault}
          disabled={Boolean(initial?.is_default)}
          onChange={setIsDefault}
        />
        {initial ? (
          <SwitchRow
            title={isAr ? "الحساب نشط" : "Account active"}
            checked={isDefault ? true : isActive}
            disabled={isDefault}
            onChange={setIsActive}
          />
        ) : null}
      </FormSection>

      <LedgerAccountSection
        kind="BANK"
        open={open}
        mode={mode}
        onModeChange={setMode}
        linkedAccountId={linkedAccountId}
        onLinkedAccountChange={setLinkedAccountId}
        existingAccount={initial?.account ?? null}
        previewName={nameAr}
      />

      <Field label={isAr ? "ملاحظات" : "Notes"}>
        <TextArea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={500}
          placeholder={isAr ? "الفرع، المفوّضون بالتوقيع…" : "Branch, signatories…"}
        />
      </Field>
    </FormShell>
  );
}
