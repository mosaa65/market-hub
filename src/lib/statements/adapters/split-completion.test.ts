import { describe, expect, it } from "vitest";
import {
  chunkIds,
  missingSplitParentIds,
  parentsWithoutScopedSplits,
  queryByIdChunks,
} from "./split-completion";

describe("إكمال الدفع المجزأ في كشف الوعاء", () => {
  it("يحدد فاتورة سطرها على البنك ورأسها بلا وعاء كأب ناقص", () => {
    expect(
      missingSplitParentIds(["inv-cash"], ["inv-split", "inv-split", "inv-cash", null]),
    ).toEqual(["inv-split"]);
  });

  it("يحدد المستند المجلوب الذي ليس له سطر تقسيم داخل نطاق الكشف", () => {
    expect(parentsWithoutScopedSplits(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });

  it("يقسّم المعرّفات على دفعات", () => {
    const ids = Array.from({ length: 320 }, (_, i) => `id-${i}`);
    const chunks = chunkIds(ids);
    expect(chunks.map((c) => c.length)).toEqual([150, 150, 20]);
  });

  it("يجمع نتائج الدفعات ويُرجع الخطأ إن فشلت دفعة", async () => {
    const ids = Array.from({ length: 200 }, (_, i) => `id-${i}`);
    const ok = await queryByIdChunks(ids, async (chunk) => ({ data: chunk, error: null }));
    expect(ok.data).toHaveLength(200);
    const bad = await queryByIdChunks(ids, async (chunk) =>
      chunk[0] === "id-150"
        ? { data: null, error: { message: "boom" } }
        : { data: chunk, error: null },
    );
    expect(bad.error?.message).toBe("boom");
    expect(bad.data).toEqual([]);
  });
});
