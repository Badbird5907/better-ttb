import { beforeEach, describe, expect, it } from "vitest";

import { migrateDegreePlanState, useDegreePlanStore } from "./degree";

const EMPTY = { selectedPrograms: [], manualOverrides: {}, collapsedClauses: {}, collapsedPanels: [] };

describe("degree plan migration", () => {
  it("loads plans saved before requirements could be collapsed", () => {
    expect(
      migrateDegreePlanState({
        selectedPrograms: ["ASMAJ1165"],
        manualOverrides: { ASMAJ1165: ["0.1"] },
      }),
    ).toEqual({
      selectedPrograms: ["ASMAJ1165"],
      manualOverrides: { ASMAJ1165: ["0.1"] },
      collapsedClauses: {},
      collapsedPanels: [],
    });
  });

  it("keeps collapsed requirements and drops anything malformed", () => {
    expect(
      migrateDegreePlanState({
        ...EMPTY,
        collapsedClauses: {
          ASMAJ1165: ["0.1", "0.1", 3, "", null, "0.4"],
          ASMIN1333: "0.1",
          ASSPE1580: [],
        },
      }).collapsedClauses,
    ).toEqual({ ASMAJ1165: ["0.1", "0.4"] });

    expect(
      migrateDegreePlanState({ ...EMPTY, collapsedClauses: ["0.1"] })
        .collapsedClauses,
    ).toEqual({});
    expect(migrateDegreePlanState(null)).toEqual(EMPTY);
  });
});

describe("setCollapsedClauses", () => {
  beforeEach(() => useDegreePlanStore.setState(EMPTY));

  it("changes one program at a time", () => {
    const { setCollapsedClauses } = useDegreePlanStore.getState();
    setCollapsedClauses("ASMAJ1165", ["0.1"]);
    setCollapsedClauses("ASMIN1333", ["0.0", "0.2"]);
    setCollapsedClauses("ASMAJ1165", []);

    expect(useDegreePlanStore.getState().collapsedClauses).toEqual({
      ASMAJ1165: [],
      ASMIN1333: ["0.0", "0.2"],
    });
  });
});

describe("program calendar years", () => {
  beforeEach(() => useDegreePlanStore.setState(EMPTY));

  it("switches a single program in place with separate overrides and collapsed rows", () => {
    const store = useDegreePlanStore.getState();
    store.addProgram("ASMAJ1165");
    store.addProgram("ASMIN1333");
    store.toggleOverride("ASMAJ1165", "0.1");
    store.setCollapsedClauses("ASMAJ1165", ["0.1"]);
    store.setProgramYear("ASMAJ1165", "2025-26");
    store.addProgram("ASMAJ1165");
    const archived = "ASMAJ1165@2025-26";
    const saved = migrateDegreePlanState(useDegreePlanStore.getState());
    expect(saved.selectedPrograms).toEqual([archived, "ASMIN1333"]);
    expect(saved.manualOverrides[archived]).toBeUndefined();
    expect(saved.collapsedClauses[archived]).toBeUndefined();
    store.toggleOverride(archived, "0.2");
    store.setProgramYear(archived, "2026-27");
    expect(useDegreePlanStore.getState()).toMatchObject({
      selectedPrograms: ["ASMAJ1165", "ASMIN1333"],
      manualOverrides: { ASMAJ1165: ["0.1"], [archived]: ["0.2"] },
      collapsedClauses: { ASMAJ1165: ["0.1"] },
    });
  });

  it("ignores a switch finishing after removal", () => {
    const store = useDegreePlanStore.getState();
    store.addProgram("ASMAJ1165");
    store.removeProgram("ASMAJ1165");
    store.setProgramYear("ASMAJ1165", "2025-26");
    expect(useDegreePlanStore.getState().selectedPrograms).toEqual([]);
  });
});
