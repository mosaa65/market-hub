// Scan source files for React hooks used as bare identifiers without importing them.
// Catches runtime ReferenceErrors like `useRef is not defined` at build time.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const HOOKS = [
  "useRef",
  "useState",
  "useEffect",
  "useMemo",
  "useCallback",
  "useLayoutEffect",
  "useInsertionEffect",
  "useReducer",
  "useContext",
  "useId",
  "useTransition",
  "useDeferredValue",
  "useOptimistic",
  "useSyncExternalStore",
];

const roots = process.argv.slice(2);
const targets = roots.length ? roots : ["src"];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if ([".ts", ".tsx", ".js", ".jsx"].includes(extname(full))) out.push(full);
  }
  return out;
}

const problems = [];

for (const root of targets) {
  for (const file of walk(root)) {
    const code = readFileSync(file, "utf8");
    const imported = new Set();

    // Collect names from `import ... from "react"` statements.
    const importRe = /import\s+([^;]*?)\s+from\s+["']react["']/g;
    let hasReactNamespace = false;
    let m;
    while ((m = importRe.exec(code))) {
      const spec = m[1] ?? "";
      if (/\*\s+as\s+React\b/.test(spec) || /^React(?:\s*,|$)/.test(spec.trim())) {
        hasReactNamespace = true;
      }
      const braces = spec.match(/\{([\s\S]*?)\}/);
      if (braces) {
        for (const part of braces[1].split(",")) {
          const name = part
            .split(/\s+as\s+/)
            .pop()
            ?.trim();
          if (name) imported.add(name);
        }
      }
      const def = spec
        .replace(/\{[\s\S]*?\}/, "")
        .replace(/,/g, " ")
        .trim();
      if (def && !def.startsWith("*")) imported.add(def);
    }

    if (!hasReactNamespace) {
      const reactRuntimeRe =
        /\bReact\.(use[A-Z]\w*|createElement|forwardRef|memo|Fragment|lazy|Suspense|startTransition|createContext|Children|cloneElement|isValidElement)\b/g;
      const runtimeMatch = reactRuntimeRe.exec(code);
      if (runtimeMatch) {
        const lineNo = code.slice(0, runtimeMatch.index).split("\n").length;
        problems.push(
          `${file}:${lineNo}  ${runtimeMatch[0]} is used at runtime without importing React from "react"`,
        );
      }
    }

    for (const hook of HOOKS) {
      if (imported.has(hook)) continue;
      // `React.useRef(…)` / `hooks.useRef(…)` is fine only when the namespace is imported.
      const memberRe = new RegExp(`[\\w$]+\\.${hook}\\s*\\(`);
      if (memberRe.test(code)) continue;
      // Only call position counts. TypeScript generics (`useState<T>`) are
      // type-only and never evaluate the identifier at runtime.
      const callRe = new RegExp(`(?<![.\\w$])${hook}\\s*\\(`);
      const call = callRe.exec(code);
      if (!call) continue;
      const lineNo = code.slice(0, call.index).split("\n").length;
      problems.push(`${file}:${lineNo}  ${hook} is called but never imported from "react"`);
    }
  }
}

if (problems.length) {
  console.error("React hook import check failed:\n" + problems.join("\n"));
  process.exit(1);
}
console.log("React hook import check: OK");
