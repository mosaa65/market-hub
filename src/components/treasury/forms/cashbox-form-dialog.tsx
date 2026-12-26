/**
 * نموذج الصندوق — مستقل عن نموذجي البنك والمحفظة.
 *
 * ما يخص الصندوق وحده: رمز الصندوق، الفرع/المستودع الذي يخدمه، والعملة
 * المقترحة لحركاته. الحساب في الدليل يُنشأ تلقائيًا في نطاق 1101–1110.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Banknote, Hash, Settings2, Sparkles, Store, Type } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { CurrencySelect } from "@/components/currency/currency-select";
import { toast } from "@/components/ui/sonner";
import { useI18n } from "@/lib/i18n";
import { useUpdateCashbox } from "@/hooks/use-cashboxes";
import { useCreateTreasuryVessel } from "@/hooks/use-treasury-vessels";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import type { Cashbox } from "@/lib/payments/treasury-types";
import {
  FIELD_CLASS,
  Field,
  FormError,
  FormSection,
  FormShell,
  IconInput,
  SwitchRow,
  TextArea,
} from "./form-kit";
import { LedgerAccountSection, type LedgerAccountMode } from "./ledger-account-section";

export interface CashboxFormDialogProps {
  open: boolean;
  onClose: () => void;
  initial?: Cashbox | null;
  onSaved?: () => void;
  /**
   * محفوظ للتوافق: الافتراضي لا يُلغى من نموذجه أبداً — يتغير فقط باختيار صندوق
   * آخر افتراضياً (تبديل ذري في الخادم، E4/Y10).
   */
  isOnlyDefault?: boolean;
}

