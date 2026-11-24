import assert from "node:assert/strict";
import {
  DEFAULT_TOAST_POSITION,
  POSITION_STORAGE_KEY,
  computeStackedDuration,
  getStoredToastPosition,
  getToastSwipeDirections,
  setStoredToastPosition,
} from "../toast-sound.js";

// Minimal browser stand-ins so the storage helpers run under Node.
const store = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
g["localStorage"] = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
g["window"] = { dispatchEvent: () => true };
g["CustomEvent"] = class {
  constructor(
    public type: string,
    public init?: unknown,
  ) {}
};

// 1. Default notification position is top-right
assert.equal(DEFAULT_TOAST_POSITION, "top-right");
assert.equal(getStoredToastPosition(), "top-right");

// 2. The old (v1) stored "top-center" no longer overrides the new default
store.set("vortex_toast_position", "top-center");
assert.equal(getStoredToastPosition(), "top-right");

// 3. A user's explicit choice is respected
setStoredToastPosition("bottom-left");
assert.equal(store.get(POSITION_STORAGE_KEY), "bottom-left");
assert.equal(getStoredToastPosition(), "bottom-left");

// 4. Garbage values fall back to top-right
store.set(POSITION_STORAGE_KEY, "middle-nowhere");
assert.equal(getStoredToastPosition(), "top-right");

// 5. Stacked duration prevents buried toasts from expiring immediately while respecting explicit duration
assert.equal(computeStackedDuration(3600, 0), 3600);
assert.equal(computeStackedDuration(3600, 2), 6000);
assert.equal(computeStackedDuration(3600, 10), 8400);
assert.equal(computeStackedDuration(3600, 3, 2000), 2000);

// 6. Swipe directions match mobile and desktop placement
assert.deepEqual(getToastSwipeDirections("top-center", true), ["top", "right", "left"]);
assert.deepEqual(getToastSwipeDirections("bottom-center", true), ["bottom", "right", "left"]);
assert.deepEqual(getToastSwipeDirections("top-right", false), ["right", "top"]);
assert.deepEqual(getToastSwipeDirections("bottom-left", false), ["left", "bottom"]);

console.log("toast-position tests passed");
