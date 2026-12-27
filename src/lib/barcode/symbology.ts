/**
 * Barcode symbology toolkit — pure, framework-free helpers shared by the camera
 * scanner, keyboard-wedge readers, POS lookup and the label studio.
 *
 * Why this exists:
 *  - Retail packaging often carries BOTH a 1D product barcode (EAN/UPC) and a
 *    marketing QR code that points to a website. A scanner that accepts every
 *    symbology happily returns the URL. In "product" mode we only accept linear
 *    retail symbologies and reject URLs outright.
 *  - Camera decoders occasionally misread a single digit. EAN/UPC carry a check
 *    digit, so we validate it; symbologies without a reliable checksum must be
 *    read twice in a row (consensus) before they are accepted.
 *  - The same physical code may be stored as UPC-A (12) or EAN-13 (13 with a
 *    leading 0), and readers may prefix AIM identifiers (`]E0`) or type Arabic-
 *    Indic digits. Lookups therefore try every equivalent form.
 */

export type ScanMode = "product" | "any";

/** Label formats supported by the studio (JsBarcode format names). */
export type LabelFormat = "AUTO" | "EAN13" | "EAN8" | "UPC" | "CODE128" | "CODE39";

/** Linear symbologies printed on products. Names match html5-qrcode formatName. */
export const PRODUCT_SYMBOLOGIES = [
  "EAN_13",
  "EAN_8",
  "UPC_A",
  "UPC_E",
  "UPC_EAN_EXTENSION",
  "CODE_128",
  "CODE_39",
  "CODE_93",
  "ITF",
  "CODABAR",
] as const;

/** Symbologies whose check digit we validate ourselves. */
const CHECKSUMMED = new Set(["EAN_13", "EAN_8", "UPC_A", "UPC_E"]);

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC = "۰۱۲۳۴۵۶۷۸۹";

/** Converts Arabic-Indic / Persian digits to ASCII digits. */
export function toAsciiDigits(value: string): string {
  let out = "";
  for (const ch of value) {
    const a = ARABIC_INDIC.indexOf(ch);
    if (a >= 0) {
      out += String(a);
      continue;
    }
    const e = EASTERN_ARABIC.indexOf(ch);
    out += e >= 0 ? String(e) : ch;
  }
  return out;
}

/**
 * Cleans a raw scan: trims, converts digits, strips control characters and the
 * optional AIM symbology identifier some readers prepend (`]E0`, `]C1`…).
 */
export function normalizeScannedCode(raw: string): string {
  let code = toAsciiDigits(String(raw ?? ""));
  // eslint-disable-next-line no-control-regex
  code = code.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  code = code.replace(/^\][A-Za-z][0-9A-Za-z]/, "");
  return code.trim();
}

export function isUrlLike(code: string): boolean {
  return /^(https?:\/\/|www\.)/i.test(code) || /^[a-z0-9-]+\.[a-z]{2,}(\/|$)/i.test(code);
}

function isDigits(code: string): boolean {
  return /^\d+$/.test(code);
}

/** GS1 mod-10 check digit for the given payload (without the check digit). */
export function gs1CheckDigit(payload: string): number {
  let sum = 0;
  // Weights alternate 3,1 starting from the rightmost payload digit.
  for (let i = payload.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) {
    sum += Number(payload[i]) * w;
  }
  return (10 - (sum % 10)) % 10;
}

/** Validates GTIN-8 / UPC-A (12) / EAN-13 / GTIN-14 check digits. */
export function isValidGtin(code: string): boolean {
  if (!isDigits(code)) return false;
  if (![8, 12, 13, 14].includes(code.length)) return false;
  return gs1CheckDigit(code.slice(0, -1)) === Number(code[code.length - 1]);
}

