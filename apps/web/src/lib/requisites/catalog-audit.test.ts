import { describe, expect, it } from "vitest";

import { eligibilityCases } from "./__fixtures__/eligibility-cases";
import wording from "./__fixtures__/requisite-cases.json";
import { auditCatalogue, compareReports } from "./catalog-audit";

function offering(id: string, prerequisitesText: string | null, sectionCode = "F") {
  return {
    code: "AAA300H1", id, sectionCode,
    cmCourseInfo: prerequisitesText === null ? null : { prerequisitesText, corequisitesText: "", recommendedPreparation: "" },
  };
}

describe("offline catalogue audit", () => {
  it("counts each field on the exact offering and keeps absent sources separate", () => {
    const partial = wording.find(({ course }) => course === "ANT339H1")!.text;
    const courses = [
      offering("a", "CSC108H1"), offering("b", partial, "S"),
      offering("c", "First-year calculus"), offering("d", "First-year calculus."),
      offering("e", ""), offering("f", null),
    ];
    const report = auditCatalogue(courses);
    expect(report).toEqual(auditCatalogue({ courses: courses.reverse() }));
    expect(report.summary.fields.prereq).toEqual({
      full: 1, partial: 1, unsupported: 2, noneListed: 1, missing: 1,
    });
    expect(report.summary.fields.coreq).toEqual({ full: 0, partial: 0, unsupported: 0, noneListed: 5, missing: 1 });
    expect(report.summary.commonPatterns[0]).toEqual({
      pattern: "first-year calculus", count: 2, example: "AAA300H1:F:c prereq",
    });
    expect(report.offerings["AAA300H1:S:b"]!.rules.prereq!.parsed.courseCodes).toContain("ANT208H1");
  });

  it("rejects invalid inputs and colliding keys instead of silently omitting offerings", () => {
    const course = offering("same", "");
    expect(() => auditCatalogue({})).toThrow(/Course\[\]/);
    expect(() => auditCatalogue([null])).toThrow(/index 0/);
    expect(() => auditCatalogue([course, course])).toThrow(/Duplicate offering/);
    expect(() => compareReports(auditCatalogue([]), { ...auditCatalogue([]), version: 0 })).toThrow(/version/);
  });

  it("compares wording, tree structure and actual results independently of confidence", () => {
    const first = auditCatalogue([offering("keep", "CSC108H1"), offering("remove", "")]);
    const next = auditCatalogue([offering("keep", "CSC148H1"), offering("add", "")]);
    const previous = JSON.parse(JSON.stringify(first));
    expect(compareReports(first, previous)).toEqual({ added: [], removed: [], changed: {}, regression: [] });
    const changes = compareReports(next, previous);
    expect(changes.added).toEqual(["AAA300H1:F:add"]);
    expect(changes.removed).toEqual(["AAA300H1:F:remove"]);
    expect(changes.changed["AAA300H1:F:keep"]).toEqual(expect.arrayContaining(["prereq.wording", "prereq.parse"]));

    // Simulate an engine-only change with identical input and parsed requirements.
    previous.offerings["AAA300H1:F:keep"].results.empty.status = "met";
    previous.regression["CSC309H1 engineering"].actual = "missing";
    expect(compareReports(first, previous)).toEqual({
      added: [], removed: [], changed: { "AAA300H1:F:keep": ["result.empty"] },
      regression: ["CSC309H1 engineering"],
    });
  });

  it("uses each term's actual wording for live results while keeping the fixed answers separate", () => {
    const fall = eligibilityCases.find(({ course }) => course.code === "CSC258H1")!.course;
    const winter = { ...fall, sectionCode: "S" };
    const before = auditCatalogue([fall, winter]);
    const after = auditCatalogue([fall, {
      ...winter,
      cmCourseInfo: {
        ...winter.cmCourseInfo,
        prerequisitesText: winter.cmCourseInfo!.prerequisitesText!.replaceAll("60%", "61%"),
      },
    }]);
    const changes = compareReports(after, before);
    expect(Object.keys(changes.changed)).toEqual(["CSC258H1:S:CSC258H1"]);
    expect(changes.changed["CSC258H1:S:CSC258H1"]).toContain("result.at threshold");
    expect(after.offerings["CSC258H1:S:CSC258H1"]!.results["at threshold"]!.status).toBe("missing");
    expect(before.summary.catalogueProfiles.mismatches).toEqual([]);
    expect(after.summary.catalogueProfiles.checks).toBe(2 * eligibilityCases.filter(({ course }) => course === fall).length);
    expect(after.summary.catalogueProfiles.mismatches).toContainEqual({
      offering: "CSC258H1:S:CSC258H1", profile: "at threshold", expected: ["met"], actual: "missing",
    });
    expect(after.regression["CSC258H1 at threshold"]!.actual).toBe("met");
    expect(changes.regression).toEqual([]);
  });

  it("flags original notes and faculty wording even when the parser interprets them", () => {
    const courses = [...new Set(eligibilityCases.map(({ course }) => course))];
    const report = auditCatalogue(courses);
    expect(report.bindingNotes).toContain("CSC265H1:F:CSC265H1 prereq");
    expect(report.facultyWording).toContain("CSC309H1:S:CSC309H1 prereq");
    expect(report.facultyBranches).toContain("CSC309H1:S:CSC309H1 prereq");
    expect(report.offerings["CSC309H1:S:CSC309H1"]!.rules.prereq!.facultyBranches)
      .toEqual(expect.arrayContaining(["APSC", "except APSC"]));
  });

  it("checks the fixed calendar profiles even when no corresponding course is in the input", () => {
    const report = auditCatalogue([]);
    expect(report.summary.profiles).toBe(eligibilityCases.length);
    expect(report.summary.catalogueProfiles).toMatchObject({ checks: 0, mismatches: [] });
    expect(report.summary.catalogueProfiles.absentCourses).toContain("CSC309H1");
    for (const { course, name, expected } of eligibilityCases) {
      const id = `${course.code} ${name}`;
      expect.soft(expected, id).toContain(report.regression[id]!.actual);
    }
    expect(report.summary.failed).toEqual([]);
  });
});
