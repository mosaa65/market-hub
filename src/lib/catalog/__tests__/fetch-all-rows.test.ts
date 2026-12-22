import { describe, expect, it } from "vitest";
import { fetchAllRows } from "@/lib/catalog/fetch-all-rows";

function source(total: number) {
  const calls: Array<[number, number]> = [];
  const rows = Array.from({ length: total }, (_, i) => i);
  const page = async (from: number, to: number) => {
    calls.push([from, to]);
    return { data: rows.slice(from, to + 1), error: null };
  };
  return { page, calls };
}

describe("fetchAllRows", () => {
  it("keeps a small catalog to a single request", async () => {
    const { page, calls } = source(30);
    const res = await fetchAllRows(page, 1000);
    expect(res.data).toHaveLength(30);
    expect(calls).toEqual([[0, 999]]);
  });

  it("pages past the 1000-row server limit without losing rows", async () => {
    const { page, calls } = source(2500);
    const res = await fetchAllRows(page, 1000);
    expect(res.data).toHaveLength(2500);
    expect(res.data?.[2499]).toBe(2499);
    expect(calls).toHaveLength(3);
  });

  it("returns the error of a failing page", async () => {
    const res = await fetchAllRows(async () => ({ data: null, error: { message: "denied" } }));
    expect(res).toEqual({ data: null, error: { message: "denied" } });
  });
});
