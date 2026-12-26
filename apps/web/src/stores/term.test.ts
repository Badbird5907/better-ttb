import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const KEY = "better-ttb:term:v1";
const storage = new Map<string, string>();

async function loadStore() {
  vi.resetModules();
  return (await import("./term")).useTermStore;
}

describe("useTermStore", () => {
  beforeEach(() => {
    storage.clear();
    vi.useFakeTimers({ now: new Date("2026-12-26T12:00:00Z") });
    vi.stubGlobal("localStorage", {
      getItem: (name: string) => storage.get(name) ?? null,
      setItem: (name: string, value: string) => void storage.set(name, value),
      removeItem: (name: string) => void storage.delete(name),
    });
    vi.stubGlobal("window", { localStorage: globalThis.localStorage });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("starts on the term that fits the date", async () => {
    expect((await loadStore()).getState().term).toBe("winter");
  });

  it("remembers the chosen term over the date", async () => {
    (await loadStore()).getState().setTerm("fall");

    expect((await loadStore()).getState().term).toBe("fall");
  });

  it("ignores a stored value that isn't a term", async () => {
    storage.set(KEY, JSON.stringify({ state: { term: "summer" }, version: 1 }));

    expect((await loadStore()).getState().term).toBe("winter");
  });
});
