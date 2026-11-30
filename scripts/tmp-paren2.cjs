const fs = require("fs");
const s = fs.readFileSync(
  "supabase/migrations/20261130000001_production_read_functions.sql",
  "utf8",
);
const a = s.indexOf("CREATE OR REPLACE FUNCTION");
const b = s.indexOf("REVOKE ALL ON FUNCTION public.production_order_cost_detail");
const body = s.slice(a, b);
let d = 0;
body.split("\n").forEach((l, n) => {
  const before = d;
  for (const c of l) {
    if (c === "(") d++;
    if (c === ")") d--;
  }
  if (d !== 0) console.log(String(n + 1).padStart(3), `${before}->${d}`, l.slice(0, 76));
});
console.log("FINAL depth:", d);
