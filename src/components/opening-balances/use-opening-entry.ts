/**
 * useOpeningEntry — منطق إنشاء وتعديل وترحيل القيد الافتتاحي الموحّد.
 *
 * يدعم إضافة البنود وتعديلها في الصف مباشرة (`updateLine`)، إعادة الترتيب (`moveLine`)،
 * وتحميل بيانات المسودة بالكامل عند التعديل (`?edit=<id>`).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  adjustPostedOpeningDocument,
  createOpeningDocument,
  fetchOpeningDocumentById,
  fetchOpeningLines,
  postOpeningDocument,
  updateOpeningDocument,
  isOpeningReversalDoc,
  type OpeningLineDraft,
  type OpeningStatus,
} from "@/lib/opening-balances";
import { todayKey } from "@/lib/time/business-date";
import { useOpeningDraftTotals } from "./use-draft-totals";
import {
  hydrateTreasuryLine,
  isTreasuryVesselLine,
  recomputeTreasuryLine,
  stripNonTreasuryCurrency,
} from "@/lib/opening-balances/treasury-lines";

export interface OpeningGridDraftLine extends OpeningLineDraft {
  lineKey: string;
}

let openingLineSeq = 0;
export function nextOpeningLineKey(): string {
  openingLineSeq += 1;
  return `ob-line-${Date.now()}-${openingLineSeq}`;
}

export function useOpeningEntry(editDocumentId?: string, baseCurrency?: string | null) {
  const baseCurrencyRef = useRef(baseCurrency ?? null);
  baseCurrencyRef.current = baseCurrency ?? null;
  const qc = useQueryClient();
  const [draft, setDraft] = useState<OpeningGridDraftLine[]>([]);
  const [effectiveDate, setEffectiveDate] = useState(todayKey);
  const [notes, setNotes] = useState("");
  const [editingId, setEditingId] = useState<string | null>(editDocumentId ?? null);
  const [editDocumentNumber, setEditDocumentNumber] = useState<string | null>(null);
  /** حالة المستند المحمَّل للتعديل: المسودة تُحدَّث مباشرة، والمرحّل بقيد تسوية بالفرق. */
  const [editStatus, setEditStatus] = useState<OpeningStatus | null>(null);
  const [adjustReason, setAdjustReason] = useState("");
  const [editLoading, setEditLoading] = useState(Boolean(editDocumentId));
  const [editHydrated, setEditHydrated] = useState(!editDocumentId);
  const [editLoadError, setEditLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setEditingId(editDocumentId ?? null);
    if (!editDocumentId) {
      setEditDocumentNumber(null);
      setEditStatus(null);
      setEditLoading(false);
      setEditHydrated(true);
      setEditLoadError(null);
      return;
    }

    let cancelled = false;
    setEditLoading(true);
    setEditHydrated(false);
    setEditLoadError(null);

    void (async () => {
      try {
        const [doc, lines] = await Promise.all([
          fetchOpeningDocumentById(editDocumentId),
          fetchOpeningLines(editDocumentId),
        ]);
        if (cancelled) return;
        if (!doc) {
          throw new Error("المستند الافتتاحي المطلوب غير موجود");
        }
        if (doc.status === "REVERSED") {
          throw new Error("هذا القيد معكوس ولا يمكن تعديله");
        }
        if (isOpeningReversalDoc(doc)) {
          throw new Error("مستند العكس لا يُعدَّل — عدّل القيد الأصلي أو أنشئ قيداً جديداً");
        }
        setEditDocumentNumber(doc.document_number);
        setEditStatus(doc.status);
        setEffectiveDate(doc.effective_date || todayKey());
        setNotes(doc.notes ?? "");
        // السطر التلقائي لرأس المال (3111) المولد آلياً لا يُكرر داخل الشبكة إن كان غير مدخل يدوياً،
        // لكن إذا كانت المسودة تحتوي سطراً مضافاً غير تلقائي أو سطر 3111 فقط نتركه فقط إذا لم تكن هناك بنود أخرى.
        const filteredLines = lines.filter(
          (line) =>
            !(
              line.section === "CAPITAL" &&
              line.ledger_account_code === "3111" &&
              line.description === "رأس المال الموازن للقيد الافتتاحي" &&
              lines.some((other) => other.section !== "CAPITAL")
            ),
        );
        setDraft(
          filteredLines.map((line) =>
            hydrateTreasuryLine(
              {
                lineKey: nextOpeningLineKey(),
                section: line.section,
                side: line.side,
                description: line.description,
                amount: Number(line.amount),
                product_id: line.product_id,
                warehouse_id: line.warehouse_id,
                quantity: line.quantity != null ? Number(line.quantity) : null,
                unit_cost: line.unit_cost != null ? Number(line.unit_cost) : null,
                customer_id: line.customer_id,
                supplier_id: line.supplier_id,
                cashbox_id: line.cashbox_id,
                bank_account_id: line.bank_account_id,
                ref_type: line.ref_type,
                ref_id: line.ref_id,
                ledger_account_code: line.ledger_account_code,
                currency_code: line.currency_code ?? null,
                exchange_rate: line.exchange_rate != null ? Number(line.exchange_rate) : null,
                original_amount: line.original_amount != null ? Number(line.original_amount) : null,
              },
              baseCurrencyRef.current,
            ),
          ),
        );
        setEditHydrated(true);
      } catch (cause) {
        if (!cancelled) {
          const msg = cause instanceof Error ? cause.message : "تعذّر تحميل المسودة للتعديل";
          setEditLoadError(msg);
          setError(msg);
        }
      } finally {
        if (!cancelled) setEditLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [editDocumentId]);

  const { totals, autoCapital } = useOpeningDraftTotals(draft);

  const save = useMutation({
    mutationFn: async (postImmediate: boolean) => {
      if (draft.length === 0) throw new Error("أضف بنداً واحداً على الأقل قبل الحفظ");
      const cleanLines: OpeningLineDraft[] = draft.map(({ lineKey: _key, ...rest }) =>
        stripNonTreasuryCurrency(recomputeTreasuryLine(rest, baseCurrencyRef.current)),
      );
      const payload = {
        effectiveDate,
        lines: cleanLines,
        notes: notes.trim() ? notes.trim() : null,
      };
      if (editingId && editStatus === "POSTED") {
        const reason = adjustReason.trim();
        if (!reason) throw new Error("اكتب سبب تعديل القيد المرحّل قبل الاعتماد");
        await adjustPostedOpeningDocument({
          documentId: editingId,
          lines: cleanLines,
          notes: payload.notes,
          reason,
        });
        return {
          documentId: editingId,
          documentNumber: editDocumentNumber,
          postImmediate: true,
          adjusted: true,
          totalBalanced: Math.max(totals.debit, totals.credit),
          lineCount: draft.length,
        };
      }
      const documentId = editingId
        ? await updateOpeningDocument({ documentId: editingId, ...payload })
        : await createOpeningDocument(payload);
      if (postImmediate) await postOpeningDocument(documentId);
      const docSummary = await fetchOpeningDocumentById(documentId).catch(() => null);
      return {
        documentId,
        documentNumber: docSummary?.document_number ?? editDocumentNumber ?? null,
        postImmediate,
        adjusted: false,
        totalBalanced: Math.max(totals.debit, totals.credit),
        lineCount: draft.length,
      };
    },
    onSuccess: ({ postImmediate, adjusted }) => {
      setError(null);
      setAdjustReason("");
      setEditStatus(null);
      setNotice(
        adjusted
          ? "تم اعتماد التعديل وترحيل الفرق بقيد تسوية — القيد الأصلي محفوظ في سجل المراجعات"
          : postImmediate
            ? "تم حفظ القيد وترحيله إلى دفتر الأستاذ — القيد متوازن برأس المال (حـ/ 3111)"
            : "تم حفظ القيد كمسودة متوازنة — يمكن ترحيله من السجل",
      );
      setDraft([]);
      setNotes("");
      setEditingId(null);
      setEditDocumentNumber(null);
      void qc.invalidateQueries({ queryKey: ["opening"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["customers"] });
      void qc.invalidateQueries({ queryKey: ["suppliers"] });
      void qc.invalidateQueries({ queryKey: ["cashboxes"] });
      void qc.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (cause: Error) => {
      setNotice(null);
      setError(cause.message);
    },
  });

  const addLine = useCallback((line: OpeningLineDraft, existingKey?: string) => {
    const key = existingKey || nextOpeningLineKey();
    const prepared = isTreasuryVesselLine(line)
      ? recomputeTreasuryLine(line, baseCurrencyRef.current)
      : line;
    setDraft((current) => [...current, { ...prepared, lineKey: key }]);
    setError(null);
    setNotice(null);
    return key;
  }, []);

  const updateLine = useCallback((index: number, patch: Partial<OpeningGridDraftLine>) => {
    setDraft((current) =>
      current.map((line, i) => {
        if (i !== index) return line;
        const merged = { ...line, ...patch };
        if (merged.section === "STOCK") {
          const qty = Number(merged.quantity) || 0;
          const unitCost = Number(merged.unit_cost) || 0;
          if ("quantity" in patch || "unit_cost" in patch) {
            merged.amount = Math.round(qty * unitCost * 100) / 100;
          }
        }
        if (isTreasuryVesselLine(merged)) {
          // E7: المبلغ المُدخل بعملة السطر؛ amount هو المعادل بالأساسية.
          if ("amount" in patch && !("original_amount" in patch)) {
            merged.original_amount = patch.amount ?? 0;
          }
          return recomputeTreasuryLine(merged, baseCurrencyRef.current);
        }
        return merged;
      }),
    );
    setError(null);
  }, []);

  const removeLine = useCallback((index: number) => {
    setDraft((current) => current.filter((_, position) => position !== index));
  }, []);

  const moveLine = useCallback((index: number, direction: -1 | 1) => {
    setDraft((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  }, []);

  const removeAllLines = useCallback(() => setDraft([]), []);

  return {
    draft,
    setDraft,
    effectiveDate,
    setEffectiveDate,
    notes,
    setNotes,
    editingId,
    editDocumentNumber,
    editStatus,
    isPostedEdit: Boolean(editingId) && editStatus === "POSTED",
    adjustReason,
    setAdjustReason,
    editLoading,
    editHydrated,
    editLoadError,
    error,
    notice,
    setError,
    setNotice,
    totals,
    autoCapital,
    save,
    addLine,
    updateLine,
    removeLine,
    moveLine,
    removeAllLines,
  };
}
