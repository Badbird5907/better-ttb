import { readFileSync } from "node:fs";
import { evaluateProgram, type ProgramCatalog } from "@better-ttb/shared";
import { expect, it } from "vitest";

const programs = ["utm", "utsc"].flatMap((campus) => {
  const source = new URL(`../../../public/programs/${campus}.json`, import.meta.url);
  return (JSON.parse(readFileSync(source, "utf8")) as ProgramCatalog).programs;
});

function progress(id: string, courses: string, checks: string[] = []) {
  const program = programs.find((p) => p.id === id)!;
  const completed = Object.fromEntries(courses.split(" ").map((code) => [code, code.startsWith("COP") ? 0 : null]));
  return evaluateProgram(program, completed, new Set(checks));
}

it.each([
  ["SCMIN0652", "HIS103Y1 HIS208Y1 HIS220Y1 HIS383Y1"],
  ["SCCER1090", "MGM320H5 MGM365H5 MGM390H5 MGM465H5"],
  ["SCMAJ1160", "PSY400Y1"],
  ["ERSPE0137", "ENG140Y1"],
])("leaves unnamed outside courses for verification in %s", (id, codes) => {
  expect(progress(id, codes).earnedCredits).toBe(0);
});

it("still accepts named outside courses and both level formats where specified", () => {
  expect(progress("SCMIN2295", "CSC120H1 STA220H1 STA221H1").earnedCredits).toBe(1.5);
  expect(progress("SCSPE1376", "CHMD90Y3 CHM410H1 CHM310H1").earnedCredits).toBe(2);
  expect(progress("ERSPE0509", "ESS441H1 ERS411H1").earnedCredits).toBe(0.5);
  expect(progress("SCSPE0506", "JAL401H1 LIN310H5").earnedCredits).toBe(0.5);
  expect(progress("SCMIN2295", "ACT230H1").earnedCredits).toBe(0.5);
  expect(progress("SCMIN0652", "HISA06H3 HISA07H3 HISB03H3 HISB10H3 HISB11H3 HISB41H3 HISC18H3 HISC26H3").percent).toBe(100);
});

it.each(["SCSPE11659", "SCSPE1165U"])("%s needs 12 distinct courses beyond the core", (id) => {
  const core = "ANTA01H3 CSCA08H3 MATA22H3 MATA31H3 MATA37H3 CSCA67H3 MATB24H3 MATB41H3 MATB42H3 MATB43H3 MATB44H3 STAB52H3 STAB57H3 MATC01H3 MATC34H3";
  const stream = "MATC37H3 MATC46H3 MATD01H3 MATC15H3 MATC27H3 CSCC37H3 CSCC63H3 MATC63H3 MATC44H3 MATD02H3";
  const work = id.endsWith("U") ? " COPB50H3 COPB56H3 COPB57H3 COPC98H3 COPC99H3 COPC01H3 COPC02H3 COPC03H3" : "";
  const result = (choices: string) => progress(id, `${core} ${stream} ${choices}${work}`, ["4.0", "8.2"]);
  expect(result("PHYD02Y3").earnedCredits).toBe(13.5);
  expect(result("PHYD02Y3").percent).toBeLessThan(100);
  expect(result("PHYD02Y3 CSCB07H3").percent).toBe(100);
  expect(result("CSCB07H3 CSCB36H3").percent).toBe(100);
});
