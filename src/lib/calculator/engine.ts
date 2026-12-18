/**
 * calculator/engine — محرك الآلة الحاسبة العائمة في Vortex ERP.
 *
 * لماذا محرك داخلي وليس مكتبة تقييم تعابير جاهزة؟
 *   • مكتبات التقييم الشائعة (expr-eval وأمثالها) عليها ثغرات تنفيذ كود منشورة،
 *     و mathjs ثقيلة جدًا لما نحتاجه (عشرات الكيلوبايتات بعد الضغط).
 *   • نحتاج قواعد نسبة مئوية بأسلوب الآلات المكتبية: 200+10% = 220.
 * الحساب نفسه يتم عبر `decimal.js-light` (خفيفة، بلا اعتماديات، وموجودة أصلًا
 * في شجرة الحزم) لتجنب أخطاء الفاصلة العائمة: 0.1 + 0.2 = 0.3 تمامًا.
 *
 * لا يوجد eval ولا new Function: التعبير يُقسم إلى رموز ثم يُحلل بمحلل
 * تنازلي (recursive descent) يقبل الأرقام والعمليات الأربع و% والأقواس فقط.
 */
import Decimal from "decimal.js-light";

Decimal.config({ precision: 34, rounding: Decimal.ROUND_HALF_UP });

export type CalcOperator = "+" | "-" | "×" | "÷";

type Token =
  | { kind: "num"; value: Decimal }
  | { kind: "op"; value: CalcOperator }
  | { kind: "pct" }
  | { kind: "lparen" }
  | { kind: "rparen" };

export class CalcError extends Error {
  constructor(public readonly code: "syntax" | "divide_by_zero" | "overflow") {
    super(code);
  }
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/** يحوّل الأرقام العربية/الفارسية والرموز البديلة إلى صيغة المحرك. */
export function normalizeExpression(input: string): string {
  let out = "";
  for (const ch of input) {
    const ar = ARABIC_DIGITS.indexOf(ch);
    const fa = PERSIAN_DIGITS.indexOf(ch);
    if (ar >= 0) out += String(ar);
    else if (fa >= 0) out += String(fa);
    else if (ch === "٫") out += ".";
    else if (ch === "٬" || ch === "," || ch === "،" || ch === " ") continue;
    else if (ch === "*" || ch === "x" || ch === "X") out += "×";
    else if (ch === "/") out += "÷";
    else if (ch === "−" || ch === "–") out += "-";
    else if (ch === "٪") out += "%";
    else out += ch;
  }
  return out;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      let j = i;
      let dots = 0;
      while (j < expr.length && ((expr[j] >= "0" && expr[j] <= "9") || expr[j] === ".")) {
        if (expr[j] === ".") dots++;
        j++;
      }
      const raw = expr.slice(i, j);
      if (dots > 1 || raw === ".") throw new CalcError("syntax");
      tokens.push({ kind: "num", value: new Decimal(raw.startsWith(".") ? `0${raw}` : raw) });
      i = j;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "×" || ch === "÷")
      tokens.push({ kind: "op", value: ch });
    else if (ch === "%") tokens.push({ kind: "pct" });
    else if (ch === "(") tokens.push({ kind: "lparen" });
    else if (ch === ")") tokens.push({ kind: "rparen" });
    else throw new CalcError("syntax");
    i++;
  }
  return tokens;
}

/**
 * قيمة العامل مع علامة النسبة: نُرجع القيمة والإشارة إلى أنها نسبة،
 * حتى يقرر المستوى الأعلى معناها (جمع/طرح على الأساس أو ضرب مباشر).
 */
