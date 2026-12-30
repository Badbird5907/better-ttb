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

  it.each(["ERIN", "SCAR"] as const)("restores %s as the home division", async faculty => {
    (await loadStore()).getState().setFaculty(faculty);
    expect((await loadStore()).getState().faculty).toBe(faculty);
  });

  it("starts on the term that fits the date", async () => {
    expect((await loadStore()).getState().term).toBe("winter");
  });

  it("keeps the faculty across reloads and upgrades existing term preferences", async () => {
    storage.set(KEY, JSON.stringify({ state: { term: "fall", searchBothTerms: true }, version: 1 }));
    const store = await loadStore();
    expect(store.getState().faculty).toBe("ARTSC");
    store.getState().setFaculty("APSC");
    expect((await loadStore()).getState()).toMatchObject({
      faculty: "APSC", term: "fall", searchBothTerms: true,
    });
  });

  it("preserves another tab's setup when a stale tab changes its term or search", async () => {
    const stale = await loadStore();
    const setup = await loadStore();
    setup.getState().setFaculty("APSC");
    setup.getState().setEngineeringYear(3);
    stale.getState().setTerm("fall");
    stale.getState().setSearchBothTerms(true);
    expect((await loadStore()).getState()).toMatchObject({
      faculty: "APSC", engineeringYear: 3, term: "fall", searchBothTerms: true,
    });
  });

  it("remembers the chosen term over the date", async () => {
    (await loadStore()).getState().setTerm("fall");

    expect((await loadStore()).getState().term).toBe("fall");
  });

  it("searches one term until both are asked for, then remembers", async () => {
    storage.set(KEY, JSON.stringify({ state: { term: "fall" }, version: 1 }));

    const first = await loadStore();
    expect(first.getState()).toMatchObject({ term: "fall", searchBothTerms: false });
    first.getState().setSearchBothTerms(true);

    expect((await loadStore()).getState()).toMatchObject({
      term: "fall",
      searchBothTerms: true,
    });
  });

  it("ignores a stored value that isn't a term", async () => {
    storage.set(KEY, JSON.stringify({ state: { term: "summer" }, version: 1 }));

    expect((await loadStore()).getState().term).toBe("winter");
  });
});
