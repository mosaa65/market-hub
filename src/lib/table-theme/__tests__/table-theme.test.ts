import { describe, expect, it } from "vitest";
import {
  DEFAULT_TABLE_THEME,
  TABLE_THEME_BOOT_SCRIPT,
  TABLE_THEME_PRESETS,
  TABLE_THEME_STORAGE_KEY,
  matchTableThemePreset,
  parseTableTheme,
  tableThemeAttributes,
} from "../table-theme";

function runBoot(stored: string | null) {
  const attrs: Record<string, string> = {};
  const fake = {
    document: { documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v) } },
    localStorage: { getItem: (k: string) => (k === TABLE_THEME_STORAGE_KEY ? stored : null) },
  };
  new Function("document", "localStorage", TABLE_THEME_BOOT_SCRIPT)(
    fake.document,
    fake.localStorage,
  );
  return attrs;
}

describe("table theme", () => {
  it("defaults to the Vortex preset and every preset is distinct", () => {
    expect(matchTableThemePreset(DEFAULT_TABLE_THEME)).toBe("vortex");
    const keys = TABLE_THEME_PRESETS.map((p) => JSON.stringify(p.options));
    expect(new Set(keys).size).toBe(TABLE_THEME_PRESETS.length);
  });

  it("sanitises stored values and falls back per field", () => {
    const parsed = parseTableTheme(
      JSON.stringify({ header: "solid", tint: "neon", rows: 5, hoverBar: false, updatedAt: 9 }),
    )!;
    expect(parsed.header).toBe("solid");
    expect(parsed.tint).toBe(DEFAULT_TABLE_THEME.tint);
    expect(parsed.rows).toBe(DEFAULT_TABLE_THEME.rows);
    expect(parsed.hoverBar).toBe(false);
    expect(parsed.updatedAt).toBe(9);
    expect(parseTableTheme("not json")).toBeNull();
  });

  it("boot script writes the default, then the saved choice, before first paint", () => {
    expect(runBoot(null)).toEqual(tableThemeAttributes(DEFAULT_TABLE_THEME));
    const saved = runBoot(
      JSON.stringify({ header: "ink", density: "compact", hoverBar: false, sortedColumn: false }),
    );
    expect(saved["data-tbl-head"]).toBe("ink");
    expect(saved["data-tbl-density"]).toBe("compact");
    expect(saved["data-tbl-bar"]).toBe("off");
    expect(saved["data-tbl-sorted"]).toBe("off");
    expect(saved["data-tbl-rows"]).toBe(DEFAULT_TABLE_THEME.rows);
  });

  it("boot script ignores injected values", () => {
    const attrs = runBoot(JSON.stringify({ header: '"><script>' }));
    expect(attrs["data-tbl-head"]).toBe(DEFAULT_TABLE_THEME.header);
  });
});
