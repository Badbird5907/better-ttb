import { describe, expect, it } from "vitest";

import type { ReqNode } from "./ast";
import { parseExclusions } from "./exclusions";

/** Compact form, e.g. `A | all(B, C) | "wording" | D {its title}`, with `<` where order matters. */
function outline(html: string, code?: string, name?: string): string {
  const show = (node: ReqNode): string => {
    if (node.type === "course") return node.code;
    if (node.type === "text") return `"${node.text}"`;
    if (node.type === "credits") return `credits[${node.raw}]`;
    const name = { and: "all", or: "any", nOf: "some" }[node.type];
    return `${name}(${node.children.map(show).join(", ")})`;
  };
  return parseExclusions(html, { code, name })
    .map(({ rule, order, note }) => (order ? "<" : "") + show(rule) + (note ? ` {${note}}` : ""))
    .join(" | ");
}

// Texts are quoted from the 2026-27 calendars, with the course they belong to.
describe("parseExclusions", () => {
  it.each([
    ["CSC369H1", "<p>CSC369H5, CSCC69H3</p>", "CSC369H5 | CSCC69H3"],
    // UTSC writes other campuses' courses without a digit, and retired ones in brackets.
    ["BIOC34H3", "(BIOC33H3), (PSL302Y), PSL301H", "BIOC33H3 | PSL302Y | PSL301H"],
    ["LGGA64H3", "(LGGA62H3), (LGGB64H3), EAS101Y1, CHI101H5. LGGB60H3", "LGGA62H3 | LGGB64H3 | EAS101Y1 | CHI101H5 | LGGB60H3"],
    ["FAH101H5", "FAH101H1 or FAH102H1 or FAH105H5 or FAH202H5 or VPHA46", "FAH101H1 | FAH102H1 | FAH105H5 | FAH202H5 | VPHA46"],
    ["MSE294H1", "MSE298Y1H", "MSE298Y1"],
    ["FOR410H1", "FOR425H1 (APSC)", "FOR425H1"],
    ["STA221H5", "STA221H1 or STA248H1or STAB27H3", "STA221H1 | STA248H1 | STAB27H3"],
  ])("lists the courses of %s", (code, html, expected) => {
    expect(outline(html, code)).toBe(expected);
  });

  it.each([
    ["COG497Y1", "(COG498H1, COG499H1)", "all(COG498H1, COG499H1)"],
    ["SOC100H1", "SOCA01H3+SOCA02H3, SOCA03Y3", "all(SOCA01H3, SOCA02H3) | SOCA03Y3"],
    [
      "DRM200Y1",
      "(DRS121H5/ DRE201H5, DRS122H5), (DRS221H5, DRS222H5)",
      "all(any(DRS121H5, DRE201H5), DRS122H5) | all(DRS221H5, DRS222H5)",
    ],
    ["MGT120H5", "MGM221H5 or MGAB01H3 and MGAB02H3 or RSM219H1", "MGM221H5 | all(MGAB01H3, MGAB02H3) | RSM219H1"],
    ["MATA30H3", "MAT133Y, MAT137H5 and MAT139H5, JMB170Y", "MAT133Y | all(MAT137H5, MAT139H5) | JMB170Y"],
    // MAT157Y1 replaces both halves.
    ["MAT246H1", "(MAT158H1, MAT159H1/ MAT157Y1)/ MAT157Y5", "all(MAT158H1, MAT159H1) | MAT157Y1 | MAT157Y5"],
  ])("keeps the pairs of %s together", (code, html, expected) => {
    expect(outline(html, code)).toBe(expected);
  });

  it("reads a closing 'and' as the end of the list", () => {
    expect(outline("FSL443H and FSL473H or equivalent", "FRED06H3")).toBe('FSL443H | FSL473H | "or equivalent"');
    expect(outline("GER300Y1 and GER301H1 taken previously.", "GER205H1")).toBe("<GER300Y1 | <GER301H1");
  });

  it.each([
    [
      "ANT455H1",
      "ANTC89H3, ANT484H1 (Topics: Ethnography of the Middle East and North Africa) taken in Winter 2014, ANT384H1 (Topics: Peoples of the Middle East and North Africa) taken in Winter 2017, Winter 2018.",
      'ANTC89H3 | "ANT484H1 (Topics: Ethnography of the Middle East and North Africa) taken in Winter 2014" | "ANT384H1 (Topics: Peoples of the Middle East and North Africa) taken in Winter 2017, Winter 2018"',
    ],
    ["LIN409H1", "LIN479H5 or LINC61H3 if the same language was analyzed.", '"LIN479H5 or LINC61H3 if the same language was analyzed"'],
    ["IDSC13H3", "IDSC10H3 if taken in Winter 2023; POLC90H3 if taken in Winter 2018, Winter 2019", '"IDSC10H3 if taken in Winter 2023" | "POLC90H3 if taken in Winter 2018, Winter 2019"'],
    ["AFR491H1", "NEW490H1 [If taken before 2025]", '"NEW490H1 [If taken before 2025]"'],
  ])("shows the topic or term that limits an exclusion of %s", (code, html, expected) => {
    expect(outline(html, code)).toBe(expected);
  });

  it.each([
    [
      "RLG216H1",
      "Religion and Philosophy",
      "RLG239H1 (Special Topics: Introduction to Modern Philosophy of Religion), offered in Winter 2026; PHL235H1: Philosophy of Religion",
      '"RLG239H1 (Special Topics: Introduction to Modern Philosophy of Religion), offered in Winter 2026" | PHL235H1 {Philosophy of Religion}',
    ],
    [
      "FAH292H5",
      "Canadian Art",
      "FAH248H5: Canadian Painting 1665-1960 (formerly FAH286H1) or VPHB60H3: Canadian Visual Art",
      "FAH248H5 {Canadian Painting 1665-1960} | FAH286H1 | VPHB60H3 {Canadian Visual Art}",
    ],
    ["PSY450H1", "History of Psychology", "PSYC01H3/ PSYC85H3 (prior to 2025)", "PSYC01H3 | PSYC85H3 {(prior to 2025)}"],
  ])("still excludes the courses %s lists with their title or an older year", (code, name, html, expected) => {
    expect(outline(html, code, name)).toBe(expected);
  });

  it.each([
    // These topics courses once carried what is now a course of its own.
    ["WGS397H1", "The Politics of Girlhood", "WGS335H1: The Politics of Girlhood"],
    ["ENG338H5", "Creative Writing: Spoken Word Poetry", "ENG373H5: Spoken Word Poetry"],
    ["RSM434H1", "Financial Trading Strategies", "RSM412H1 Financial Trading Strategies"],
    [
      "AFR389H1",
      "The Geopolitics and Debates on Africa-China Economic Relations",
      "NEW357H1/AFR357H1 (Special Topics in African Studies: The Geopolitics and Debates on Africa-China Economic Relations), offered in Fall 2020 and Fall 2021",
    ],
    ["POL499Y1", "Senior Thesis and Thesis Seminar", "POL495Y1/POL496H1/POL497H1 (taken in the same session)"],
    ["COPC02H3", "Arts and Science Co-op Work Term 2", "COPC01H3 (if taken prior to 2025)"],
  ])("keeps the exclusion of %s as one topic or term of the listed code", (code, name, html) => {
    expect(outline(html, code, name)).toBe(`"${html}"`);
  });

  it("does not stretch a topic over a different course before it", () => {
    // BPM381H1
    const topic =
      "NEW336H1 (Special Topics in Buddhism, Psychology and Mental Health: Buddhist Perspectives on Current Social Issues), offered in Winter 2020 or Winter 2021";
    expect(outline(`NEW214Y1/ ${topic}`)).toBe(`NEW214Y1 | "${topic}"`);
  });

  it.each([
    ["RLG100H1", "RLG100Y1/ RLG280Y1. Note: RLG101H5 is not equivalent to RLG100H1.", 'RLG100Y1 | RLG280Y1 | "Note: RLG101H5 is not equivalent to RLG100H1."'],
    ["MGEC11H3", "STA302H1; MGEC11H3 may be taken concurrently with STAC67H3.", 'STA302H1 | "MGEC11H3 may be taken concurrently with STAC67H3"'],
    ["STAD29H3", "All C-level/300-level and D-level/400-level STA courses or equivalents except STAC32H3, STAC53H3", '"All C-level/300-level and D-level/400-level STA courses or equivalents except STAC32H3, STAC53H3"'],
    ["FSL122H1", "FSL121Y1, placement in FSL200+ level courses based on the results of the French Placement Test.", 'FSL121Y1 | "placement in FSL 200+ level courses based on the results of the French Placement Test"'],
    ["EDS325H5", "Previous Peer Facilitated Study Group experience in courses like FRE491H5 or FRE492H5", '"Previous Peer Facilitated Study Group experience in courses like FRE491H5 or FRE492H5"'],
  ])("does not read what %s only mentions as an exclusion", (code, html, expected) => {
    expect(outline(html, code)).toBe(expected);
  });

  it("reads which of two courses must come first", () => {
    expect(outline("WGS271Y1 or WSTB13H3. May not be taken with or after WGS470H5.", "WGS205H5")).toBe(
      "WGS271Y1 | WSTB13H3 | <WGS470H5",
    );
    expect(outline("FSL121Y or equivalent. Cannot be taken concurrently or after FREA01H3.", "FREA99H3")).toBe(
      'FSL121Y | "or equivalent" | <FREA01H3',
    );
  });

  it("tells \"taken previously\" from \"previously or concurrently\"", () => {
    const orders = (html: string) => parseExclusions(html).map(({ order }) => order);
    // GER205H1, AST101H1 and CSCB20H3
    expect(orders("GER300Y1 and GER301H1 taken previously.")).toEqual(["before", "before"]);
    expect(orders("AST121H1. Also excluded are AST221H1 if taken previously or concurrently.")).toEqual([
      undefined,
      "before or with",
    ]);
    expect(orders("This course may not be taken after - or concurrently with - any C- or D-level CSC course.")).toEqual([
      "before or with",
    ]);
  });

  it("reads whole subjects", () => {
    const pools = (html: string) => parseExclusions(html).flatMap(({ pool }) => pool ?? []);
    expect(pools("Any BIO course taken previously or concurrently.")).toEqual([{ subjects: ["BIO"] }]);
    expect(pools("Any PHY or JCP course, taken previously or concurrently, or PHY100H1")).toEqual([{ subjects: ["PHY", "JCP"] }]);
    expect(pools("Any 300-level PSL course taken previously or concurrently")).toEqual([{ levels: [300], subjects: ["PSL"] }]);
    expect(pools("FSL102H1, FSL200+ level courses")).toEqual([{ subjects: ["FSL"], minLevel: 200 }]);
    expect(pools("This course may not be taken after - or concurrently with - any C- or D-level CSC course.")).toEqual([
      { levels: [300, 400], subjects: ["CSC"] },
    ]);
  });

  it("finds nothing where nothing is excluded", () => {
    for (const html of [null, "", "None", "N/A", "<p>&nbsp;</p>"]) expect(parseExclusions(html)).toEqual([]);
  });
});
