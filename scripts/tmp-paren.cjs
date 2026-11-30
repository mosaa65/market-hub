const fs = require("fs");
const s = fs.readFileSync(
  "supabase/migrations/20261130000001_production_read_functions.sql",
  "utf8",
);
const i = s.indexOf("CREATE OR REPLACE FUNCTION");
const j = s.indexOf("REVOKE ALL ON FUNCTION public.production_order_cost_detail");
const body = s.slice(i, j);
let depth = 0;
body.split("\n").forEach((l, n) => {
  const before = depth;
  for (const ch of l) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
  }
  if (n > 44) console.log(String(n + 1).padStart(3), `${before}->${depth}`, l.slice(0, 72));
});
console.log("FINAL", depth);
