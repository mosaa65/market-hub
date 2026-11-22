/**
 * useOpeningEntry — منطق شاشات إنشاء القيد الافتتاحي (المسودة، الحفظ، الخادم).
 *
 * الشاشات الثلاث كانت ستكرر نفس الكود حرفياً: حالة مسودة، تاريخ، ملاحظات،
 * حفظ/ترحيل، وتحميل مسودة للتعديل. المنطق هنا مرة واحدة، وكل شاشة تبقى
 * مسؤولة عن العرض فقط.
 *
 * التعديل (`?edit=<id>`) متاح من سجل القيود: يُحمَّل المستند ثم تُعرض بنوده
 * في الشاشة المناسبة لتصنيفه، ويُحدَّث عبر `updateOpeningDocument` بدل إنشاء
 * مستند جديد — فالمسودة الواحدة تبقى مسودة واحدة.
 */
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  createOpeningDocument,
  fetchOpeningLines,
  postOpeningDocument,
  updateOpeningDocument,
  type OpeningLineDraft,
} from "@/lib/opening-balances";
import { useOpeningDraftTotals } from "./use-draft-totals";
import { todayKey } from "@/lib/time/business-date";

export function useOpeningEntry(editDocumentId?: string) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<OpeningLineDraft[]>([]);
  const [effectiveDate, setEffectiveDate] = useState(todayKey());
  const [notes, setNotes] = useState("");
  const [editingId, setEditingId] = useState<string | null>(editDocumentId ?? null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // تحميل المسودة المطلوب تعديلها مرة واحدة عند الدخول.
  useEffect(() => {
    if (!editDocumentId || editingId !== editDocumentId) return;
    let cancelled = false;
    void (async () => {
      try {
        const lines = await fetchOpeningLines(editDocumentId);
        if (cancelled) return;
        setDraft(
          lines.map((line) => ({
            section: line.section,
            side: line.side,
            description: line.description,
            amount: Number(line.amount),
            product_id: line.product_id,
            warehouse_id: line.warehouse_id,
            quantity: line.quantity ? Number(line.quantity) : null,
            unit_cost: line.unit_cost ? Number(line.unit_cost) : null,
            customer_id: line.customer_id,
            supplier_id: line.supplier_id,
            cashbox_id: line.cashbox_id,
            bank_account_id: line.bank_account_id,
            ref_type: line.ref_type,
            ref_id: line.ref_id,
            ledger_account_code: line.ledger_account_code,
          })),
        );
        setNotice("تم تحميل المسودة للتعديل — الحفظ سيحدّثها");
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "تعذّر تحميل المسودة للتعديل");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editDocumentId, editingId]);

  const { totals, autoCapital } = useOpeningDraftTotals(draft);

  const save = useMutation({
    mutationFn: async (postImmediate: boolean) => {
      if (draft.length === 0) throw new Error("أضف بنداً واحداً على الأقل قبل الحفظ");
      const payload = { effectiveDate, lines: draft, notes: notes || null };
      // الموازنة برأس المال تُضاف في الخادم داخل المعاملة نفسها.
      const documentId = editingId
        ? await updateOpeningDocument({ documentId: editingId, ...payload })
        : await createOpeningDocument(payload);
      if (postImmediate) await postOpeningDocument(documentId);
      return documentId;
    },
    onSuccess: (_, postImmediate) => {
      setError(null);
      setNotice(
        postImmediate
          ? "تم حفظ القيد وترحيله إلى دفتر الأستاذ — القيد متوازن برأس المال (حـ/ 3111)"
          : "تم حفظ القيد كمسودة متوازنة — يمكن ترحيله من السجل",
      );
      setDraft([]);
      setNotes("");
      setEditingId(null);
      void qc.invalidateQueries({ queryKey: ["opening"] });
    },
    onError: (cause: Error) => {
      setNotice(null);
      setError(cause.message);
    },
  });

  return {
    draft,
    setDraft,
    effectiveDate,
    setEffectiveDate,
    notes,
    setNotes,
    editingId,
    error,
    notice,
    setError,
    setNotice,
    totals,
    autoCapital,
    save,
    addLine: (line: OpeningLineDraft) => {
      setDraft((current) => [...current, line]);
      setError(null);
      setNotice(null);
    },
    removeLine: (index: number) =>
      setDraft((current) => current.filter((_, position) => position !== index)),
    removeAllLines: () => setDraft([]),
  };
}