type Operand = { value: Decimal; percent: boolean };

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  parse(): Decimal {
    if (this.tokens.length === 0) return new Decimal(0);
    const result = this.expression();
    if (this.pos < this.tokens.length) throw new CalcError("syntax");
    return result;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  // expression := term (("+" | "-") term)*
  private expression(): Decimal {
    const first = this.term();
    let acc = first.percent ? first.value.dividedBy(100) : first.value;
    for (;;) {
      const t = this.peek();
      if (t?.kind !== "op" || (t.value !== "+" && t.value !== "-")) return acc;
      this.pos++;
      const rhs = this.term();
      // أسلوب الآلات المكتبية: أ + ن% = أ + (أ × ن/100)
      const amount = rhs.percent ? acc.times(rhs.value).dividedBy(100) : rhs.value;
      acc = t.value === "+" ? acc.plus(amount) : acc.minus(amount);
    }
  }

  // term := factor (("×" | "÷") factor)*
  private term(): Operand {
    let acc = this.factor();
    for (;;) {
      const t = this.peek();
      if (t?.kind !== "op" || (t.value !== "×" && t.value !== "÷")) return acc;
      this.pos++;
      const lhs = acc.percent ? acc.value.dividedBy(100) : acc.value;
      const rhsOp = this.factor();
      const rhs = rhsOp.percent ? rhsOp.value.dividedBy(100) : rhsOp.value;
      if (t.value === "÷") {
        if (rhs.isZero()) throw new CalcError("divide_by_zero");
        acc = { value: lhs.dividedBy(rhs), percent: false };
      } else {
        acc = { value: lhs.times(rhs), percent: false };
      }
    }
  }

  // factor := ("-" | "+") factor | primary "%"?
  private factor(): Operand {
    const t = this.peek();
    if (t?.kind === "op" && (t.value === "-" || t.value === "+")) {
      this.pos++;
      const inner = this.factor();
      return {
        value: t.value === "-" ? inner.value.negated() : inner.value,
        percent: inner.percent,
      };
    }
    const value = this.primary();
    if (this.peek()?.kind === "pct") {
      this.pos++;
      return { value, percent: true };
    }
    return { value, percent: false };
  }

  private primary(): Decimal {
    const t = this.peek();
    if (!t) throw new CalcError("syntax");
    if (t.kind === "num") {
      this.pos++;
      return t.value;
    }
    if (t.kind === "lparen") {
      this.pos++;
      const inner = this.expression();
      // قوس غير مغلق في آخر التعبير يُغلق تلقائيًا مثل الآلات الحديثة
      if (this.peek()?.kind === "rparen") this.pos++;
      else if (this.pos < this.tokens.length) throw new CalcError("syntax");
      return inner;
    }
    throw new CalcError("syntax");
  }
}

const MAX_ABS = new Decimal("1e21");

/** يقيّم التعبير ويرجع Decimal، أو يرمي CalcError. */
export function evaluateExpression(input: string): Decimal {
  const expr = normalizeExpression(input);
  // تجاهل عامل معلّق في النهاية أثناء الكتابة: "12+" → 12
  const trimmed = expr.replace(/[+\-×÷]+$/, "");
  const result = new Parser(tokenize(trimmed)).parse();
  if (result.abs().greaterThan(MAX_ABS)) throw new CalcError("overflow");
  return result;
}

/** معاينة حية آمنة: ترجع null بدل رمي الخطأ. */
export function previewExpression(input: string): Decimal | null {
  try {
    return evaluateExpression(input);
  } catch {
    return null;
  }
}

/** تنسيق ناتج للعرض بفواصل الآلاف وأرقام لاتينية، بحد أقصى 10 خانات عشرية. */
export function formatResult(value: Decimal, maxDecimals = 10): string {
  const fixed = value.toDecimalPlaces(maxDecimals).toFixed();
  const negative = fixed.startsWith("-");
  const [intPart, fracPart] = (negative ? fixed.slice(1) : fixed).split(".");
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const out = fracPart ? `${grouped}.${fracPart}` : grouped;
  return negative && out !== "0" ? `-${out}` : out;
}

/** قيمة خام قابلة للإدراج في حقول الإدخال (بدون فواصل). */
export function rawResult(value: Decimal, maxDecimals = 10): string {
  return value.toDecimalPlaces(maxDecimals).toFixed();
}

/** تنسيق التعبير للعرض: فواصل الآلاف داخل كل رقم ومسافات حول العمليات. */
export function formatExpression(expr: string): string {
  return expr
    .replace(/\d+(?:\.\d*)?/g, (n) => {
      const [i, f] = n.split(".");
      const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return f !== undefined ? `${g}.${f}` : g;
    })
    .replace(/([+×÷])/g, " $1 ")
    .replace(/(?<=[\d%)])-/g, " − ");
}

export { Decimal };
