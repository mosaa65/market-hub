import assert from "node:assert/strict";
import {
  formatDocumentNumber,
  previewDocumentNumber,
  previewDocumentNumberSegments,
} from "../document-numbering";

const FIXED_DATE = new Date("2026-11-23T12:00:00Z");

// 1. Default "-" separator
assert.equal(
  formatDocumentNumber(42, {
    prefix: "INV",
    format: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    separator: "-",
    at: FIXED_DATE,
  }),
  "INV-2026-11-0042",
);

assert.equal(
  formatDocumentNumber(372, {
    prefix: "INV",
    format: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    separator: "-",
    at: new Date("2026-12-23T12:00:00Z"),
  }),
  "INV-2026-12-0372",
);

// 2. Changing separator to "/" actually changes the formatted output
assert.equal(
  formatDocumentNumber(42, {
    prefix: "INV",
    format: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    separator: "/",
    at: FIXED_DATE,
  }),
  "INV/2026/11/0042",
);

// 3. Changing separator to "_" or "."
assert.equal(
  formatDocumentNumber(7, {
    prefix: "REC",
    format: "{PREFIX}-{YYYY}-{SEQ}",
    padding: 3,
    separator: "_",
    at: FIXED_DATE,
  }),
  "REC_2026_007",
);

// 4. Empty prefix collapses leading separator cleanly
assert.equal(
  formatDocumentNumber(5, {
    prefix: "",
    format: "{PREFIX}-{YYYY}-{MM}-{SEQ}",
    padding: 4,
    separator: "/",
    at: FIXED_DATE,
  }),
  "2026/11/0005",
);

// 5. Color-coded segments always join to match previewDocumentNumber
for (const separator of ["-", "/", "_", "."]) {
  const row = {
    prefix: "PO",
    format_tokens: "{PREFIX}-{YYYY}-{MM}-{DD}-{SEQ}",
    padding: 4,
    separator,
  };
  const formatted = previewDocumentNumber(row, 19, FIXED_DATE);
  const segments = previewDocumentNumberSegments(row, 19, FIXED_DATE);
  assert.equal(
    segments.map((s) => s.value).join(""),
    formatted,
    `segments must join to match formatted output for separator ${separator}`,
  );
  assert.ok(segments.some((s) => s.kind === "prefix"));
  assert.ok(segments.some((s) => s.kind === "year"));
  assert.ok(segments.some((s) => s.kind === "month"));
  assert.ok(segments.some((s) => s.kind === "day"));
  assert.ok(segments.some((s) => s.kind === "seq"));
}

console.log("document-numbering.test.ts: ALL PASSED");
