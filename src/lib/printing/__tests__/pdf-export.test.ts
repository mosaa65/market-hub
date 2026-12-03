import assert from "node:assert/strict";
import { getPaperWidthPx, sanitizePdfFilename } from "../pdf-export";
import { PRINT_PAPERS } from "../paper";

console.log("Running pdf-export tests...");

// Test getPaperWidthPx
assert.equal(getPaperWidthPx("a4", "portrait"), 794, "A4 portrait width should be 794px");
assert.equal(getPaperWidthPx("a4", "landscape"), 1123, "A4 landscape width should be 1123px");
assert.equal(getPaperWidthPx("a5", "portrait"), 560, "A5 portrait width should be 560px");
assert.equal(getPaperWidthPx("a5", "landscape"), 794, "A5 landscape width should be 794px");
assert.equal(getPaperWidthPx("thermal-80"), 302, "Thermal-80 width should be 302px");
assert.equal(getPaperWidthPx("thermal-58"), 220, "Thermal-58 width should be 220px");

// Test sanitizePdfFilename
assert.equal(sanitizePdfFilename("فاتورة_INV-1001"), "فاتورة_INV-1001.pdf");
assert.equal(sanitizePdfFilename("فاتورة_INV-1001.pdf"), "فاتورة_INV-1001.pdf");
assert.equal(sanitizePdfFilename(""), "document.pdf");
assert.equal(sanitizePdfFilename("   "), "document.pdf");
assert.equal(sanitizePdfFilename("invoice / #1002 * draft"), "invoice_1002_draft.pdf");
assert.equal(sanitizePdfFilename(undefined, "سند_قبض"), "سند_قبض.pdf");

// Test PRINT_PAPERS definitions compatibility
assert.ok(PRINT_PAPERS["a4"], "A4 paper definition must exist");
assert.ok(PRINT_PAPERS["a5"], "A5 paper definition must exist");
assert.ok(PRINT_PAPERS["thermal-80"], "thermal-80 paper definition must exist");
assert.ok(PRINT_PAPERS["thermal-58"], "thermal-58 paper definition must exist");

console.log("All pdf-export tests passed successfully!");