export function CashboxFormDialog({ open, onClose, initial, onSaved }: CashboxFormDialogProps) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { currency: baseCurrency } = useCompanyCurrency();
  const create = useCreateTreasuryVessel();
  const update = useUpdateCashbox();

  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [code, setCode] = useState("");
  const [currency, setCurrency] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState("");
  const [mode, setMode] = useState<LedgerAccountMode>("auto");
  const [linkedAccountId, setLinkedAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const warehouses = useQuery({
    queryKey: ["treasury", "cashbox-form", "warehouses"],
    enabled: open,
    queryFn: async () => {
      const { data } = await supabase
        .from("warehouses")
        .select("id, name, name_ar, is_active")
        .order("name");
      return (data ?? []).filter((w) => w.is_active);
    },
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (!open) return;
    setNameAr(initial?.name_ar ?? "");
    setNameEn(initial?.name_en ?? "");
    setCode(initial?.code ?? "");
    setCurrency(initial?.currency_code ?? baseCurrency ?? "");
    setWarehouseId(initial?.warehouse_id ?? "");
    setIsDefault(Boolean(initial?.is_default));
    setIsActive(initial?.is_active ?? true);
    setNotes(initial?.notes ?? "");
    setMode("auto");
    setLinkedAccountId(null);
    setError(null);
  }, [open, initial, baseCurrency]);

  const saving = create.isPending || update.isPending;
  const canSubmit =
    nameAr.trim().length > 0 && (mode === "auto" || Boolean(linkedAccountId) || Boolean(initial));

  async function submit() {
    setError(null);
    try {
      if (initial) {
        await update.mutateAsync({
          id: initial.id,
          name_ar: nameAr.trim(),
          name_en: nameEn.trim() || null,
          code: code.trim().toUpperCase() || initial.code,
          currency_code: currency || null,
          warehouse_id: warehouseId || null,
          is_default: isDefault,
          is_active: isDefault ? true : isActive,
          notes: notes.trim() || null,
        });
        toast.success(isAr ? "تم حفظ الصندوق" : "Cashbox saved");
      } else {
        const result = await create.mutateAsync({
          kind: "CASH",
          nameAr,
          nameEn,
          code,
          currencyCode: currency,
          warehouseId: warehouseId || null,
          isDefault,
          notes,
          accountId: mode === "link" ? linkedAccountId : null,
        });
        toast.success(
          isAr
            ? `تم إنشاء الصندوق وربطه بالحساب ${result.account_code}`
            : `Cashbox created on account ${result.account_code}`,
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
      icon={<Banknote />}
      iconClassName="border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      title={
        initial
          ? isAr
            ? "تعديل الصندوق"
            : "Edit cashbox"
          : isAr
            ? "إضافة صندوق جديد"
            : "New cashbox"
      }
      subtitle={
        isAr
          ? "صندوق نقدية بحساب مستقل في الدليل وكشف حركات خاص"
          : "A cash till with its own ledger account and statement"
      }
      submitLabel={
        initial ? (isAr ? "حفظ التعديلات" : "Save changes") : isAr ? "إضافة الصندوق" : "Add cashbox"
      }
      footerNote={<FormError message={error} />}
    >
      <FormSection icon={<Sparkles />} title={isAr ? "البيانات الأساسية" : "Primary information"}>
        <Field label={isAr ? "اسم الصندوق" : "Cashbox name"} required>
          <IconInput
            icon={<Banknote />}
            required
            autoFocus
            value={nameAr}
            onChange={(e) => setNameAr(e.target.value)}
            maxLength={80}
            placeholder={isAr ? "مثال: صندوق الفرع، صندوق المطحنة" : "e.g. Branch till"}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={isAr ? "رمز الصندوق" : "Cashbox code"}
            hint={
              isAr
                ? "اتركه فارغًا ليُولَّد من رقم الحساب"
                : "Leave empty to derive from the account"
            }
          >
            <IconInput
              icon={<Hash />}
              mono
              dir="ltr"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={30}
              placeholder="CB-1102"
            />
          </Field>
          <Field label={isAr ? "الاسم بالإنجليزية" : "English name"}>
            <IconInput
              icon={<Type />}
              dir="ltr"
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              maxLength={80}
              placeholder="Branch till"
            />
          </Field>
        </div>
      </FormSection>

      <FormSection icon={<Settings2 />} title={isAr ? "التشغيل" : "Operation"}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={isAr ? "العملة المقترحة" : "Suggested currency"}
            hint={isAr ? "لا تمنع تسجيل حركات بعملات أخرى" : "Other currencies are still allowed"}
          >
            <CurrencySelect
              value={currency}
              onChange={setCurrency}
              showRate={false}
              className="w-full"
              triggerClassName="h-12"
              aria-label={isAr ? "عملة الصندوق" : "Cashbox currency"}
            />
          </Field>
          <Field label={isAr ? "الفرع / المستودع" : "Branch / warehouse"}>
            <div className="relative">
              <Store className="pointer-events-none absolute start-3.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
              <select
                data-form-nav
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className={`${FIELD_CLASS} appearance-none ps-11`}
              >
                <option value="">{isAr ? "عام — كل الفروع" : "General — all branches"}</option>
                {(warehouses.data ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {isAr ? w.name_ar || w.name : w.name || w.name_ar}
                  </option>
                ))}
              </select>
            </div>
          </Field>
        </div>
        <SwitchRow
          title={isAr ? "الصندوق الافتراضي" : "Default cashbox"}
          description={
            isAr
              ? "يُختار تلقائيًا في نقاط البيع والسندات النقدية"
              : "Auto-selected in POS and cash vouchers"
          }
          checked={isDefault}
          disabled={Boolean(initial?.is_default)}
          onChange={setIsDefault}
        />
        {initial ? (
          <SwitchRow
            title={isAr ? "الصندوق نشط" : "Cashbox active"}
            description={
              isAr
                ? "الصندوق الموقوف لا يظهر في شاشات الدفع"
                : "Inactive tills are hidden from payments"
            }
            checked={isDefault ? true : isActive}
            disabled={isDefault}
            onChange={setIsActive}
          />
        ) : null}
      </FormSection>

      <LedgerAccountSection
        kind="CASH"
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
          placeholder={
            isAr ? "أمين الصندوق، مكانه، حدود الاستخدام…" : "Custodian, location, limits…"
          }
        />
      </Field>
    </FormShell>
  );
}
