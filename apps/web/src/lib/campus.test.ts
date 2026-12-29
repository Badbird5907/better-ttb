import { describe, expect, it } from "vitest";
import { csc108Course } from "@/server/__fixtures__/ttb-pageable-csc108";
import { matchAcornTimetable } from "./acorn-import";
import { BUILDING_INDEX } from "./buildings";
import { scopeBuildings } from "./campus";
import { campusProgress } from "./degree/campus-credits";
import { createCourseSearch, DEFAULT_SEARCH_FILTERS, getCourseLevel, searchCourses } from "./search";
import { lookupWalkSeconds } from "./walk-matrix";
import { parseRequisite } from "./requisites/parse";

const offering = (code: string, division: string, buildingCode: string) => {
  const course = structuredClone(csc108Course);
  course.id = course.code = code;
  course.faculty.code = division;
  course.sectionCode = "F";
  course.sections[0]!.meetingTimes[0]!.building.buildingCode = buildingCode;
  course.breadths = [
    { org: { code: "ERIN" }, breadthTypes: [{ code: "Sci" }] },
    { org: { code: "SCAR" }, breadthTypes: [{ code: "Quant" }] },
  ];
  return course;
};
const utm = offering("CSC108H5", "ERIN", "MN");
const utsc = offering("CSCA08H3", "SCAR", "SW");
const sg = offering("CSC108H1", "ARTSC", "MN");

describe("three-campus catalog", () => {
  it("browses the home division and searches across campuses by code", () => {
    const index = createCourseSearch([sg, utm, utsc]);
    const filters = { ...DEFAULT_SEARCH_FILTERS, faculty: "ERIN" as const };
    expect(searchCourses(index, "", filters)).toEqual([utm]);
    expect(searchCourses(index, "CSCA08H3", filters)[0]).toBe(utsc);
    expect(searchCourses(index, "", { ...filters, breadthCodes: ["Quant"] })).toHaveLength(3);
    expect(getCourseLevel(utsc)).toBe("100");
    expect(getCourseLevel({ ...utsc, code: "BIOD53H3" })).toBe("400");
    expect(parseRequisite("CSCA08H3 or CSC108H5").courseCodes).toEqual(["CSCA08H3", "CSC108H5"]);
  });

  it("ranks spaced UTSC codes above course names and mentions", () => {
    const index = createCourseSearch([{ ...sg, name: "CSC A08H3" }, utm, utsc]);
    expect(searchCourses(index, "CSC A08H3", DEFAULT_SEARCH_FILTERS)[0]).toBe(utsc);
    expect(searchCourses(index, "csc a08", DEFAULT_SEARCH_FILTERS)[0]).toBe(utsc);
  });

  it("imports all campuses but never guesses a shared short code", () => {
    const catalog = [sg, utm, utsc];
    expect(matchAcornTimetable("CSC108H1 F\nCSC108H5 F\nCSCA08H3 F", catalog).entries).toHaveLength(3);
    expect(matchAcornTimetable("CSC108 F", catalog).entries).toHaveLength(0);
  });

  it("scopes repeated building codes exactly once and routes within campus", () => {
    const room = (course: typeof utm) => scopeBuildings(course).sections[0]!.meetingTimes[0]!.building.buildingCode;
    expect(room(utm)).toBe("UTM-MN");
    expect(room(scopeBuildings(utsc))).toBe("UTSC-SW");
    expect(room(sg)).toBe("MN");
    expect(BUILDING_INDEX[room(utm)]?.name).toMatch(/Maanjiwe/);
    expect(BUILDING_INDEX[room(utsc)]?.name).toBe("Science Wing");
    expect(lookupWalkSeconds(room(utm), "UTM-DH")).toBeGreaterThan(0);
    expect(lookupWalkSeconds(room(utsc), "UTSC-IC")).toBeGreaterThan(0);
    expect(lookupWalkSeconds(room(utsc), room(utm))).toBeNull();
  });

  it("counts a completed course once against the granting campus's explicit tags", () => {
    const completed = [utm.code];
    expect(campusProgress("SCAR", [utm, utm], completed).rows.at(-1)?.credits).toBe(0.5);
    expect(campusProgress("ERIN", [utm], completed).rows[1]?.credits).toBe(0.5);
    expect(campusProgress("SCAR", [utm, { ...utm, breadths: [] }], completed).unassigned).toEqual(completed);
  });
});
