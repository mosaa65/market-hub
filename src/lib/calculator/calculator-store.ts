/**
 * calculator-store — حالة الآلة الحاسبة العائمة المشتركة في كل النظام.
 *
 * تُحفظ تفضيلات المستخدم (المقاس، الموضع، الذاكرة، شريط العمليات) محليًا في
 * المتصفح حتى تعود الآلة كما تركها. حالة الفتح نفسها لا تُحفظ: الآلة لا تظهر
 * فجأة عند فتح النظام.
 */
import { useSyncExternalStore } from "react";

export type CalculatorSize = "compact" | "standard" | "expanded";

export interface CalculatorTapeEntry {
  id: string;
  expression: string;
  result: string;
  at: number;
}

export interface CalculatorState {
  open: boolean;
  size: CalculatorSize;
  /** موضع الزاوية العلوية اليسرى بالبكسل، null = الموضع الافتراضي قرب زر الهيدر. */
  position: { x: number; y: number } | null;
  memory: string | null;
  tape: CalculatorTapeEntry[];
}

const STORAGE_KEY = "vortex.calculator.v1";
const MAX_TAPE = 40;
const SIZES: CalculatorSize[] = ["compact", "standard", "expanded"];

const DEFAULT_STATE: CalculatorState = {
  open: false,
  size: "compact",
  position: null,
  memory: null,
  tape: [],
};

function load(): CalculatorState {
  if (typeof window === "undefined") return DEFAULT_STATE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<CalculatorState>;
    return {
      open: false,
      size: SIZES.includes(parsed.size as CalculatorSize)
        ? (parsed.size as CalculatorSize)
        : "compact",
      position:
        parsed.position && Number.isFinite(parsed.position.x) && Number.isFinite(parsed.position.y)
          ? parsed.position
          : null,
      memory: typeof parsed.memory === "string" ? parsed.memory : null,
      tape: Array.isArray(parsed.tape) ? parsed.tape.slice(0, MAX_TAPE) : [],
    };
  } catch {
    return DEFAULT_STATE;
  }
}

let state: CalculatorState | null = null;
const listeners = new Set<() => void>();

function current(): CalculatorState {
  if (state === null) state = load();
  return state;
}

function persist(next: CalculatorState) {
  if (typeof window === "undefined") return;
  try {
    const { open: _open, ...rest } = next;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    // التخزين ممتلئ أو محظور (وضع التصفح الخاص) — نكمل بدون حفظ.
  }
}

function update(patch: Partial<CalculatorState>) {
  state = { ...current(), ...patch };
  persist(state);
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCalculatorState(): CalculatorState {
  return useSyncExternalStore(subscribe, current, () => DEFAULT_STATE);
}

export const calculatorActions = {
  open: () => update({ open: true }),
  close: () => update({ open: false }),
  toggle: () => update({ open: !current().open }),
  setSize: (size: CalculatorSize) => update({ size }),
  cycleSize: () => {
    const i = SIZES.indexOf(current().size);
    update({ size: SIZES[(i + 1) % SIZES.length] });
  },
  setPosition: (position: CalculatorState["position"]) => update({ position }),
  setMemory: (memory: string | null) => update({ memory }),
  pushTape: (expression: string, result: string) => {
    const entry: CalculatorTapeEntry = {
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      expression,
      result,
      at: Date.now(),
    };
    update({ tape: [entry, ...current().tape].slice(0, MAX_TAPE) });
  },
  clearTape: () => update({ tape: [] }),
};

/* ------------------------------------------------------------------ *
 * آخر حقل رقمي/نصي ركّز عليه المستخدم خارج الآلة — لزر «إدراج في الحقل».
 * ------------------------------------------------------------------ */

let lastField: HTMLInputElement | HTMLTextAreaElement | null = null;

const INSERTABLE_TYPES = new Set(["text", "number", "tel", "search", "decimal", ""]);

export function isInsertableField(
  el: Element | null,
): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.readOnly || el.disabled) return false;
  return INSERTABLE_TYPES.has((el.getAttribute("type") ?? "").toLowerCase());
}

export function rememberField(el: HTMLInputElement | HTMLTextAreaElement | null) {
  lastField = el;
}

export function getRememberedField() {
  return lastField && lastField.isConnected ? lastField : null;
}

/**
 * يكتب القيمة في الحقل بطريقة تلتقطها React (المُعيِّن الأصلي + حدث input)،
 * فتعمل مع الحقول المتحكَّم بها في النماذج والفواتير.
 */
export function insertIntoField(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.focus();
  try {
    el.select();
  } catch {
    // بعض أنواع الحقول لا تدعم التحديد.
  }
}

/** حدث عام لفتح/تبديل الآلة من أي مكان (القائمة، لوحة الأوامر...). */
export const CALCULATOR_TOGGLE_EVENT = "vortex:toggle-calculator";

/** فتح/إغلاق الآلة من أي مكون (الهيدر، القائمة، لوحة الأوامر). */
export function toggleVortexCalculator() {
  window.dispatchEvent(new Event(CALCULATOR_TOGGLE_EVENT));
}
