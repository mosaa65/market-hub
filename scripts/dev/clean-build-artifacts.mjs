// حذف مخرجات البناء والكاش المحلية القابلة لإعادة التوليد (كلها gitignored).
// الاستخدام: npm run clean
import { existsSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const TARGETS = [
  ".output", // vite build
  "dist", // vite build (وضع dev)
  "backend/dist", // nest build
  ".tanstack",
  ".wrangler",
  ".nitro",
  ".vinxi",
];

let removed = 0;
for (const t of TARGETS) {
  const p = join(ROOT, t);
  if (!existsSync(p)) continue;
  if (!statSync(p).isDirectory()) continue;
  rmSync(p, { recursive: true, force: true });
  console.log("removed", t);
  removed++;
}
console.log(removed ? `clean: ${removed} folder(s) removed` : "clean: nothing to remove");