/** Expands a UPC-E (8 digits incl. number system + check) to UPC-A. */
export function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const ns = code[0];
  const d = code.slice(1, 7);
  const check = code[7];
  const last = d[5];
  let body: string;
  if (last <= "2") body = `${d[0]}${d[1]}${last}0000${d[2]}${d[3]}${d[4]}`;
  else if (last === "3") body = `${d[0]}${d[1]}${d[2]}00000${d[3]}${d[4]}`;
  else if (last === "4") body = `${d[0]}${d[1]}${d[2]}${d[3]}00000${d[4]}`;
  else body = `${d[0]}${d[1]}${d[2]}${d[3]}${d[4]}0000${last}`;
  return `${ns}${body}${check}`;
}

/**
 * Every stored form that represents the same physical code, most specific
 * first. Used by lookups so a UPC-A reading still finds an EAN-13 record.
 */
export function barcodeLookupCandidates(raw: string): string[] {
  const code = normalizeScannedCode(raw);
  if (!code) return [];
  const out = [code];
  const push = (v: string | null | undefined) => {
    if (v && !out.includes(v)) out.push(v);
  };
  if (isDigits(code)) {
    if (code.length === 12) push(`0${code}`);
    if (code.length === 13 && code.startsWith("0")) push(code.slice(1));
    if (code.length === 14 && code.startsWith("0")) {
      push(code.slice(1));
      if (code.startsWith("00")) push(code.slice(2));
    }
    if (code.length === 8) {
      const upcA = expandUpcE(code);
      if (upcA && isValidGtin(upcA)) {
        push(upcA);
        push(`0${upcA}`);
      }
    }
  }
  push(code.toUpperCase());
  push(code.toLowerCase());
  return out;
}

/** Finds the first candidate accepted by `has`; returns the matched form. */
export function resolveBarcode(raw: string, has: (candidate: string) => boolean): string | null {
  for (const candidate of barcodeLookupCandidates(raw)) {
    if (has(candidate)) return candidate;
  }
  return null;
}

export interface ScanVerdict {
  accept: boolean;
  code: string;
  reason?: "empty" | "url" | "checksum" | "format" | "pending";
}

/**
 * Validates a single camera decode. Does not handle consensus; see
 * {@link ScanConsensus} for the stateful part.
 */
export function judgeDecode(
  rawCode: string,
  formatName: string | undefined,
  mode: ScanMode,
): ScanVerdict {
  const code = normalizeScannedCode(rawCode);
  if (!code) return { accept: false, code, reason: "empty" };
  if (mode === "any") return { accept: true, code };
  if (isUrlLike(code)) return { accept: false, code, reason: "url" };
  const fmt = (formatName ?? "").toUpperCase();
  if (fmt && !PRODUCT_SYMBOLOGIES.includes(fmt as (typeof PRODUCT_SYMBOLOGIES)[number])) {
    return { accept: false, code, reason: "format" };
  }
  if (CHECKSUMMED.has(fmt)) {
    const full = fmt === "UPC_E" ? expandUpcE(code) : code;
    if (!full || !isValidGtin(full)) return { accept: false, code, reason: "checksum" };
  }
  return { accept: true, code };
}

/**
 * Consensus filter for camera decodes.
 *
 * Checksummed retail codes are accepted on the first valid read. Others must be
 * read `required` times within `windowMs`. Accepted codes are then suppressed
 * for `cooldownMs` so holding the camera still does not add the item 10 times.
 */
export class ScanConsensus {
  private candidate = "";
  private hits = 0;
  private firstAt = 0;
  private lastAccepted = "";
  private lastAcceptedAt = 0;

  constructor(
    private readonly options: { required?: number; windowMs?: number; cooldownMs?: number } = {},
  ) {}

  offer(code: string, formatName: string | undefined, now = Date.now()): boolean {
    const cooldown = this.options.cooldownMs ?? 1400;
    if (code === this.lastAccepted && now - this.lastAcceptedAt < cooldown) return false;

    const trusted = CHECKSUMMED.has((formatName ?? "").toUpperCase());
    const required = trusted ? 1 : (this.options.required ?? 2);
    const windowMs = this.options.windowMs ?? 900;

    if (code !== this.candidate || now - this.firstAt > windowMs) {
      this.candidate = code;
      this.hits = 0;
      this.firstAt = now;
    }
    this.hits += 1;
    if (this.hits < required) return false;

    this.lastAccepted = code;
    this.lastAcceptedAt = now;
    this.candidate = "";
    this.hits = 0;
    return true;
  }

