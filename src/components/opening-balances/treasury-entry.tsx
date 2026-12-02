import { ledgerKindLabel } from "@/lib/payments/payment-methods";
/**
 * شاشة «قيد الصندوق والبنوك والمحافظ» — /opening-balances/treasury
 *
 * تُسجّل أرصدة النقدية الفعلية عند بداية النظام:
 *   - الصندوق (حـ/ 1101) ويمكن اختيار أي صندوق مسجل.
 *   - البنوك (حـ/ 1111) والمحافظ الإلكترونية (حـ/ 1131) من دليل الحسابات،
 *     مع ربط تشغيلي اختياري بالبنك/المحفظة المسجلة.
 *
 * اختيار نوع القيد هنا **بنفس مكوّن السجل بحجم مكبّر**، وهو يحصر الاختيار في
 * قسمي هذه الشاشة فقط (لا يظهر قسم الالتزامات في قائمة الصندوق).
 */
import { useEffect, useMemo, useState } from "react";
import { Landmark, Wallet, AlertCircle } from "lucide-react";

import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import {
  OPENING_SECTIONS,
  yer,
  type OpeningLineDraft,
  type OpeningSection,
} from "@/lib/opening-balances";
import {
  AddLineButton,
  EntryAlert,
  EntryField,
  EntryFooter,
  EntryPanel,
  OpeningEntryLayout,
  OpeningSectionKindField,
  ScreenDraftTable,
  sumScreenSections,
} from "./opening-entry-screens";

const SECTIONS: OpeningSection[] = ["CASH", "BANK"];

export interface TreasuryEntryProps {
  draft: OpeningLineDraft[];
  effectiveDate: string;
  onDateChange: (date: string) => void;
  notes: string;
  onNotesChange: (notes: string) => void;
  cashboxes: { id: string; name_ar: string; code: string; is_default: boolean }[];
  bankAccounts: { id: string; name_ar: string; bank_name: string; kind: string }[];
  accounts: { id: string; code: string; name_ar: string }[];
  onAddLine: (line: OpeningLineDraft) => void;
  onRemoveLine: (index: number) => void;
  onRemoveAllLines: () => void;
  onSave: (postImmediate: boolean) => void;
  saving: boolean;
  error: string | null;
  notice: string | null;
  autoCapital: number;
}

