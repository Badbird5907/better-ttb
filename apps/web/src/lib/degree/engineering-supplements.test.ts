import { readFileSync } from "node:fs";
import type { ProgramCatalog } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";

import { parseCredential, sectionPolicy } from "../../../../../tools/engineering-supplements";
import { engineeringOverview, engineeringSupplement, supplementalElectiveTypes } from "./engineering-supplements";
import snapshot from "./engineering-supplements.json";

const { programs }: ProgramCatalog = JSON.parse(
  readFileSync(new URL("../../../public/programs/engineering.json", import.meta.url), "utf8"),
);

describe("Faculty credential lists", () => {
  it("reconciles every open credential with its pinned calendar ID, credits and named requirements", () => {
    const active = programs.filter((p) =>
      (p.type === "minor" || p.type === "certificate") && !/closed to new enrolments/i.test(p.title));
    expect(active).toHaveLength(27);
    expect(Object.keys(snapshot.programs).sort()).toEqual(active.map((p) => p.id).sort());
    expect(engineeringSupplement("AEMINBME")).toBeUndefined();
    expect(engineeringSupplement("AECERCYSC")).toBeUndefined();
    expect(engineeringSupplement("AECERCYSE")!.notes.join(" ")).toContain("AECERCYSC");
    for (const p of active) {
      const page = engineeringSupplement(p.id)!;
      expect(page.url).toMatch(/^https:\/\/undergrad\.engineering\.utoronto\.ca\/academics-registration\/engineering-minors-certificates\//);
      expect(page.calendarUrl).toBe(p.url);
      expect(page.credits).toBe(p.completion!.totalCredits);
      const clauses = p.completion!.sections[0]!.clauses;
      const calendar = new Set(clauses.flatMap((c) => c.courses));
      expect(page.required).toEqual(clauses.flatMap((c) => c.req?.kind === "course" ? [c.req.code] : []));
      expect(page.codes.filter((c) => !calendar.has(c))).toEqual(page.additional);
      expect([...calendar].filter((c) => !page.codes.includes(c))).toEqual(page.calendarOnly);
      expect(page.codes).toEqual(expect.arrayContaining([...page.required, ...page.cs, ...page.hss]));
      for (const code of page.review) expect(page.codes).not.toContain(code);
      for (const list of page.lists) expect(list.codes.length).toBeGreaterThan(0);
    }
  });

  it("keeps the five economics options separate from the three JRE requirements and 25 Business electives", () => {
    const page = engineeringSupplement("AEMINBUS")!;
    expect(page.url).toBe(engineeringOverview.url + "engineering-business-minor/");
    expect(page.required).toEqual(["JRE300H1", "JRE410H1", "JRE420H1"]);
    expect(page.lists.map((l) => l.codes.length)).toEqual([5, 3, 25]);
    expect(page.lists[2]!.label).toMatch(/choose two/i);
    expect(page.lists[2]!.codes).toContain("TEP447H1");
    expect(page.codes).not.toContain("MIE258H1");
    expect(page.notes.join(" ")).toMatch(/Mathematics, Statistics & Finance/);
    expect(page.notes.join(" ")).toContain("Entrepreneurship Certificate");
    expect(page.notes.join(" ")).toContain("approval of the Director");
    expect(page.policy).toMatchObject({ coreCredits: 0.5, transferCredits: 1.5 });
    expect(engineeringSupplement("AECERBUS")!.policy).toMatchObject({ coreCredits: 0.5, transferCredits: 0.5 });
    expect(engineeringOverview.sharing).toMatch(/two programs.*Extra.*two minors/);
  });

  it("distinguishes named choices, grouped options, case-by-case approvals and excluded courses", () => {
    expect(engineeringSupplement("AEMINADVM")!.additional).toEqual(["MSE455H1"]);
    expect(engineeringSupplement("AECEREVD")!.additional).toEqual(["MSE543H1"]);
    expect(engineeringSupplement("AECERFORE")!.codes).not.toContain("AER372H1");
    expect(engineeringSupplement("AEMINRAM")!.engineeringScienceOnly).toContain("AER372H1");
    expect(engineeringSupplement("AEMINBIO")!.engineeringScienceOnly).toContain("BME205H1");
    expect(engineeringSupplement("AECERNMN")!.engineeringScienceOnly).toContain("BME350H1");
    expect(engineeringSupplement("AECEREVD")!.engineeringScienceOnly).toContain("ECE349H1");
    expect(engineeringSupplement("AEMINAIEN")!.engineeringScienceOnly).toEqual(
      expect.arrayContaining(["ROB313H1", "ROB501H1", "ECE358H1"]),
    );
    expect(engineeringSupplement("AECERMINR")!.lists.slice(1).map((l) => l.codes.length)).toEqual([2, 2, 2, 2]);
    expect(engineeringSupplement("AECERCYSE")!.notes.join(" ")).toContain("Only one of ECE345");
    const global = engineeringSupplement("AEMINGLOB")!;
    expect(global.required).toEqual(["GLB201H5", "GLBC01H3", "GLB401Y1"]);
    expect(global.credits).toBe(4);
    expect(global.codes).not.toContain("APS490Y1");
    expect(global.notes.join(" ")).toContain("at least 1.0 FCE must come from List A");
    expect(engineeringSupplement("AEMINMUSP")!.additional).toHaveLength(7);
    expect(engineeringSupplement("AEMINMUSP")!.codes).not.toContain("MUS214H1");
    expect(engineeringSupplement("AECERMUST")!.codes).not.toContain("MUS207H1");
  });

  it("only labels explicitly designated options and treats HSS as a subset of CS", () => {
    expect(supplementalElectiveTypes("JRE300H1")).toEqual(["CS"]);
    expect(supplementalElectiveTypes("JRE420H1")).toEqual(["CS", "HSS"]);
    expect(supplementalElectiveTypes("GGR112H1")).toEqual(["CS", "HSS"]);
    expect(supplementalElectiveTypes("MUN202H1")).toEqual(["CS"]);
    for (const code of ["MUN220H1", "PPG201H1", "APS502H1", "MUS214H1", "PHL245H1", "PHL246H1"])
      expect(supplementalElectiveTypes(code)).toEqual([]);
    const pages = Object.values(snapshot.programs);
    expect(new Set(pages.flatMap((p) => p.hss)).size).toBe(36);
    expect(new Set(pages.flatMap((p) => [...p.cs, ...p.hss])).size).toBe(58);
  });
});

describe("Faculty page refresh", () => {
  const program = programs.find((p) => p.id === "AECERBUS")!;
  const page = `<h1>Engineering Business Certificate – AECERBUS</h1>
    <p>Examples include APS999H1</p><h2>Requirements</h2>
    <li>Departmental Engineering economics course (CHE 249H1, CHE 374H1, CME 368H1, ECE 472H1, MIE 258H1, MIE 358H1)</li>
    <li>Two of the following:</li>
    <li><span>JRE 300H1F/S</span>: Accounting (CS elective)</li>
    <li>JRE410H1: Markets (CS)</li><li>JRE 420H1: People (HSS)</li>
    <li>CHE 488H1: Entrepreneurship (formerly ABC123H1)</li>
    <p>Note: XYZ123H1 is not eligible.</p><h2>Minors &amp; Certificates</h2><p>ABC222H1</p>`;
  const parse = (html: string) => parseCredential(program, html, "2026-2027");

  it("parses only the requirements block, excluding prose and former numbers", () => {
    const parsed = parse(page);
    expect(parsed.lists[1]!.codes).toEqual(["JRE300H1", "JRE410H1", "JRE420H1", "CHE488H1"]);
    expect(parsed.review).toEqual(["MIE258H1"]);
    expect(parsed.hss).toEqual(["JRE420H1"]);
  });

  it("rejects a missing list, unreviewed additions, mismatched program IDs and missing policy text", () => {
    expect(() => parse(page.replace("JRE 420H1", "Missing"))).toThrow(/missing Faculty rows/);
    expect(() => parse(page.replace("CHE 488H1", "ABC123H1 OR CHE 488H1"))).toThrow(/new Faculty options/);
    expect(() => parse(page.replace("AECERBUS", "AECERCOM"))).toThrow(/Review Faculty page/);
    expect(() => sectionPolicy("minor", "<p>Offline</p>")).toThrow(/general calendar rules/);
  });
});
