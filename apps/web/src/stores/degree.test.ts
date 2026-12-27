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
