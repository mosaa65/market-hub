import {
  barcodeLookupCandidates,
  detectLabelFormat,
  expandUpcE,
  generateInStoreEan13,
  isUrlLike,
  isValidGtin,
  judgeDecode,
  normalizeScannedCode,
  resolveBarcode,
  ScanConsensus,
  validateForFormat,
  wedgeCharFromEvent,
} from "../symbology";

let passed = 0;
function check(name: string, condition: boolean) {
  if (!condition) {
    console.error(`✗ ${name}`);
    process.exit(1);
  }
  passed += 1;
}

// GTIN validation
check("valid EAN-13", isValidGtin("4006381333931"));
check("invalid EAN-13 check digit", !isValidGtin("4006381333932"));
check("valid EAN-8", isValidGtin("96385074"));
check("valid UPC-A", isValidGtin("036000291452"));
check("rejects letters", !isValidGtin("40063813339A1"));

// Normalisation
check("arabic digits normalised", normalizeScannedCode("٤٠٠٦٣٨١٣٣٣٩٣١") === "4006381333931");
check("AIM prefix stripped", normalizeScannedCode("]E04006381333931") === "4006381333931");
check(
  "control chars stripped",
  normalizeScannedCode("\u00024006381333931\r\n") === "4006381333931",
);

// URL rejection in product mode
check("url detected", isUrlLike("https://brand.com/p/1"));
check("domain detected", isUrlLike("brand.com/x"));
check("digits are not url", !isUrlLike("4006381333931"));
check(
  "product mode rejects QR url",
  !judgeDecode("https://brand.com", "QR_CODE", "product").accept,
);
check(
  "product mode rejects QR format",
  judgeDecode("12345", "QR_CODE", "product").reason === "format",
);
check(
  "product mode rejects bad checksum",
  judgeDecode("4006381333932", "EAN_13", "product").reason === "checksum",
);
check("product mode accepts EAN", judgeDecode("4006381333931", "EAN_13", "product").accept);
check("any mode accepts url", judgeDecode("https://brand.com", "QR_CODE", "any").accept);

// Candidates
const upc = barcodeLookupCandidates("036000291452");
check("UPC-A also tries EAN-13", upc.includes("0036000291452"));
const ean = barcodeLookupCandidates("0036000291452");
check("EAN-13 with 0 tries UPC-A", ean.includes("036000291452"));
check("UPC-E expands", expandUpcE("04252614") === "042100005264");
check(
  "resolve finds stored variant",
  resolveBarcode("036000291452", (c) => c === "0036000291452") === "0036000291452",
);

// Consensus
const consensus = new ScanConsensus({ required: 2, windowMs: 900, cooldownMs: 1400 });
check("EAN accepted on first read", consensus.offer("4006381333931", "EAN_13", 0));
check("same code suppressed during cooldown", !consensus.offer("4006381333931", "EAN_13", 500));
check("same code accepted after cooldown", consensus.offer("4006381333931", "EAN_13", 2000));
check("CODE128 needs a second read", !consensus.offer("ABC-1", "CODE_128", 3000));
check("CODE128 accepted on second read", consensus.offer("ABC-1", "CODE_128", 3100));
check("different code resets", !consensus.offer("ABC-2", "CODE_128", 5000));

// Label helpers
let seed = 0;
const generated = generateInStoreEan13(() => ((seed = (seed + 0.37) % 1), seed));
check("generated is in-store prefix", generated.startsWith("20"));
check("generated is valid", isValidGtin(generated) && generated.length === 13);
check("detects EAN13", detectLabelFormat("4006381333931") === "EAN13");
check("detects CODE128 for text", detectLabelFormat("SKU-1") === "CODE128");
check("validates EAN13 checksum", !validateForFormat("4006381333932", "EAN13").ok);
check("CODE39 rejects lowercase symbols", !validateForFormat("a_b", "CODE39").ok);

// Wedge decoding under Arabic layout
check("arabic layout letter → latin", wedgeCharFromEvent({ key: "ش", code: "KeyA" }) === "a");
check(
  "shift letter → uppercase",
  wedgeCharFromEvent({ key: "ِ", code: "KeyA", shiftKey: true }) === "A",
);
check("arabic digit key → ascii", wedgeCharFromEvent({ key: "٣", code: "Digit3" }) === "3");
check("ascii passes through", wedgeCharFromEvent({ key: "7", code: "Digit7" }) === "7");
check("non printable ignored", wedgeCharFromEvent({ key: "Shift", code: "ShiftLeft" }) === null);

console.log(`Barcode symbology tests passed: ${passed}`);
