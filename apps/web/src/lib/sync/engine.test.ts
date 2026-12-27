import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it } from "vitest";

import type { SyncRecord } from "@/lib/sync/device";
import { syncLibrary, type Cloud, type Device } from "@/lib/sync/engine";
import { EMPTY_LIBRARY, normalizeLibrary, type Library } from "@/lib/sync/library";
import { readLibrary, writeLibrary } from "@/server/library";
import { createLocalD1 } from "@/server/local-d1";
import { createPlan, pinCourse, type Plan } from "@/stores/plan";

const MIGRATIONS = fileURLToPath(new URL("../../../migrations-accounts", import.meta.url));

function plan(id: string, name: string, ...codes: string[]): Plan {
  return codes.reduce((next, code) => pinCourse(next, code, "F"), createPlan(name, undefined, id));
}

class Browser implements Device {
  library: Library;
  record: SyncRecord | null = null;

  constructor(...plans: Plan[]) {
    this.library = { ...EMPTY_LIBRARY, plans };
  }

  readLibrary = () => normalizeLibrary(structuredClone(this.library));
  writeLibrary = (library: Library) => {
    this.library = structuredClone(library);
  };
  readRecord = () => this.record && structuredClone(this.record);
  writeRecord = (record: SyncRecord) => {
    this.record = structuredClone(record);
  };

  get names() {
    return this.library.plans.map(({ name }) => name);
  }

  add(next: Plan) {
    this.library = { ...this.library, plans: [...this.library.plans, next] };
  }

  remove(id: string) {
    this.library = { ...this.library, plans: this.library.plans.filter((entry) => entry.id !== id) };
  }
}

describe("syncLibrary", () => {
  let cloud: Cloud;
  let writes: number;

  beforeEach(async () => {
    const db = createLocalD1(":memory:", MIGRATIONS);

    for (const id of ["evan", "sam"]) {
      await db
        .prepare(`INSERT INTO "user" VALUES (?1, '', ?2, 1, NULL, '', '')`)
        .bind(id, `${id}@example.com`)
        .run();
    }

    writes = 0;
    cloud = {
      read: (userId, rev) => readLibrary(db, userId, rev),
      write: async (userId, rev, library) => {
        writes += 1;
        const { saved, library: stored } = await writeLibrary(db, userId, { rev, data: { ...library } });

        return { ...stored, saved };
      },
    };
  });

  it("merges each browser's plans into the account as it signs in", async () => {
    const laptop = new Browser(plan("initial-plan", "Plan 1", "CSC207H1"));
    const phone = new Browser(plan("initial-plan", "Plan 1", "MAT224H1"));
    const library = new Browser(createPlan("Plan 1", undefined, "initial-plan"));

    await syncLibrary("evan", laptop, cloud);
    await syncLibrary("evan", phone, cloud);
    await syncLibrary("evan", library, cloud);
    await syncLibrary("evan", laptop, cloud);

    expect(phone.names).toEqual(["Plan 1", "Plan 1 (2)"]);
    expect(laptop.library).toEqual(phone.library);
    expect(library.library).toEqual(phone.library);
  });

  it("writes once per change and not at all without one", async () => {
    const laptop = new Browser(plan("a", "Good", "CSC207H1"));

    await syncLibrary("evan", laptop, cloud);
    expect(writes).toBe(1);

    await syncLibrary("evan", laptop, cloud);
    expect(writes).toBe(1);

    laptop.add(plan("b", "Backup"));
    await syncLibrary("evan", laptop, cloud);
    expect(writes).toBe(2);
  });

  it("combines edits two devices made at the same time", async () => {
    const laptop = new Browser(plan("a", "Good", "CSC207H1"), plan("b", "Old", "PSY100H1"));
    const phone = new Browser();

    await syncLibrary("evan", laptop, cloud);
    await syncLibrary("evan", phone, cloud);
    laptop.add(plan("c", "From laptop", "MAT224H1"));
    phone.add(plan("d", "From phone", "STA247H1"));
    phone.remove("b");

    await Promise.all([syncLibrary("evan", laptop, cloud), syncLibrary("evan", phone, cloud)]);
    await Promise.all([syncLibrary("evan", laptop, cloud), syncLibrary("evan", phone, cloud)]);

    expect([...laptop.names].sort()).toEqual(["From laptop", "From phone", "Good"]);
    expect(phone.library).toEqual(laptop.library);
  });

  it("keeps an edit made while a save was on its way", async () => {
    const laptop = new Browser(plan("a", "Good", "CSC207H1"));
    const slow: Cloud = {
      ...cloud,
      write: async (...args) => {
        const result = await cloud.write(...args);

        if (writes === 1) {
          laptop.add(plan("b", "Mid-save"));
        }
        return result;
      },
    };

    await syncLibrary("evan", laptop, slow);

    expect(laptop.names).toEqual(["Good", "Mid-save"]);
    expect(laptop.record?.base.plans).toHaveLength(2);
  });

  it("recovers when a save worked but the response was lost", async () => {
    const laptop = new Browser(plan("a", "Good", "CSC207H1"));
    const flaky: Cloud = {
      ...cloud,
      write: async (...args) => {
        await cloud.write(...args);
        throw new Error("connection lost");
      },
    };

    await expect(syncLibrary("evan", laptop, flaky)).rejects.toThrow("connection lost");
    await syncLibrary("evan", laptop, cloud);

    expect(laptop.names).toEqual(["Good"]);
    expect(laptop.record?.rev).toBe(1);
  });

  it("doesn't carry one account's plans into another", async () => {
    const shared = new Browser(plan("a", "Evan's", "CSC207H1"));

    await syncLibrary("evan", shared, cloud);
    shared.add(plan("b", "Never synced", "MAT224H1"));
    await syncLibrary("sam", shared, cloud);

    expect(shared.names).toEqual(["Never synced"]);

    const laptop = new Browser();
    await syncLibrary("evan", laptop, cloud);
    expect(laptop.names).toEqual(["Evan's"]);
  });
});
