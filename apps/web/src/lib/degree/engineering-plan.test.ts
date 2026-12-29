import { readFileSync } from "node:fs";
import type { Course, ProgramCatalog, SectionCode } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { buildCurriculumPlan, calendarTables, curriculumYears, programElectiveCodes } from "./engineering-plan";

const catalog: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
);

function program(id: string) {
  const found = catalog.programs.find((p) => p.id === id);
  if (!found) throw new Error(`Missing program ${id}`);
  return found;
}

function course(code: string, sectionCode: SectionCode): Course {
  return { code, sectionCode, cancelInd: "", sections: [{ cancelInd: "N" }] } as Course;
}

function offerings(id: string) {
  return program(id).courseCodes.flatMap((code) => [
    course(code, "S"),
    course(code, "Y"),
    course(code, "F"),
  ]);
}

describe("Engineering curriculum plans", () => {
  it("exposes only published years, including years with no automatic choices", () => {
    for (const p of catalog.programs) {
      const expected =
        p.id === "AEENGBASC" ? [1] :
        p.id === "AEESCBASE" ? [1, 2] :
        p.type === "major" ? [3, 4] :
        p.type === "engineering" ? [1, 2, 3, 4] : [];
      expect(curriculumYears(p), p.id).toEqual(expected);
    }
    const track = program("AEENGBASC");
    const plan = buildCurriculumPlan(track, 2, offerings(track.id));
    expect(plan.pins).toEqual([]);
    expect(plan.warnings.join(" ")).toContain("Year 2");
  });

  it("uses Track One's own Fall and Winter rows and leaves substitutions unresolved", () => {
    const track = program("AEENGBASC");
    const { pins, warnings } = buildCurriculumPlan(track, 1, offerings(track.id));
    expect(pins.map((p) => [p.courseCode, p.sectionCode])).toEqual([
      ["APS100H1", "F"], ["APS111H1", "F"], ["CIV100H1", "F"], ["MAT188H1", "F"],
      ["APS105H1", "S"], ["APS112H1", "S"], ["APS191H1", "S"], ["ECE110H1", "S"],
      ["MIE100H1", "S"],
    ]);
    expect(pins.every((p) => Object.keys(p.chosen).length === 0)).toBe(true);
    expect(warnings.join(" ")).toContain("MAT186H1 or APS162H1");
    const ece = program("AECPEBASC");
    const other = buildCurriculumPlan(ece, 1, offerings(ece.id));
    expect(other.pins.map((p) => p.courseCode)).not.toContain("CIV100H1");
    expect(other.warnings.join(" ")).toContain("CIV100H1 or APS160H1");
  });

  it("does not switch terms, invent missing courses or pin cancelled offerings", () => {
    const { pins, warnings } = buildCurriculumPlan(program("AEESCBASE"), 1, [
      course("ESC101H1", "S"),
      { ...course("ESC103H1", "F"), cancelInd: "Y" },
      { ...course("ESC180H1", "F"), sections: [{ cancelInd: "Y" }] } as Course,
      course("ESC102H1", "S"),
      course("ESC102H1", "S"),
    ]);
    expect(pins).toEqual([{ courseCode: "ESC102H1", sectionCode: "S", chosen: {} }]);
    expect(warnings.join(" ")).toMatch(/CIV102H1.*ESC101H1.*Fall.*ESC103H1.*ESC180H1/);
  });

  it("uses row sessions even for annual seminars, zero credits and unlabelled terms", () => {
    const plan = (id: string, year: number) =>
      buildCurriculumPlan(program(id), year, offerings(id)).pins.map(
        (p) => `${p.courseCode}:${p.sectionCode}`,
      );
    expect(plan("AEESCBASEA", 3).filter((p) => p.startsWith("ESC301"))).toEqual(["ESC301H1:Y"]);
    expect(plan("AECIVBASC", 3)).toContain("CIV382Y1:Y");
    expect(plan("AECHEBASC", 4)).toEqual(["CHE430Y1:F", "CHE403H1:S"]);
    expect(plan("AEESCBASEJ", 4)).toEqual(["ESC470H1:F", "ESC499Y1:Y", "MIE515H1:F"]);
    expect(plan("AEESCBASEL", 4)).toEqual(["ESC499Y1:Y", "MIE429H1:F", "MIE451H1:F"]);
  });

  it.each(["AEELEBASC", "AECPEBASC"])("keeps %s upper-year timing and capstone open", (id) => {
    for (const year of [3, 4]) {
      const { pins, warnings } = buildCurriculumPlan(program(id), year, [
        course("ECE472H1", "F"),
        course("ECE496Y1", "Y"),
      ]);
      expect(pins).toEqual([]);
      expect(warnings.join(" ")).toContain("ECE472H1");
      if (year === 4) expect(warnings.join(" ")).toContain("capstone");
    }
  });

  it("keeps old-curriculum rows, unavailable courses and cross-table choices manual", () => {
    const old = buildCurriculumPlan(program("AEMECBASC"), 4, offerings("AEMECBASC"));
    expect(old.pins).toEqual([]);
    expect(old.warnings.join(" ")).toContain("old curriculum");
    const materials = program("AEMMSBASC");
    const third = buildCurriculumPlan(materials, 3, offerings(materials.id));
    expect(third.pins.map((p) => p.courseCode)).not.toContain("MSE318H1");
    expect(third.warnings.join(" ")).toContain("not offered");
    const fourth = buildCurriculumPlan(materials, 4, offerings(materials.id));
    expect(fourth.pins.map((p) => p.courseCode)).toEqual(["MSE415H1", "MSE498Y1", "MSE490H1"]);
    expect(fourth.warnings.join(" ")).toContain("MSE401H1, MSE543H1");
    expect(fourth.warnings).toContain("Fall · Two Technical Electives, or MSE491Y1 in place of both");
  });
});

