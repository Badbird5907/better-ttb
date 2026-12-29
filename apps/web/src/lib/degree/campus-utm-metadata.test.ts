import { expect, it } from "vitest";
import { campusProgram, type CampusRecord } from "../../../../../tools/campus-calendar";
import { admissionsSuspended, buildProgramIndex, filterPrograms } from "./filter";

const record = (title: string, code: string): CampusRecord => ({
  drupal_internal__nid: 1,
  title: title + " - " + code,
  field_post_code: code,
  changed: "",
  path: { alias: "/program/" + code },
  field_completion_req: { value: "<p>4.0 credits are required.</p>" },
});

it("distinguishes Philosophy programs in labels that show only the name", () => {
  const major = campusProgram("utm", record("Philosophy - Major (Arts)", "ERMAJ0231"));
  const minor = campusProgram("utm", record("Philosophy - Minor (Arts)", "ERMIN0231"));
  const coop = campusProgram("utsc", record("MAJOR (CO-OPERATIVE) PROGRAM IN PHILOSOPHY (ARTS)", "SCMAJ0231C"));
  expect(major.name).toBe("Philosophy - Major");
  expect(minor.name).toBe("Philosophy - Minor");
  expect(coop.name).toBe("Co-op Philosophy Major");
});

it("finds CCIT and Population Health by their official areas", () => {
  const ccit = campusProgram("utm", {
    ...record("CCIT - Major (Arts)", "ERMAJ1034"),
    field_sections: ["Communication, Culture, Information and Technology", "Co~op Internship Program"],
  });
  const health = campusProgram("utsc", {
    ...record("MAJOR PROGRAM IN POPULATION HEALTH (SCIENCE)", "SCMAJ2086H"),
    field_program_area: ["Health and Society"],
  });
  const index = buildProgramIndex([ccit, health]);
  const search = (query: string) => filterPrograms(index, query, "all", 10).matches;
  expect(search("communication culture")).toEqual([ccit]);
  expect(search("co-op internship")).toEqual([ccit]);
  expect(search("health and society")).toEqual([health]);
});

it("keeps both admission and enrolment guidance for SCMAJ2086H", () => {
  const program = campusProgram("utsc", {
    ...record("MAJOR PROGRAM IN POPULATION HEALTH (SCIENCE)", "SCMAJ2086H"),
    field_enrolment_requirements: { value: "<p>Enrolment in the program is limited.</p>" },
    field_admission_requirements: { value: "<p>Grade 12 math and biology are recommended</p>" },
  });
  expect(program.enrolmentRawHtml).toContain("Enrolment in the program is limited");
  expect(program.enrolmentRawHtml).toContain("Grade 12 math and biology are recommended");
  expect(admissionsSuspended(program)).toBe(false);
});

it("shows the ERSPE1882 suspension to applicants without adding a completion rule", () => {
  const notice = "<p><strong><em>Admissions to the Human Resource Management Specialist is administratively suspended as of 2025-2026. Students currently enrolled in the program will be allowed to continue.</em></strong></p>";
  const program = campusProgram("utm", {
    ...record("Human Resource Management - Specialist", "ERSPE1882"),
    field_description: { value: notice + "<p>This program leads to a Bachelor of Business Administration (BBA) degree.</p>" },
    field_enrolment_requirements: { value: "<p>Limited Enrolment</p>" },
  });
  expect(admissionsSuspended(program)).toBe(true);
  expect(program.enrolmentRawHtml).toBe(notice + "\n<p>Limited Enrolment</p>");
  expect(program.completion?.rawHtml).not.toContain("suspended");
});