  reset() {
    this.candidate = "";
    this.hits = 0;
    this.lastAccepted = "";
    this.lastAcceptedAt = 0;
  }
}

/* ───────────────────────── Label generation ───────────────────────── */

/**
 * Generates an EAN-13 in the GS1 "in-store / restricted circulation" range
 * (prefix 20–29), so internally assigned codes never collide with real
 * manufacturer GTINs.
 */
export function generateInStoreEan13(random: () => number = Math.random, prefix = "20"): string {
  let body = prefix;
  while (body.length < 12) body += Math.floor(random() * 10);
  return body + gs1CheckDigit(body);
}

/** Picks the most appropriate printable symbology for a stored code. */
export function detectLabelFormat(code: string): Exclude<LabelFormat, "AUTO"> {
  const c = normalizeScannedCode(code);
  if (isDigits(c) && c.length === 13 && isValidGtin(c)) return "EAN13";
  if (isDigits(c) && c.length === 8 && isValidGtin(c)) return "EAN8";
  if (isDigits(c) && c.length === 12 && isValidGtin(c)) return "UPC";
  return "CODE128";
}

/** Whether `code` can be rendered with `format`; returns a reason when not. */
export function validateForFormat(
  code: string,
  format: Exclude<LabelFormat, "AUTO">,
): { ok: true } | { ok: false; reason: "length" | "checksum" | "charset" } {
  const c = normalizeScannedCode(code);
  if (!c) return { ok: false, reason: "length" };
  switch (format) {
    case "EAN13":
      if (!isDigits(c) || (c.length !== 13 && c.length !== 12))
        return { ok: false, reason: "length" };
      if (c.length === 13 && !isValidGtin(c)) return { ok: false, reason: "checksum" };
      return { ok: true };
    case "EAN8":
      if (!isDigits(c) || (c.length !== 8 && c.length !== 7))
        return { ok: false, reason: "length" };
      if (c.length === 8 && !isValidGtin(c)) return { ok: false, reason: "checksum" };
      return { ok: true };
    case "UPC":
      if (!isDigits(c) || (c.length !== 12 && c.length !== 11))
        return { ok: false, reason: "length" };
      if (c.length === 12 && !isValidGtin(c)) return { ok: false, reason: "checksum" };
      return { ok: true };
    case "CODE39":
      return /^[0-9A-Z\-. $/+%]+$/.test(c.toUpperCase())
        ? { ok: true }
        : { ok: false, reason: "charset" };
    default:
      // eslint-disable-next-line no-control-regex
      return /^[\x00-\x7f]+$/.test(c) ? { ok: true } : { ok: false, reason: "charset" };
  }
}

/* ───────────────────────── Keyboard-wedge decoding ───────────────────────── */

/**
 * Maps a physical key (`KeyboardEvent.code`) to the ASCII character a scanner
 * meant to send. When the OS keyboard layout is Arabic, a USB reader typing
 * "AB12" arrives as "شلا١٢"-like keys; `code` is layout-independent so we can
 * recover the original barcode.
 */
export function wedgeCharFromEvent(e: {
  key: string;
  code?: string;
  shiftKey?: boolean;
}): string | null {
  const key = e.key ?? "";
  if (key.length === 1 && key.charCodeAt(0) < 128) return key;
  const code = e.code ?? "";
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return e.shiftKey ? m[1] : m[1].toLowerCase();
  m = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (m) return m[1];
  const map: Record<string, string> = {
    Minus: "-",
    NumpadSubtract: "-",
    Period: ".",
    NumpadDecimal: ".",
    Slash: "/",
    NumpadDivide: "/",
    Space: " ",
    Equal: "=",
    NumpadAdd: "+",
    NumpadMultiply: "*",
  };
  if (map[code]) return map[code];
  if (key.length === 1) {
    const digit = toAsciiDigits(key);
    if (/^\d$/.test(digit)) return digit;
  }
  return null;
}