describe("Engineering elective discovery", () => {
  it("uses the listed suffix for an abbreviated former course code", () => {
    const bio = program("AEMINBIO");
    const rows = calendarTables(bio).flatMap((table) => table.rows);
    expect(rows.find((row) => row.code === "MIE434H1")).toMatchObject({
      former: ["MIE343H1"], credits: 0.5, session: "F",
    });
    expect(programElectiveCodes(bio).has("MIE343H1")).toBe(false);
  });

  it.each(["AECPEBASC", "AEELEBASC"])("reads %s kernel, technical and math/science groups", (id) => {
    const options = programElectiveCodes(program(id));
    for (const code of ["ECE314H1", "ECE344H1", "ECE421H1", "CSC384H1", "PHY365H1"]) {
      expect(options.has(code), code).toBe(true);
    }
    for (const code of ["ECE472H1", "ECE496Y1", "APS490Y1", "MAT186H1", "APS162H1"]) {
      expect(options.has(code), code).toBe(false);
    }
  });

  it.each([
    ["AECERNUC", "AER507H1", "CHE566H1"],
    ["AEMINAIEN", "CSC311H1", "APS360H1"],
    ["AECHEBASC", "APS330H1", "CHE353H1"],
    ["AECIVBASC", "CIV577H1", "CME259H1"],
    ["AEINDBASC", "MIE345H1", "MIE490Y1"],
    ["AELMEBASC", "MIN511H1", "MIN400H1"],
    ["AEMECBASC", "AER525H1", "MIE491Y1"],
    ["AEMMSBASC", "MSE343H1", "MSE498Y1"],
    ["AEESCBASEA", "AER407H1", "CHE374H1"],
    ["AEESCBASEF", "RSM434H1", "RSM412H1"],
    ["AEESCBASEJ", "CHE333H1", "CHE469H1"],
    ["AEESCBASEL", "CSC401H1", "ECE421H1"],
    ["AEESCBASEP", "PHY407H1", "APM346H1"],
    ["AEESCBASER", "ECE419H1", "ECE355H1"],
    ["AEESCBASET", "CSB450H1", "BME428H1"],
    ["AEESCBASEV", "CIV536H1", "CIV454H1"],
    ["AEESCBASEZ", "APS360H1", "CSC384H1"],
  ])("identifies a listed option in %s and excludes core or incidental codes", (id, yes, no) => {
    const options = programElectiveCodes(program(id));
    expect(options.has(yes)).toBe(true);
    expect(options.has(no)).toBe(false);
  });

  it("does not fabricate choices for Track One or the EngSci foundation", () => {
    expect(programElectiveCodes(program("AEENGBASC")).size).toBe(0);
    expect(programElectiveCodes(program("AEESCBASE")).size).toBe(0);
  });
});
