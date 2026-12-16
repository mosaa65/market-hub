/**
 * مشغّل اختبارات المشروع ذات نمط `tsx` (سكربتات assert مستقلة).
 *
 * أغلب اختبارات هذا المستودع ليست ملفات vitest، بل سكربتات تشغّل نفسها
 * وتُرجع رمز خروج != 0 عند الفشل. هذا الملف يكتشف كل `*.test.ts(x)` التي
 * لا تستورد `vitest`، ويشغّلها واحدًا واحدًا، ويطبع ملخصًا ويفشل إن فشل أيّها.
 *
 * التشغيل: npm run test:scripts
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === ".git") continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const all = walk(join(ROOT, "src"));
const scripts = all.filter((file) => !/from\s+["']vitest["']/.test(readFileSync(file, "utf8")));

let passed = 0;
const failed = [];

for (const file of scripts) {
  const rel = relative(ROOT, file);
  try {
    execFileSync(process.execPath, [join(ROOT, "node_modules/tsx/dist/cli.mjs"), file], {
      stdio: "pipe",
      cwd: ROOT,
      env: process.env,
    });
    passed++;
  } catch (error) {
    failed.push(rel);
    process.stdout.write(`\n✗ ${rel}\n`);
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    const tail = String(output).split("\n").slice(-12).join("\n");
    if (tail.trim()) process.stdout.write(tail + "\n");
  }
}

process.stdout.write(`\n===== scripts: ${passed} passed, ${failed.length} failed\n`);
if (failed.length) {
  process.stdout.write(`failed:\n${failed.map((f) => ` - ${f}`).join("\n")}\n`);
  process.exit(1);
}
