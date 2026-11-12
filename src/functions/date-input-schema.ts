import { z } from "zod";

const pad = (value: number) => String(value).padStart(2, "0");
const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/** Normalize ISO dates and JS Date.toString() values before they reach SQL. */
export const dateInputSchema = z.preprocess(
  (value) => {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
    }
    if (typeof value !== "string") return value;

    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

    // Date.toString(): "Tue Nov 10 2026 00:00:00 GMT+0300 (...)".
    const jsDate =
      /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+([A-Za-z]{3})\s+(\d{1,2})(?:\s+(\d{4}))?\b/.exec(value);
    if (jsDate) {
      const month = MONTHS[jsDate[1].toLowerCase()];
      if (month) {
        const year = Number(jsDate[3] ?? new Date().getFullYear());
        return `${year}-${pad(month)}-${pad(Number(jsDate[2]))}`;
      }
    }
    return value;
  },
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
);
