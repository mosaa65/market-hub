/**
 * Ambient type declarations for `vitest`.
 *
 * The project's own test suites (realtime domains, voucher register, …) import
 * `describe/it/expect/vi/beforeEach` from vitest and execute through `tsx`,
 * which does not type-check — but `tsc --noEmit` does, and without these
 * declarations every one of those files failed with TS2307. This declares the
 * small surface the suite actually uses.
 */
declare module "vitest" {
  export interface ViMock extends Fn {}
  interface Fn {
    (...args: unknown[]): unknown;
  }
  export const describe: {
    (name: string, fn: () => void): void;
    skip(name: string, fn: () => void): void;
    only(name: string, fn: () => void): void;
  };
  export const it: {
    (name: string, fn: () => void | Promise<void>): void;
    skip(name: string, fn: () => void | Promise<void>): void;
    only(name: string, fn: () => void | Promise<void>): void;
  };
  export const expect: (actual: unknown) => {
    toBe: (expected: unknown) => void;
    toEqual: (expected: unknown) => void;
    toBeTruthy: () => void;
    toBeFalsy: () => void;
    toBeGreaterThan: (expected: number) => void;
    toBeGreaterThanOrEqual: (expected: number) => void;
    toBeLessThan: (expected: number) => void;
    toBeLessThanOrEqual: (expected: number) => void;
    toBeCloseTo: (expected: number, precision?: number) => void;
    toContain: (expected: unknown) => void;
    toHaveBeenCalled: () => void;
    toHaveBeenCalledTimes: (n: number) => void;
    toHaveBeenCalledWith: (...args: unknown[]) => void;
    toHaveLength: (n: number) => void;
    toMatch: (expected: string | RegExp) => void;
    toMatchObject: (expected: unknown) => void;
    toThrow: (expected?: unknown) => void;
    toThrowError: (expected?: unknown) => void;
    toBeDefined: () => void;
    toBeUndefined: () => void;
    toBeNull: () => void;
    toBeInstanceOf: (expected: unknown) => void;
    resolves: { toBe: (expected: unknown) => void; toEqual: (expected: unknown) => void };
    rejects: { toBe: (expected: unknown) => void; toThrow: (expected?: unknown) => void };
    not: {
      toBe: (expected: unknown) => void;
      toEqual: (expected: unknown) => void;
      toContain: (expected: unknown) => void;
      toHaveBeenCalled: () => void;
      toHaveBeenCalledWith: (...args: unknown[]) => void;
      toThrow: (expected?: unknown) => void;
      toBeTruthy: () => void;
      toBeFalsy: () => void;
      toBeNull: () => void;
    };
    rejects2?: never;
  };
  export const vi: {
    fn: (impl?: (...args: unknown[]) => unknown) => Fn & {
      mockReturnValue(v: unknown): Fn;
      mockResolvedValue(v: unknown): Fn;
      mockImplementation(impl: (...args: unknown[]) => unknown): Fn;
    };
    spyOn: <T, K extends keyof T>(object: T, key: K) => Fn;
    clearAllMocks: () => void;
    resetAllMocks: () => void;
    restoreAllMocks: () => void;
  };
  export const beforeEach: (fn: () => void | Promise<void>) => void;
  export const afterEach: (fn: () => void | Promise<void>) => void;
  export const beforeAll: (fn: () => void | Promise<void>) => void;
  export const afterAll: (fn: () => void | Promise<void>) => void;
}
