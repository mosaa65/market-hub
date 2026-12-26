/**
 * تعديل مستند أرصدة افتتاحية مرحّل بقيد تسوية بالفرق.
 *
 * المستند المرحّل لا يُحذف أثره ولا يُعاد ترحيله؛ بل يُقارن البنود القديمة بالبنود
 * المعدّلة ويُرحَّل الفرق فقط:
 *   - قيد يومية واحد (`opening_balance_adjustment`) بصافي الفرق لكل حساب/عملة.
 *   - حركة دفتر عميل/مورد بصافي فرق كل طرف.
 *   - حركات مخزون للأصناف التي تغيّرت كميتها أو تكلفتها، تخرج بتكلفتها الأصلية
 *     وتدخل بالقيمة الجديدة الدقيقة، فيبقى رصيد المخزون مطابقاً لحسابه في الأستاذ.
 *
 * كل الدوال هنا نقية (بلا قاعدة بيانات) حتى تُختبر مباشرة؛ الخدمة تطبّق نتائجها
 * داخل معاملة واحدة.
 */

export interface OpeningLineLike {
  section: string;
  side: string;
  amount: number | string;
  description?: string | null;
  product_id?: string | null;
  warehouse_id?: string | null;
  quantity?: number | string | null;
  unit_cost?: number | string | null;
  customer_id?: string | null;
  supplier_id?: string | null;
  ledger_account_code?: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
}

export interface OpeningJournalLine {
  account_code: string;
  debit?: number;
  credit?: number;
  memo?: string | null;
  currency_code?: string;
  exchange_rate?: number;
  original_debit?: number;
  original_credit?: number;
}

const toCents = (v: unknown) => Math.round((Number(v) || 0) * 100);
const fromCents = (c: number) => c / 100;

const FALLBACK_ACCOUNTS: Record<string, string> = {
  CASH: "1101",
  BANK: "1111",
  ASSET: "1411",
  LIABILITY: "2111",
  CAPITAL: "3111",
};

/**
 * نفس خريطة الحسابات التي يستخدمها ترحيل الرصيد الافتتاحي
 * (`StockService.postOpeningBalance`). أي تغيير هناك يجب أن ينعكس هنا.
 */
export function openingJournalLines(
  lines: OpeningLineLike[],
  stockAccountFor: (line: OpeningLineLike) => string,
): OpeningJournalLine[] {
  return lines.map((l) => {
    const amt = fromCents(toCents(l.amount));
    const desc = l.description ?? "";
    if (l.section === "STOCK") {
      return { account_code: l.ledger_account_code || stockAccountFor(l), debit: amt, memo: desc };
    }
    if (l.section === "RECEIVABLE") {
      return l.side === "DEBIT"
        ? { account_code: l.ledger_account_code || "1211", debit: amt, memo: desc }
        : { account_code: "2121", credit: amt, memo: desc };
    }
    if (l.section === "PAYABLE") {
      return l.side === "CREDIT"
        ? { account_code: l.ledger_account_code || "2111", credit: amt, memo: desc }
        : { account_code: "1132", debit: amt, memo: desc };
    }
    const account = l.ledger_account_code || FALLBACK_ACCOUNTS[l.section];
    if (!account) throw new Error(`No ledger account mapping for section ${l.section}`);
    const currency = l.currency_code ?? null;
    const rate = Number(l.exchange_rate ?? 1) || 1;
    const original =
      l.original_amount != null && l.original_amount !== ""
        ? Number(l.original_amount)
        : currency
          ? amt / rate
          : undefined;
    const fx = currency ? { currency_code: currency, exchange_rate: rate } : {};
    return l.side === "DEBIT"
      ? {
          account_code: account,
          debit: amt,
          memo: desc,
          ...fx,
          ...(currency ? { original_debit: original } : {}),
        }
      : {
          account_code: account,
          credit: amt,
          memo: desc,
          ...fx,
          ...(currency ? { original_credit: original } : {}),
        };
  });
}

/**
 * صافي الفرق بين قيدين متوازنين: لكل (حساب، عملة، سعر) يُحسب
 * (مدين − دائن) الجديد ناقص القديم. الناتج متوازن دائماً لأن الطرفين متوازنان.
 */
export function netJournalDifference(
  oldLines: OpeningJournalLine[],
  newLines: OpeningJournalLine[],
  memo: string,
): OpeningJournalLine[] {
  const buckets = new Map<
    string,
    { account: string; currency?: string; rate?: number; base: number; original: number }
  >();
  const add = (l: OpeningJournalLine, sign: 1 | -1) => {
    const key = `${l.account_code}|${l.currency_code ?? ""}|${l.currency_code ? l.exchange_rate : ""}`;
    const b = buckets.get(key) ?? {
      account: l.account_code,
      currency: l.currency_code,
      rate: l.exchange_rate,
      base: 0,
      original: 0,
    };
    b.base += sign * (toCents(l.debit) - toCents(l.credit));
    if (l.currency_code) {
      b.original += sign * (toCents(l.original_debit) - toCents(l.original_credit));
    }
    buckets.set(key, b);
  };
  oldLines.forEach((l) => add(l, -1));
  newLines.forEach((l) => add(l, 1));

  const out: OpeningJournalLine[] = [];
  for (const b of buckets.values()) {
    if (b.base === 0) continue;
    const amount = fromCents(Math.abs(b.base));
    const fx = b.currency ? { currency_code: b.currency, exchange_rate: b.rate } : {};
    const original = b.currency ? fromCents(Math.abs(b.original)) : undefined;
    out.push(
      b.base > 0
        ? {
            account_code: b.account,
            debit: amount,
            memo,
            ...fx,
            ...(b.currency ? { original_debit: original } : {}),
          }
        : {
            account_code: b.account,
            credit: amount,
            memo,
            ...fx,
            ...(b.currency ? { original_credit: original } : {}),
          },
    );
  }
  return out;
}

