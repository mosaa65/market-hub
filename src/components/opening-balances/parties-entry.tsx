/**
 * شاشة «قيد الموردين والعملاء» — /opening-balances/parties
 *
 * تُسجّل أرصدة أطراف التداول الافتتاحية فقط (ذمم عملاء 1211 / ذمم موردين 2111)،
 * بنفس عناصر التحكم الموحدة:
 *   - اختيار نوع القيد داخل الشاشة: نفس مكوّن اختيار القيد في السجل بحجم مكبّر.
 *   - اختيار العميل: مكوّن `PartyPicker` المستخدم في شاشة تسليم الفاتورة المدفوعة.
 *   - حقل المبلغ: `AmountInput` المستخدم في تلك الشاشة نفسها.
 *
 * عمود «أثر البنود على كشف الحساب» يحسب، لكل طرف، الرصيد الناتج من مسودة القيد
 * قبل حفظها، فلا يُكتشف خطأ الاتجاه (مدين/دائن) بعد الترحيل.
 */
import { useMemo, useState } from "react";
import { Users, Plus, AlertCircle } from "lucide-react";

import { PartyPicker, type PartyOption } from "@/components/commerce/party-picker";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { AmountInput } from "@/components/ui/amount-input";
import {
  OPENING_SECTIONS,
  yer,
  type OpeningLineDraft,
  type OpeningSection,
} from "@/lib/opening-balances";
import { cn } from "@/lib/utils";
import {
  AddLineButton,
  EntryAlert,
  EntryField,
  EntryFooter,
  EntryPanel,
  OpeningSectionKindField,
  ScreenDraftTable,
  SideToggle,
  sumScreenSections,
  OpeningEntryLayout,
} from "./opening-entry-screens";

const SECTIONS: OpeningSection[] = ["RECEIVABLE", "PAYABLE"];

export interface PartiesEntryProps {
  draft: OpeningLineDraft[];
  effectiveDate: string;
  onDateChange: (date: string) => void;
  notes: string;
  onNotesChange: (notes: string) => void;
  customers: PartyOption[];
  suppliers: PartyOption[];
  onAddLine: (line: OpeningLineDraft) => void;
  onRemoveLine: (index: number) => void;
  onRemoveAllLines: () => void;
  onSave: (postImmediate: boolean) => void;
  saving: boolean;
  error: string | null;
  notice: string | null;
  totals: { debit: number; credit: number; diff: number };
  autoCapital: number;
  editingDocumentId?: string | null;
}

