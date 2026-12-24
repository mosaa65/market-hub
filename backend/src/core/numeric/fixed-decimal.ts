/**
 * حساب عشري ثابت بدقة 9 منازل (BigInt) لتقييم المخزون.
 *
 * لماذا: أعمدة القيم في القاعدة numeric(28,9) وتكاليف الوحدة numeric(24,9)، بينما
 * `Number` في JavaScript لا يحمل إلا ~15-16 رقمًا معنويًا. قيمة مثل
 * 12,345,678.123456789 تفقد منازلها الأخيرة بمجرد تحويلها إلى Number، وتتراكم
 * الفروقات مع كل حركة. هنا نحمل القيمة كعدد صحيح مضروب في 10^9، فالجمع والطرح
 * دقيقان تمامًا، والضرب والقسمة يُقرّبان مرة واحدة إلى 9 منازل (نصف بعيدًا عن الصفر).
 *
 * القيم تدخل وتخرج كنصوص numeric كما يعيدها PostgreSQL ويستقبلها، فلا تمر بـ Number.
 */

export const SCALE_DIGITS = 9;
const SCALE = 10n ** BigInt(SCALE_DIGITS);

/** قيمة عشرية بدقة 9 منازل ممثلة كعدد صحيح × 10^9. */
export type Fixed9 = bigint;

function parseDecimalString(text: string): Fixed9 {
  const s = text.trim();
  const m = /^([+-])?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) {
    throw new RangeError(`Invalid decimal value: ${text}`);
  }
  const negative = m[1] === "-";
  let digits = (m[2] || "0") + (m[3] ?? "");
  let pointPos = (m[2] || "0").length + Number(m[4] ?? 0);
  if (pointPos < 0) {
    digits = "0".repeat(-pointPos) + digits;
    pointPos = 0;
  }
  if (pointPos > digits.length) digits = digits + "0".repeat(pointPos - digits.length);
  const intPart = digits.slice(0, pointPos) || "0";
  const fracAll = digits.slice(pointPos);
  const frac = fracAll.slice(0, SCALE_DIGITS).padEnd(SCALE_DIGITS, "0");
  let units = BigInt(intPart) * SCALE + BigInt(frac);
  // تقريب نصف بعيدًا عن الصفر لما بعد المنزلة التاسعة.
  if (fracAll.length > SCALE_DIGITS && fracAll.charCodeAt(SCALE_DIGITS) >= 53 /* '5' */) {
    units += 1n;
  }
  return negative ? -units : units;
}

/** يحوّل نص numeric أو Number (أو null) إلى Fixed9. */
export function fx(value: string | number | bigint | null | undefined): Fixed9 {
  if (value === null || value === undefined || value === "") return 0n;
  if (typeof value === "bigint") return value * SCALE;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new RangeError(`Invalid decimal value: ${value}`);
    // أقصر تمثيل عشري يعيد نفس الـ double (String) ثم تقريب إلى 9 منازل.
    return parseDecimalString(String(value));
  }
  return parseDecimalString(value);
}

function divRoundHalfAway(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError("Division by zero");
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = n / d;
  if ((n % d) * 2n >= d) q += 1n;
  return negative ? -q : q;
}

export function fxMul(a: Fixed9, b: Fixed9): Fixed9 {
  return divRoundHalfAway(a * b, SCALE);
}

export function fxDiv(a: Fixed9, b: Fixed9): Fixed9 {
  return divRoundHalfAway(a * SCALE, b);
}

export function fxAbs(a: Fixed9): Fixed9 {
  return a < 0n ? -a : a;
}

/** نص numeric بدون أصفار زائدة: "43000" · "1791.666666667" · "-0.5". */
export function fxToString(a: Fixed9): string {
  const negative = a < 0n;
  const abs = negative ? -a : a;
  const int = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(SCALE_DIGITS, "0").replace(/0+$/, "");
  const body = frac ? `${int}.${frac}` : int.toString();
  return negative && abs !== 0n ? `-${body}` : body;
}

/** للواجهات التي تتوقع Number (قيود بدقة العملة، استجابات API). */
export function fxToNumber(a: Fixed9): number {
  return Number(fxToString(a));
}

/** تقريب إلى عدد منازل أقل (مثل منزلتي العملة للقيود) — نصف بعيدًا عن الصفر. */
export function fxRound(a: Fixed9, digits: number): Fixed9 {
  const drop = 10n ** BigInt(SCALE_DIGITS - digits);
  return divRoundHalfAway(a, drop) * drop;
}