/** صافي (مدين − دائن) بالهللات لكل عميل أو مورد: الجديد ناقص القديم. */
export function partyDeltas(
  oldLines: OpeningLineLike[],
  newLines: OpeningLineLike[],
  section: "RECEIVABLE" | "PAYABLE",
): Map<string, number> {
  const idOf = (l: OpeningLineLike) => (section === "RECEIVABLE" ? l.customer_id : l.supplier_id);
  const deltas = new Map<string, number>();
  const add = (l: OpeningLineLike, sign: 1 | -1) => {
    if (l.section !== section) return;
    const id = idOf(l);
    if (!id) return;
    const signed = l.side === "DEBIT" ? toCents(l.amount) : -toCents(l.amount);
    deltas.set(id, (deltas.get(id) ?? 0) + sign * signed);
  };
  oldLines.forEach((l) => add(l, -1));
  newLines.forEach((l) => add(l, 1));
  for (const [id, cents] of deltas) if (cents === 0) deltas.delete(id);
  return deltas;
}

export interface StockMove {
  productId: string;
  warehouseId: string;
  /** reversal = إخراج بالتكلفة الأصلية، post = إدخال بالقيمة الجديدة. */
  kind: "reversal" | "post";
  signedQty: number;
  unitCost: number;
  exactValue?: number;
}

const qty3 = (v: unknown) => Math.round((Number(v) || 0) * 1000);

/**
 * خطة حركات المخزون لكل (صنف، مستودع) تغيّر:
 *  - نفس تكلفة الوحدة: تُرحَّل فروق الكمية فقط.
 *  - تكلفة مختلفة: تُخرج الكمية القديمة بتكلفتها الأصلية ثم تُدخل الجديدة بقيمتها.
 */
export function planStockMoves(
  oldLines: OpeningLineLike[],
  newLines: OpeningLineLike[],
): StockMove[] {
  const groups = new Map<
    string,
    {
      productId: string;
      warehouseId: string;
      oldQ: number;
      oldV: number;
      newQ: number;
      newV: number;
    }
  >();
  const add = (l: OpeningLineLike, isNew: boolean) => {
    if (l.section !== "STOCK" || !l.product_id || !l.warehouse_id) return;
    const key = `${l.product_id}|${l.warehouse_id}`;
    const g = groups.get(key) ?? {
      productId: l.product_id,
      warehouseId: l.warehouse_id,
      oldQ: 0,
      oldV: 0,
      newQ: 0,
      newV: 0,
    };
    if (isNew) {
      g.newQ += qty3(l.quantity);
      g.newV += toCents(l.amount);
    } else {
      g.oldQ += qty3(l.quantity);
      g.oldV += toCents(l.amount);
    }
    groups.set(key, g);
  };
  oldLines.forEach((l) => add(l, false));
  newLines.forEach((l) => add(l, true));

  const moves: StockMove[] = [];
  for (const g of groups.values()) {
    if (g.oldQ === g.newQ && g.oldV === g.newV) continue;
    const oldCost = g.oldQ > 0 ? g.oldV / 100 / (g.oldQ / 1000) : 0;
    const newCost = g.newQ > 0 ? g.newV / 100 / (g.newQ / 1000) : 0;
    const sameCost = g.oldQ > 0 && g.newQ > 0 && Math.abs(oldCost - newCost) < 1e-6;
    if (sameCost && g.newQ !== g.oldQ) {
      const dq = (g.newQ - g.oldQ) / 1000;
      moves.push(
        dq > 0
          ? {
              productId: g.productId,
              warehouseId: g.warehouseId,
              kind: "post",
              signedQty: dq,
              unitCost: newCost,
              exactValue: (g.newV - g.oldV) / 100,
            }
          : {
              productId: g.productId,
              warehouseId: g.warehouseId,
              kind: "reversal",
              signedQty: dq,
              unitCost: oldCost,
            },
      );
      continue;
    }
    if (g.oldQ > 0) {
      moves.push({
        productId: g.productId,
        warehouseId: g.warehouseId,
        kind: "reversal",
        signedQty: -g.oldQ / 1000,
        unitCost: oldCost,
      });
    }
    if (g.newQ > 0) {
      moves.push({
        productId: g.productId,
        warehouseId: g.warehouseId,
        kind: "post",
        signedQty: g.newQ / 1000,
        unitCost: newCost,
        exactValue: g.newV / 100,
      });
    }
  }
  // الإخراج أولاً ثم الإدخال حتى لا يدخل المتوسط بطبقة مؤقتة.
  return moves.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "reversal" ? -1 : 1));
}