export function PartiesEntry(props: PartiesEntryProps) {
  const [section, setSection] = useState<OpeningSection>("RECEIVABLE");
  const [customerId, setCustomerId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [side, setSide] = useState<"DEBIT" | "CREDIT">("DEBIT");
  const [amount, setAmount] = useState<number | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const meta = OPENING_SECTIONS.find((item) => item.value === section)!;
  const isCustomer = section === "RECEIVABLE";

  /** أثر المسودة على كل طرف — قائمة طرف واحد فقط في كل بند. */
  const partyImpact = useMemo(() => {
    const impact = new Map<string, number>();
    for (const line of props.draft) {
      const id = line.customer_id ?? line.supplier_id;
      if (!id) continue;
      const key = `${line.customer_id ? "c" : "s"}:${id}`;
      const isDebit =
        line.side === "DEBIT" ||
        (!line.side && ["RECEIVABLE", "CASH", "BANK", "ASSET"].includes(line.section));
      impact.set(key, (impact.get(key) ?? 0) + (isDebit ? 1 : -1) * (Number(line.amount) || 0));
    }
    return impact;
  }, [props.draft]);

  const handleAdd = () => {
    setLocalError(null);
    const value = Number(amount) || 0;
    if (value <= 0) {
      setLocalError("أدخل مبلغاً أكبر من صفر");
      return;
    }
    const partyId = isCustomer ? customerId : supplierId;
    if (!partyId) {
      setLocalError(isCustomer ? "اختر العميل أولاً" : "اختر المورد أولاً");
      return;
    }

    const partyName = isCustomer
      ? (props.customers.find((c) => c.id === partyId)?.name ?? "")
      : (props.suppliers.find((s) => s.id === partyId)?.name ?? "");

    const description = isCustomer
      ? side === "DEBIT"
        ? `رصيد مدين مستحق على العميل: ${partyName}`
        : `دفعة مقدمة / رصيد دائن للعميل: ${partyName}`
      : side === "CREDIT"
        ? `رصيد دائن مستحق للمورد: ${partyName}`
        : `دفعة مقدمة / رصيد مدين للمورد: ${partyName}`;

    props.onAddLine({
      section,
      side,
      description,
      amount: value,
      ledger_account_code: meta.defaultAccountCode,
      customer_id: isCustomer ? partyId : null,
      supplier_id: isCustomer ? null : partyId,
    });

    setAmount(null);
    if (isCustomer) setCustomerId("");
    else setSupplierId("");
  };

  const screenTotals = useMemo(() => {
    const sums = sumScreenSections(props.draft, SECTIONS);
    return { debit: sums.debit, credit: sums.credit, diff: sums.debit - sums.credit };
  }, [props.draft]);

  return (
    <OpeningEntryLayout
      active="parties"
      title="قيد الموردين والعملاء"
      subtitle="أرصدة افتتاحية على ذمم العملاء والموردين — تُرحَّل إلى كشوف الحسابات"
    >
      {/*
       * تخطيط الشاشة:
       *  - صف علوي: عمود إدخال ضيق (يمين) + لوحة أثر الأطراف (يسار) في الشاشات العريضة،
       *    عمود واحد على الهاتف.
       *  - جدول المسودة بعرض الشاشة الكامل أسفلهما، لأن أعمدة الجدول تحتاج مساحة
       *    أفقية أكثر من عمود الإدخال.
       */}
      <div className="flex min-w-0 flex-col gap-3">
        <div className="grid gap-3 xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          {/* عمود الإدخال */}
          <div className="flex min-w-0 flex-col gap-3">
            <EntryPanel
              title="بيانات البند"
              subtitle="اختر الطرف ثم اتجاه الرصيد والمبلغ"
              icon={<Users className="size-4" />}
            >
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1">
                  <EntryField label="نوع القيد">
                    <OpeningSectionKindField
                      sections={SECTIONS}
                      value={section}
                      onChange={(next) => {
                        setSection(next);
                        setSide(next === "PAYABLE" ? "CREDIT" : "DEBIT");
                        setAmount(null);
                        setLocalError(null);
                      }}
                    />
                  </EntryField>

                  <EntryField label="تاريخ السريان">
                    <DateField value={props.effectiveDate} onChange={props.onDateChange} />
                  </EntryField>
                </div>

                <EntryField label={isCustomer ? "العميل" : "المورد"} hint={meta.hint}>
                  {isCustomer ? (
                    <PartyPicker
                      kind="customer"
                      options={props.customers}
                      value={customerId}
                      onChange={setCustomerId}
                      lang="ar"
                      label="العميل"
                      emptyLabel="اختر العميل بالاسم أو الهاتف…"
                    />
                  ) : (
                    <PartyPicker
                      kind="supplier"
                      options={props.suppliers}
                      value={supplierId}
                      onChange={setSupplierId}
                      lang="ar"
                      label="المورد"
                      emptyLabel="اختر المورد بالاسم أو الهاتف…"
                    />
                  )}
                </EntryField>

                <EntryField
                  label="اتجاه الرصيد"
                  hint={
                    isCustomer
                      ? "مدين = مبلغ مستحق على العميل، دائن = دفعة مقدمة دفعها العميل"
                      : "دائن = مبلغ مستحق للمورد، مدين = دفعة مقدمة دفعتها للمورد"
                  }
                >
                  <SideToggle
                    value={side}
                    onChange={setSide}
                    debitLabel={isCustomer ? "مدين (على العميل)" : "مدين (دفعة مقدمة)"}
                    creditLabel={isCustomer ? "دائن (دفعة مقدمة)" : "دائن (للمورد)"}
                  />
                </EntryField>

                <EntryField label="المبلغ (ر.ي)">
                  <AmountInput
                    min={0}
                    aria-label="مبلغ البند"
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

          {/* عمود أثر الأطراف */}
          <div className="flex min-w-0 flex-col gap-3">
            <EntryAlert error={props.error} notice={props.notice} />

            <EntryPanel
              title={`أثر البنود على كشوف الحساب (${partyImpact.size})`}
              subtitle="الرصيد الناتج لكل طرف بعد ترحيل القيد الافتتاحي"
              icon={<Plus className="size-4" />}
            >
              {partyImpact.size === 0 ? (
                <p className="rounded-xl border border-dashed border-border/70 bg-surface/60 p-4 text-center text-xs font-medium text-muted-foreground">
                  لم تُضف أي بند بعد. أثر الرصيد يظهر هنا بمجرد إضافة أول طرف.
                </p>
              ) : (
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {Array.from(partyImpact.entries()).map(([key, impact]) => {
                    const isCustomerKey = key.startsWith("c:");
                    const id = key.slice(2);
                    const party = isCustomerKey
                      ? props.customers.find((c) => c.id === id)
                      : props.suppliers.find((s) => s.id === id);
                    return (
                      <li
                        key={key}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface/70 px-2.5 py-2"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold text-foreground">
                            {party?.name ?? "—"}
                          </span>
                          <span className="block text-[10px] text-muted-foreground">
                            {isCustomerKey ? "ذمم عملاء (1211)" : "ذمم موردين (2111)"}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "shrink-0 font-mono text-xs font-bold tabular-nums",
                            impact >= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400",
                          )}
                        >
                          {impact >= 0 ? "+" : "−"}
                          {yer(Math.abs(impact))}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </EntryPanel>
          </div>
        </div>

        <EntryPanel
          title={`بنود مسودة القيد (${props.draft.length})`}
          subtitle="البنود المضافة من كل شاشات القيد تُحفظ في مستند واحد"
          icon={<Users className="size-4" />}
        >
          <ScreenDraftTable
            lines={props.draft}
            sections={SECTIONS}
            onRemove={props.onRemoveLine}
            emptyHint="لا توجد بنود لهذه الشاشة بعد. أضف عميلاً أو مورداً من لوحة البيانات."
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
    </OpeningEntryLayout>
  );
}

/* نفس حقل التاريخ الموحد في كل الشاشات. */
function DateField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <PosDatePicker value={value} onChange={onChange} lang="ar" label="تاريخ السريان" />;
}