export function TreasuryEntry(props: TreasuryEntryProps) {
  const [section, setSection] = useState<OpeningSection>("CASH");
  const [cashboxId, setCashboxId] = useState("");
  const [bankAccountId, setBankAccountId] = useState("");
  const [accountCode, setAccountCode] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // صندوق افتراضي: نفس سلوك شاشة السجل — أول صندوق إن لم يوجد افتراضي.
  useEffect(() => {
    if (!cashboxId && props.cashboxes.length > 0) {
      const def = props.cashboxes.find((c) => c.is_default) ?? props.cashboxes[0];
      setCashboxId(def.id);
    }
  }, [props.cashboxes, cashboxId]);

  useEffect(() => {
    if (!bankAccountId && props.bankAccounts.length > 0) {
      setBankAccountId(props.bankAccounts[0].id);
    }
  }, [props.bankAccounts, bankAccountId]);

  /** الحسابات القابلة للترحيل لهذا القسم: البنوك 111x والمحافظ 113x. */
  const bankChartAccounts = useMemo(
    () => props.accounts.filter((a) => a.code.startsWith("111") || a.code.startsWith("113")),
    [props.accounts],
  );

  const effectiveBankCode = section === "BANK" ? accountCode || "1111" : "1101";

  const handleAdd = () => {
    setLocalError(null);
    const value = Number(amount) || 0;
    if (value <= 0) {
      setLocalError("أدخل مبلغاً أكبر من صفر");
      return;
    }
    if (section === "CASH" && !cashboxId) {
      setLocalError("اختر الصندوق قبل إضافة البند");
      return;
    }

    if (section === "CASH") {
      const cashbox = props.cashboxes.find((c) => c.id === cashboxId);
      props.onAddLine({
        section: "CASH",
        side: "DEBIT",
        description: `نقدية بالصندوق: ${cashbox?.name_ar ?? "الصندوق الرئيسي"} (حـ/ 1101)`,
        amount: value,
        ledger_account_code: "1101",
        cashbox_id: cashboxId,
        ref_type: "cashbox",
        ref_id: cashboxId,
      });
    } else {
      const account = props.accounts.find((a) => a.code === effectiveBankCode);
      const bank = props.bankAccounts.find((b) => b.id === bankAccountId);
      const kindLabel = ledgerKindLabel(
        effectiveBankCode.startsWith("113") ? "WALLET" : "BANK",
        "ar",
      );
      props.onAddLine({
        section: "BANK",
        side: "DEBIT",
        description: `رصيد ${kindLabel}: ${account ? `${account.name_ar} (${account.code})` : `حـ/ ${effectiveBankCode}`}${
          bank ? ` — ${bank.bank_name} ${bank.name_ar}` : ""
        }`,
        amount: value,
        ledger_account_code: effectiveBankCode,
        bank_account_id: bankAccountId || null,
        ref_type: "bank_account",
        ref_id: bankAccountId || null,
      });
    }
    setAmount(null);
  };

  const screenTotals = useMemo(() => {
    const sums = sumScreenSections(props.draft, SECTIONS);
    return { debit: sums.debit, credit: sums.credit, diff: sums.debit - sums.credit };
  }, [props.draft]);

  const meta = OPENING_SECTIONS.find((item) => item.value === section)!;

  return (
    <OpeningEntryLayout
      active="treasury"
      title="قيد الصندوق والبنوك والمحافظ"
      subtitle="أرصدة النقدية الحقيقية في الدرج والبنوك والمحافظ الإلكترونية"
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="grid gap-3 xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            <EntryPanel
              title="بيانات البند"
              subtitle="حدد مصدر النقدية والحساب الذي يُرحَّل عليه"
              icon={
                section === "CASH" ? <Wallet className="size-4" /> : <Landmark className="size-4" />
              }
            >
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
                  <EntryField label="نوع القيد">
                    <OpeningSectionKindField
                      sections={SECTIONS}
                      value={section}
                      onChange={(next) => {
                        setSection(next);
                        setAmount(null);
                        setLocalError(null);
                      }}
                    />
                  </EntryField>

                  <EntryField label="تاريخ السريان">
                    <PosDatePicker
                      value={props.effectiveDate}
                      onChange={props.onDateChange}
                      lang="ar"
                      label="تاريخ السريان"
                    />
                  </EntryField>
                </div>

                {section === "CASH" ? (
                  <EntryField label="الصندوق" hint={meta.hint}>
                    <select
                      value={cashboxId}
                      onChange={(event) => setCashboxId(event.target.value)}
                      className="h-12 w-full cursor-pointer rounded-xl border border-border bg-surface px-3 text-sm font-semibold text-foreground outline-none transition focus:border-primary/60"
                    >
                      {props.cashboxes.map((cashbox) => (
                        <option key={cashbox.id} value={cashbox.id}>
                          {cashbox.name_ar} ({cashbox.code})
                          {cashbox.is_default ? " — الافتراضي" : ""}
                        </option>
                      ))}
                    </select>
                  </EntryField>
                ) : (
                  <>
                    <EntryField label="الحساب المحاسبي" hint={meta.hint}>
                      <select
                        value={accountCode}
                        onChange={(event) => setAccountCode(event.target.value)}
                        className="h-12 w-full cursor-pointer rounded-xl border border-border bg-surface px-3 text-sm font-semibold text-foreground outline-none transition focus:border-primary/60"
                      >
                        <option value="">— الحساب الافتراضي (حـ/ 1111) —</option>
                        {bankChartAccounts.map((account) => (
                          <option key={account.id} value={account.code}>
                            {account.code} — {account.name_ar}
                          </option>
                        ))}
                      </select>
                    </EntryField>

                    {props.bankAccounts.length > 0 && (
                      <EntryField
                        label="ربط تشغيلي (اختياري)"
                        hint="اسم البنك أو المحفظة ورقم الحساب — لا يغيّر الحساب المحاسبي"
                      >
                        <select
                          value={bankAccountId}
                          onChange={(event) => setBankAccountId(event.target.value)}
                          className="h-11 w-full cursor-pointer rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60"
                        >
                          <option value="">— بدون ربط —</option>
                          {props.bankAccounts.map((bank) => (
                            <option key={bank.id} value={bank.id}>
                              {bank.bank_name} — {bank.name_ar}{" "}
                              {bank.kind === "WALLET" ? "(محفظة)" : ""}
                            </option>
                          ))}
                        </select>
                      </EntryField>
                    )}
                  </>
                )}

                <EntryField label="الرصيد الافتتاحي (ر.ي)">
                  <AmountInput
                    min={0}
                    aria-label="الرصيد الافتتاحي"
                    value={amount}
                    onValueChange={setAmount}
                    placeholder="0.00"
                    wordsClassName="text-[11px]"
                    containerClassName="[&_input]:h-12 [&_input]:rounded-xl [&_input]:px-4 [&_input]:text-lg [&_input]:font-black"
                  />
                </EntryField>

                {localError && (
                  <div className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                    <AlertCircle className="size-3.5 shrink-0" />
                    {localError}
                  </div>
                )}

                <AddLineButton onClick={handleAdd} />
              </div>
            </EntryPanel>

            <EntryFooter
              notes={props.notes}
              onNotesChange={props.onNotesChange}
              totals={screenTotals}
              autoCapital={props.autoCapital}
              saving={props.saving}
              onSave={props.onSave}
              saveDisabled={props.draft.length === 0}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <EntryAlert error={props.error} notice={props.notice} />

            <EntryPanel
              title={`بنود مسودة القيد (${props.draft.length})`}
              subtitle="النقدية والبنوك تُرحَّل إلى 1101 و1111 و1131 حسب الحساب المختار"
              icon={<Wallet className="size-4" />}
            >
              <ScreenDraftTable
                lines={props.draft}
                sections={SECTIONS}
                onRemove={props.onRemoveLine}
                emptyHint="لا توجد بنود نقدية بعد. أضف رصيد الصندوق أو البنك من لوحة البيانات."
              />
              {props.draft.length > 0 && (
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    إجمالي هذه الشاشة:{" "}
                    <span className="font-bold text-foreground">
                      {yer(screenTotals.debit + screenTotals.credit)}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={props.onRemoveAllLines}
                    className="text-[11px] font-bold text-rose-600 hover:underline"
                  >
                    تفريغ المسودة بالكامل
                  </button>
                </div>
              )}
            </EntryPanel>
          </div>
        </div>
      </div>
    </OpeningEntryLayout>
  );
}
