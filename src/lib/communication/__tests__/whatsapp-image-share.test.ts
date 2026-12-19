import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildWhatsAppDesktopChatUrl,
  buildWhatsAppWebChatUrl,
  shareUnifiedDocumentImageToWhatsApp,
} from "../whatsapp-image-share";
import {
  computeSafePngScale,
  getPaperWidthPx,
  resolvePngRenderSource,
  sanitizePngFilename,
  type PngExportResult,
} from "@/lib/printing";

function makeDummyPng(filename = "invoice_INV-1.png"): PngExportResult {
  const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
  const file = new File([blob], filename, { type: "image/png" });
  return {
    blob,
    file,
    filename,
    widthPx: 906,
    heightPx: 1400,
  };
}

interface MockBrowserState {
  clickedHrefs: string[];
  openedUrls: Array<{ url: string; target?: string; features?: string }>;
  clipboardWrites: unknown[];
  nativeSharePayloads: unknown[];
  downloadClicks: Array<{ href: string; download: string }>;
  triggerBlurOnAnchorClick?: boolean;
  blockPopup?: boolean;
  clipboardShouldThrow?: boolean;
  nativeShareShouldAbort?: boolean;
}

function withMockBrowser<T>(state: MockBrowserState, fn: () => Promise<T>): Promise<T> {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevNavigator = (globalThis as Record<string, unknown>).navigator;
  const prevClipboardItem = (globalThis as Record<string, unknown>).ClipboardItem;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;

  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const addListener = (event: string, cb: (...args: unknown[]) => void) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(cb);
  };
  const removeListener = (event: string, cb: (...args: unknown[]) => void) => {
    listeners.get(event)?.delete(cb);
  };
  const emit = (event: string) => {
    for (const cb of [...(listeners.get(event) ?? [])]) {
      cb();
    }
  };

  const mockWindow = {
    addEventListener: addListener,
    removeEventListener: removeListener,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    focus: () => undefined,
    open: (url: string, target?: string, features?: string) => {
      state.openedUrls.push({ url, target, features });
      return state.blockPopup ? null : { closed: false };
    },
  };

  const mockDocument = {
    visibilityState: "visible",
    addEventListener: addListener,
    removeEventListener: removeListener,
    body: {
      appendChild: () => undefined,
      removeChild: () => undefined,
    },
    createElement: (tag: string) => {
      if (tag === "a") {
        const el = {
          href: "",
          download: "",
          style: {} as Record<string, string>,
          setAttribute: () => undefined,
          click: () => {
            if (el.download) {
              state.downloadClicks.push({ href: el.href, download: el.download });
            } else if (el.href) {
              state.clickedHrefs.push(el.href);
              if (state.triggerBlurOnAnchorClick) {
                emit("blur");
              }
            }
          },
        };
        return el;
      }
      return { style: {}, setAttribute: () => undefined };
    },
  };

  class MockClipboardItem {
    items: Record<string, unknown>;
    constructor(items: Record<string, unknown>) {
      this.items = items;
    }
  }

  const mockNavigator = {
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
    clipboard: {
      write: async (data: unknown[]) => {
        if (state.clipboardShouldThrow) {
          throw new Error("Clipboard denied");
        }
        // Resolve any Promise entries like Chromium ClipboardItem does
        for (const item of data as MockClipboardItem[]) {
          for (const v of Object.values(item.items)) {
            if (v instanceof Promise) await v;
          }
        }
        state.clipboardWrites.push(data);
      },
    },
    canShare: (payload?: { files?: File[] }) => Boolean(payload?.files?.length),
    share: async (payload: unknown) => {
      if (state.nativeShareShouldAbort) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      state.nativeSharePayloads.push(payload);
    },
  };

  const prevSetTimeout = globalThis.setTimeout;
  const activeTimeouts = new Set<ReturnType<typeof setTimeout>>();
  const trackedSetTimeout = ((
    cb: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    const id = prevSetTimeout(
      (...cbArgs: unknown[]) => {
        activeTimeouts.delete(id);
        cb(...cbArgs);
      },
      ms,
      ...args,
    );
    activeTimeouts.add(id);
    return id;
  }) as typeof setTimeout;

  (globalThis as Record<string, unknown>).window = mockWindow;
  (globalThis as Record<string, unknown>).document = mockDocument;
  globalThis.setTimeout = trackedSetTimeout;
  Object.defineProperty(globalThis, "navigator", {
    value: mockNavigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).ClipboardItem = MockClipboardItem;
  URL.createObjectURL = () => "blob:mock-png";
  URL.revokeObjectURL = () => undefined;

  return fn().finally(() => {
    for (const id of activeTimeouts) {
      globalThis.clearTimeout(id);
    }
    activeTimeouts.clear();
    globalThis.setTimeout = prevSetTimeout;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    Object.defineProperty(globalThis, "navigator", {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).ClipboardItem = prevClipboardItem;
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  });
}

describe("WhatsApp Image-Only URL Builders", () => {
  it("builds Desktop whatsapp:// URI with normalized phone and NO text parameter", () => {
    assert.equal(buildWhatsAppDesktopChatUrl("0771234567"), "whatsapp://send?phone=967771234567");
    assert.equal(buildWhatsAppDesktopChatUrl("٠٧٧١٢٣٤٥٦٧"), "whatsapp://send?phone=967771234567");
    assert.equal(
      buildWhatsAppDesktopChatUrl("+966501234567"),
      "whatsapp://send?phone=966501234567",
    );
    assert.equal(buildWhatsAppDesktopChatUrl(""), null);
    assert.equal(buildWhatsAppDesktopChatUrl("123"), null);

    const desktopUrl = buildWhatsAppDesktopChatUrl("771234567");
    assert.ok(desktopUrl && !desktopUrl.includes("text="));
  });

  it("builds Web URL without text parameter", () => {
    assert.equal(
      buildWhatsAppWebChatUrl("0771234567"),
      "https://web.whatsapp.com/send?phone=967771234567",
    );
    assert.equal(
      buildWhatsAppWebChatUrl("0771234567", undefined, true),
      "https://wa.me/967771234567",
    );
    assert.equal(buildWhatsAppWebChatUrl(null), null);

    const webUrl = buildWhatsAppWebChatUrl("0771234567");
    assert.ok(webUrl && !webUrl.includes("text="));
  });
});

describe("Unified PNG Render Source & Scaling", () => {
  it("sanitizes filenames cleanly to .png", () => {
    assert.equal(
      sanitizePngFilename("فاتورة مبيعات INV-2026-001"),
      "فاتورة_مبيعات_INV-2026-001.png",
    );
    assert.equal(sanitizePngFilename("receipt.pdf"), "receipt.png");
    assert.equal(sanitizePngFilename("   "), "document.png");
  });

  it("computes crisp high-DPI scale for thermal and page profiles with safe cap", () => {
    // الحراري الضيق يُكبَّر أكثر (حتى 4x) ليبقى واضحاً بعد ضغط واتساب.
    assert.equal(computeSafePngScale({ widthPx: 302, heightPx: 800, isThermal: true }), 4);
    // A4 يستهدف عرض ~1600px.
    const a4 = computeSafePngScale({ widthPx: 794, heightPx: 1123, isThermal: false });
    assert.ok(a4 >= 2 && a4 <= 2.05);
    // إيصال طويل جداً: لا يتجاوز حدود اللوحة (ضلع 16000 ومساحة 16 مليون بكسل).
    const longScale = computeSafePngScale({ widthPx: 302, heightPx: 5000, isThermal: true });
    assert.ok(5000 * longScale <= 16000);
    assert.ok(302 * 5000 * longScale * longScale <= 16_000_000);
    assert.equal(getPaperWidthPx("thermal-80"), 302);
    assert.equal(getPaperWidthPx("thermal-58"), 220);
  });

  it("renders standalone unified HTML directly from PrintRequest and strips script/onload", () => {
    const resolved = resolvePngRenderSource({
      request: {
        doc: {
          docType: "customer_invoice",
          title: "فاتورة مبيعات",
          number: "INV-99",
          date: "2026-12-15",
          partyName: "أحمد",
          partyPhone: "0771234567",
          total: 5000,
          currency: "ر.ي",
          lines: [{ product: "دقيق", qty: 2, price: 2500, total: 5000 }],
        },
        documentType: "customer_invoice",
        paperId: "thermal-80",
        templateId: "thermal-milling",
        rtl: true,
      },
    });

    assert.equal(resolved.paperId, "thermal-80");
    assert.equal(resolved.filename, "فاتورة_مبيعات_INV-99.png");
    assert.ok(resolved.html.includes("INV-99"));
    assert.ok(!resolved.html.includes("onload="));
    assert.ok(!resolved.html.includes("<script"));
  });
});

describe("WhatsApp Image-Only Share Orchestrator", () => {
  it("fails fast without rendering PNG when phone is missing or invalid", async () => {
    let pngCalled = false;
    const missing = await shareUnifiedDocumentImageToWhatsApp({
      recipientPhone: "",
      png: () => {
        pngCalled = true;
        return Promise.resolve(makeDummyPng());
      },
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.status, "missing_phone");
    assert.equal(pngCalled, false);

    const invalid = await shareUnifiedDocumentImageToWhatsApp({
      recipientPhone: "123",
      png: () => {
        pngCalled = true;
        return Promise.resolve(makeDummyPng());
      },
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.status, "invalid_phone");
    assert.equal(pngCalled, false);
  });

  it("supports extensible native desktop bridge hook", async () => {
    let bridgedPhone = "";
    const result = await shareUnifiedDocumentImageToWhatsApp({
      recipientPhone: "0771234567",
      png: makeDummyPng("INV-55.png"),
      desktopBridge: {
        isAvailable: async () => true,
        openChatWithImage: async ({ phoneDigits, pngBlob }) => {
          bridgedPhone = phoneDigits;
          return pngBlob.type === "image/png";
        },
      },
    });

    assert.equal(result.ok, true);
    assert.equal(result.status, "shared_via_bridge");
    assert.equal(bridgedPhone, "967771234567");
  });

  it("shares PNG file only (NO text) via Web Share API on mobile", async () => {
    const state: MockBrowserState = {
      clickedHrefs: [],
      openedUrls: [],
      clipboardWrites: [],
      nativeSharePayloads: [],
      downloadClicks: [],
    };

    const result = await withMockBrowser(state, () =>
      shareUnifiedDocumentImageToWhatsApp({
        recipientPhone: "0771234567",
        png: makeDummyPng("INV-10.png"),
        forcePlatform: "mobile",
      }),
    );

    assert.equal(result.ok, true);
    assert.equal(result.status, "shared_native");
    assert.equal(state.nativeSharePayloads.length, 1);
    const payload = state.nativeSharePayloads[0] as Record<string, unknown>;
    assert.ok(Array.isArray(payload.files) && payload.files.length === 1);
    assert.equal(payload.text, undefined);
    assert.equal(payload.title, undefined);
  });

  it("copies ONLY PNG to clipboard and prefers WhatsApp Desktop on Windows when blur occurs", async () => {
    const state: MockBrowserState = {
      clickedHrefs: [],
      openedUrls: [],
      clipboardWrites: [],
      nativeSharePayloads: [],
      downloadClicks: [],
      triggerBlurOnAnchorClick: true,
    };

    const result = await withMockBrowser(state, () =>
      shareUnifiedDocumentImageToWhatsApp({
        recipientPhone: "0771234567",
        png: () => Promise.resolve(makeDummyPng("INV-22.png")),
        forcePlatform: "desktop",
        desktopProbeTimeoutMs: 50,
      }),
    );

    assert.equal(result.ok, true);
    assert.equal(result.status, "opened_desktop_clipboard");
    assert.equal(result.clipboardCopied, true);
    assert.equal(state.clipboardWrites.length, 1);
    const clipEntry = (state.clipboardWrites[0] as Array<{ items: Record<string, unknown> }>)[0];
    assert.deepEqual(Object.keys(clipEntry.items), ["image/png"]);
    assert.deepEqual(state.clickedHrefs, ["whatsapp://send?phone=967771234567"]);
    assert.equal(state.openedUrls.length, 0);
  });

  it("falls back cleanly to WhatsApp Web without text when Desktop is unavailable", async () => {
    const state: MockBrowserState = {
      clickedHrefs: [],
      openedUrls: [],
      clipboardWrites: [],
      nativeSharePayloads: [],
      downloadClicks: [],
      triggerBlurOnAnchorClick: false,
    };

    const result = await withMockBrowser(state, () =>
      shareUnifiedDocumentImageToWhatsApp({
        recipientPhone: "+967 77 123 4567",
        png: makeDummyPng("INV-23.png"),
        forcePlatform: "desktop",
        desktopProbeTimeoutMs: 30,
      }),
    );

    assert.equal(result.ok, true);
    assert.equal(result.status, "opened_web_clipboard");
    assert.equal(state.clickedHrefs[0], "whatsapp://send?phone=967771234567");
    assert.equal(state.openedUrls[0]?.url, "https://web.whatsapp.com/send?phone=967771234567");
    assert.ok(!state.openedUrls[0]!.url.includes("text="));
  });

  it("falls back to PNG download + reports popup_blocked cleanly when clipboard & popup fail", async () => {
    const state: MockBrowserState = {
      clickedHrefs: [],
      openedUrls: [],
      clipboardWrites: [],
      nativeSharePayloads: [],
      downloadClicks: [],
      clipboardShouldThrow: true,
      blockPopup: true,
    };

    const result = await withMockBrowser(state, () =>
      shareUnifiedDocumentImageToWhatsApp({
        recipientPhone: "771234567",
        png: makeDummyPng("INV-24.png"),
        forcePlatform: "desktop",
        desktopProbeTimeoutMs: 30,
      }),
    );

    assert.equal(result.ok, true);
    assert.equal(result.status, "popup_blocked");
    assert.equal(result.clipboardCopied, false);
    assert.equal(result.downloadedFallback, true);
    assert.equal(result.popupBlocked, true);
    assert.equal(state.downloadClicks[0]?.download, "INV-24.png");
    assert.equal(result.webUrl, "https://web.whatsapp.com/send?phone=967771234567");
  });
});

describe("LuxuryPrintPreviewModal Contract", () => {
  it("routes desktop and mobile Share buttons to handleImageShare while keeping existing actions intact", () => {
    const modalPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "..",
      "components",
      "luxury-print-preview-modal.tsx",
    );
    const source = readFileSync(modalPath, "utf8");

    assert.ok(source.includes("exportUnifiedDocumentToPng"));
    assert.ok(source.includes("shareUnifiedDocumentImageToWhatsApp"));
    assert.equal((source.match(/onClick=\{handleImageShare\}/g) ?? []).length, 2);
    assert.ok(source.includes("onClick={handlePdfDownload}"));
    assert.ok(source.includes("onClick={handleWhatsAppShare}"));
    assert.ok(source.includes("onClick={handleSmsShare}"));
    assert.ok(source.includes("onClick={handlePrint}"));
  });
});
