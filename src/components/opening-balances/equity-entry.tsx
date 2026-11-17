/**
 * شاشة «قيد الالتزامات الأخرى ورأس المال» — /opening-balances/equity
 *
 * تُسجّل الأصول الثابتة (14xx) والالتزامات الأخرى (21xx/22xx) ورأس المال (3111).
 *
 * رأس المال هنا **ليس بند اقتياد عادي** بل موازن القيد: النظام يضيف الفارق
 * تلقائياً عند الحفظ داخل المعاملة، والشاشة تُظهر فقط أن الفارق الناتج سيُوازن
 * بـ3111 — بلا ملاحظة توضيحية متكرّرة ولا زر «موازنة آلياً» يُنسى ضغطه.
 */
import { useEffect, useMemo, useState } from "react";
import { Building2, Scale, Coins, AlertCircle, Sparkles } from "lucide-react";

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
  SideToggle,
  sumScreenSections,
} from "./opening-entry-screens";

const SECTIONS: OpeningSection[] = ["ASSET", "LIABILITY", "CAPITAL"];

export interface EquityEntryProps {
  draft: OpeningLineDraft[];
  effectiveDate: string;
  onDateChange: (date: string) => void;
  notes: string;
  onNotesChange: (notes: string) => void;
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

export function EquityEntry(props: EquityEntryProps) {
  const [section, setSection] = useState<OpeningSection>("ASSET");
  const [side, setSide] = useState<"DEBIT" | "CREDIT">("DEBIT");
  const [accountCode, setAccountCode] = useState("");
  const [assetName, setAssetName] = useState("");
  const [accumulatedDepreciation, setAccumulatedDepreciation] = useState<number | null>(null);
  const [assetAmount, setAssetAmount] = useState<number | null>(null);
  const [capitalAmount, setCapitalAmount] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const meta = OPENING_SECTIONS.find((item) => item.value === section)!;

  /** الاتجاه الطبيعي لكل قسم — يُضبط تلقائياً عند تغيير نوع القيد. */
  useEffect(() => {
    setSide(section === "ASSET" ? "DEBIT" : "CREDIT");
    setAccountCode("");
  }, [section]);

  const relevantAccounts = useMemo(() => {
    if (section === "ASSET") return props.accounts.filter((a) => a.code.startsWith("14"));
    if (section === "LIABILITY")
      return props.accounts.filter((a) => a.code.startsWith("21") || a.code.startsWith("22"));
    return [];
  }, [props.accounts, section]);

  const handleAdd = () => {
    setLocalError(null);

    if (section === "CAPITAL") {
      const value = Number(capitalAmount) || 0;
      if (value <= 0) {
        setLocalError("أدخل مبلغ رأس المال المدفوع");
        return;
      }
      props.onAddLine({
        section: "CAPITAL",
        side,
        description:
          side === "CREDIT"
            ? "رأس المال الافتتاحي للمنشأة (حـ/ 3111)"
            : "مسحوبات / رصيد مدين على رأس المال (حـ/ 3111)",
        amount: value,
        ledger_account_code: "3111",
      });
      setCapitalAmount(null);
      return;
    }

    const value = Number(assetAmount) || 0;
    if (value <= 0) {
      setLocalError("أدخل مبلغاً أكبر من صفر");
      return;
    }

    const account = props.accounts.find((a) => a.code === accountCode);
    const acctLabel = account
      ? `${account.name_ar} (${account.code})`
      : `حـ/ ${meta.defaultAccountCode}`;

    if (section === "ASSET") {
      const label = assetName.trim()
        ? `أصل ثابت: ${assetName.trim()} (${acctLabel})`
        : `أصول ثابتة: ${acctLabel}`;
      props.onAddLine({
        section: "ASSET",
        side: "DEBIT",
        description: label,
        amount: value,
        ledger_account_code: accountCode || meta.defaultAccountCode,
      });
      const depreciation = Number(accumulatedDepreciation) || 0;
      if (depreciation > 0) {
        props.onAddLine({
          section: "ASSET",
          side: "CREDIT",
          description: `مجمع إهلاك سابق للأصل: ${assetName.trim() || label} (حـ/ 1491)`,
          amount: depreciation,
          ledger_account_code: "1491",
        });
      }
      setAssetAmount(null);
      setAccumulatedDepreciation(null);
      setAssetName("");
      return;
    }

    // LIABILITY
    props.onAddLine({
      section: "LIABILITY",
      side,
      description: `${side === "CREDIT" ? "التزامات وقروض" : "دفعة مقدمة / رصيد مدين على التزام"}: ${acctLabel}`,
      amount: value,
      ledger_account_code: accountCode || meta.defaultAccountCode,
    });
    setAssetAmount(null);
  };

  const screenTotals = useMemo(() => {
    const sums = sumScreenSections(props.draft, SECTIONS);
    return { debit: sums.debit, credit: sums.credit, diff: sums.debit - sums.credit };
  }, [props.draft]);

  /** الفارق الناتج من الشاشة فقط — يُظهر ما سيُضاف على 3111 عند الحفظ. */
  const screenAutoCapital = Math.abs(screenTotals.diff);

  return (
    <OpeningEntryLayout
      active="equity"
      title="قيد الالتزامات الأخرى ورأس المال"
      subtitle="الأصول الثابتة والالتزامات ورأس المال — يُوازَن القيد تلقائياً على حـ/ 3111"
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="grid gap-3 xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-3">
            <EntryPanel
              title="بيانات البند"
              subtitle="حدد نوع القيد ثم بياناته المالية"
              icon={
                section === "ASSET" ? (
                  <Building2 className="size-4" />
                ) : section === "LIABILITY" ? (
                  <Scale className="size-4" />
                ) : (
                  <Coins className="size-4" />
                )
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

                {section === "ASSET" && (
                  <>
                    <EntryField label="اسم أو مواصفات الأصل">
                      <input
                        type="text"
                        value={assetName}
                        onChange={(event) => setAssetName(event.target.value)}
                        placeholder="مثال: شاحنة نقل / خط طحن كهربائي"
                        className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60"
                      />
                    </EntryField>

                    <EntryField label="حساب الأصل في دليل الحسابات" hint={meta.hint}>
                      <select
                        value={accountCode}
                        onChange={(event) => setAccountCode(event.target.value)}
                        className="h-11 w-full cursor-pointer rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60"
                      >
                        <option value="">
                          — الحساب الافتراضي (حـ/ {meta.defaultAccountCode}) —
                        </option>
                        {relevantAccounts.map((account) => (
                          <option key={account.id} value={account.code}>
                            {account.code} — {account.name_ar}
                          </option>
                        ))}
                      </select>
                    </EntryField>

                    <EntryField label="قيمة الأصل (ر.ي)">
                      <AmountInput
                        min={0}
                        aria-label="قيمة الأصل"
                        value={assetAmount}
                        onValueChange={setAssetAmount}
                        placeholder="0.00"
                        wordsClassName="text-[11px]"
                        containerClassName="[&_input]:h-12 [&_input]:rounded-xl [&_input]:px-4 [&_input]:text-lg [&_input]:font-black"
                      />
                    </EntryField>

                    <EntryField
                      label="مجمع الإهلاك السابق (اختياري)"
                      hint="يُقيَّد تلقائياً بالطرف الدائن على حـ/ 1491 لضبط القيمة الدفترية"
                    >
                      <AmountInput
                        min={0}
                        aria-label="مجمع الإهلاك السابق"
                        value={accumulatedDepreciation}
                        onValueChange={setAccumulatedDepreciation}
                        placeholder="0.00"
                        wordsClassName="text-[10px]"
                        containerClassName="[&_input]:h-11 [&_input]:rounded-xl [&_input]:text-sm [&_input]:font-bold"
                      />
                    </EntryField>
                  </>
                )}

                {section === "LIABILITY" && (
                  <>
                    <EntryField label="حساب الالتزام" hint={meta.hint}>
                      <select
                        value={accountCode}
                        onChange={(event) => setAccountCode(event.target.value)}
                        className="h-11 w-full cursor-pointer rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-foreground outline-none transition focus:border-primary/60"
                      >
                        <option value="">
                          — الحساب الافتراضي (حـ/ {meta.defaultAccountCode}) —
                        </option>
                        {relevantAccounts.map((account) => (
                          <option key={account.id} value={account.code}>
                            {account.code} — {account.name_ar}
                          </option>
                        ))}
                      </select>
                    </EntryField>

                    <EntryField label="اتجاه الالتزام">
                      <SideToggle
                        value={side}
                        onChange={setSide}
                        debitLabel="مدين (دفعة مقدمة)"
                        creditLabel="دائن (التزام علينا)"
                      />
                    </EntryField>

                    <EntryField label="مبلغ الالتزام (ر.ي)">
                      <AmountInput
                        min={0}
                        aria-label="مبلغ الالتزام"
                        value={assetAmount}
                        onValueChange={setAssetAmount}
                        placeholder="0.00"
                        wordsClassName="text-[11px]"
                        containerClassName="[&_input]:h-12 [&_input]:rounded-xl [&_input]:px-4 [&_input]:text-lg [&_input]:font-black"
                      />
                    </EntryField>
                  </>
                )}

                {section === "CAPITAL" && (
                  <>
                    <EntryField
                      label="اتجاه رأس المال"
                      hint="دائن = رأس مال للمنشأة، مدين = مسحوبات المالك"
                    >
                      <SideToggle
                        value={side}
                        onChange={setSide}
                        debitLabel="مدين (مسحوبات)"
                        creditLabel="دائن (رأس المال)"
                      />
                    </EntryField>

                    <EntryField label="مبلغ رأس المال (ر.ي)">
                      <AmountInput
                        min={0}
                        aria-label="مبلغ رأس المال"
                        value={capitalAmount}
                        onValueChange={setCapitalAmount}
                        placeholder="0.00"
                        wordsClassName="text-[11px]"
                        containerClassName="[&_input]:h-12 [&_input]:rounded-xl [&_input]:px-4 [&_input]:text-lg [&_input]:font-black"
                      />
                    </EntryField>
                  </>
                )}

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
              autoCapital={screenAutoCapital || props.autoCapital}
              saving={props.saving}
              onSave={props.onSave}
              saveDisabled={props.draft.length === 0}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <EntryAlert error={props.error} notice={props.notice} />

            {/* تأثير الموازنة: يظهر فقط عندما يكون هناك فارق فعلي */}
            {screenTotals.diff !== 0 && (
              <div className="flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/[0.06] px-3 py-2">
                <Sparkles className="size-4 shrink-0 text-primary" />
                <p className="text-[11px] font-semibold text-foreground">
                  سيُضاف عند الحفظ سطر رأس مال على حـ/ 3111 بمبلغ{" "}
                  <span className="font-mono font-bold">{yer(screenAutoCapital)}</span> في الطرف{" "}
                  {screenTotals.diff > 0 ? "الدائن" : "المدين"} ليوازن القيد.
                </p>
              </div>
            )}

            <EntryPanel
              title={`بنود مسودة القيد (${props.draft.length})`}
              subtitle="الأصول والالتزامات ورأس المال في مستند واحد"
              icon={<Scale className="size-4" />}
            >
              <ScreenDraftTable
                lines={props.draft}
                sections={SECTIONS}
                onRemove={props.onRemoveLine}
                emptyHint="لا توجد بنود بعد. أضف رصيد الأصل أو الالتزام أو رأس المال من لوحة البيانات."
              />
              {props.draft.length > 0 && (
                <button
                  type="button"
                  onClick={props.onRemoveAllLines}
                  className="mt-2 text-[11px] font-bold text-rose-600 hover:underline"
                >
                  تفريغ المسودة بالكامل
                </button>
              )}
            </EntryPanel>
          </div>
        </div>
      </div>
    </OpeningEntryLayout>
  );
}
