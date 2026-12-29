import { describe, expect, it } from "vitest";
import {
  normalizeRegisterRow,
  normalizeRegisterSummary,
  rawVesselId,
  registerRowEntityId,
  toRegisterRpcArgs,
} from "../register-api";

describe("treasury register api", () => {
  it("maps UI filters to RPC args, dropping empty values", () => {
    expect(
      toRegisterRpcArgs({
        vesselIds: ["a"],
        vesselTypes: [],
        currencyCodes: [" usd "],
        direction: "all",
        branchId: "all",
        search: "  ",
      }),
    ).toEqual({
      p_vessel_ids: ["a"],
      p_vessel_types: null,
      p_currency_codes: ["USD"],
      p_direction: null,
      p_source_groups: null,
      p_from: null,
      p_to: null,
      p_branch_id: null,
      p_search: null,
    });
    expect(toRegisterRpcArgs({ direction: "in", branchId: "b1", search: " x " })).toMatchObject({
      p_direction: "in",
      p_branch_id: "b1",
      p_search: "x",
    });
  });

  it("converts vessel ids both ways", () => {
    expect(rawVesselId("treasury:cashbox:123")).toBe("123");
    expect(registerRowEntityId({ vessel_type: "cashbox", vessel_id: "1" })).toBe(
      "treasury:cashbox:1",
    );
    expect(registerRowEntityId({ vessel_type: "wallet", vessel_id: "2" })).toBe(
      "treasury:account:2",
    );
  });

  it("normalizes numeric strings from PostgREST", () => {
    const row = normalizeRegisterRow({
      currency_code: "usd",
      exchange_rate: "0",
      debit: "530.5",
      credit: null,
      original_debit: "1",
    });
    expect(row.currency_code).toBe("USD");
    expect(row.exchange_rate).toBe(1);
    expect(row.debit).toBe(530.5);
    expect(row.credit).toBe(0);
    const s = normalizeRegisterSummary({
      count: "3",
      by_currency: [{ currency_code: "sar", inflow: "10" }],
    });
    expect(s.count).toBe(3);
    expect(s.by_currency[0]).toMatchObject({ currency_code: "SAR", inflow: 10, outflow: 0 });
    expect(s.by_vessel).toEqual([]);
  });
});
