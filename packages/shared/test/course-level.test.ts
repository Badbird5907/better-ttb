import { describe, expect, it } from "vitest";

import { courseLevel } from "../src";

describe("courseLevel", () => {
  it("reads graduate codes as 1000 and up", () => {
    expect(courseLevel("CDP1000H")).toBe(1000);
    expect(courseLevel("CDP2000H")).toBe(2000);
  });

  it("reads the level of undergraduate codes at each campus", () => {
    expect(courseLevel("CSC373H1")).toBe(300);
    expect(courseLevel("ANT410H5")).toBe(400);
    expect(courseLevel("CSCC24H3")).toBe(300);
    expect(courseLevel("ENG100")).toBe(100);
    expect(courseLevel("CSC")).toBeNull();
  });
});
