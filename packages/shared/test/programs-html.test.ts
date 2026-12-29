import { describe, expect, it } from "vitest";
import {
  completeCampusDigits,
  evaluateProgram,
  parseCompletionRequirements,
  parseCoursePool,
  type DegreeProgram,
  type ProgramReq,
} from "../src/programs";

const link = (code: string, label = code) => `<a href='/course/${code}'>${label}</a>`;
const clausesOf = (html: string) =>
  parseCompletionRequirements(html).sections.flatMap((section) => section.clauses);
const textsOf = (html: string) => clausesOf(html).map((clause) => clause.text);
const course = (code: string): ProgramReq => ({ kind: "course", code });

const progressOf = (html: string, codes: string[], checks: string[] = []) =>
  evaluateProgram(
    { id: "ASMAJ0000", completion: parseCompletionRequirements(html) } as unknown as DegreeProgram,
    Object.fromEntries(codes.map((code) => [code, null])), new Set(checks),
  );

/** Status of every counted clause for a transcript of these courses. */
const statuses = (html: string, ...codes: string[]) =>
  Object.fromEntries(
    Object.entries(progressOf(html, codes).clauses).map(([key, clause]) => [key, clause.status]),
  );

describe("course links and styling", () => {
  it("counts the printed code when its link goes to another course (SCCER1020)", () => {
    const html =
      "<p>1. One of the following: " +
      '<a href="http://utsc.calendar.utoronto.ca/course/BIOD98H3">BIOB98H3</a> or ' +
      `${link("BIOB97H3")}</p>`;
    expect(clausesOf(html)[0]!.courses).toEqual(["BIOB98H3", "BIOB97H3"]);
    expect(statuses(html, "BIOB98H3")).toEqual({ "0.0": "met" });
    expect(statuses(html, "BIOD98H3")).toEqual({ "0.0": "unmet" });
  });

  it("still uses the link when its label is not a course code", () => {
    expect(clausesOf(`<p>1. ${link("BIOB98H3", "Supervised Study")}</p>`)[0]!.courses)
      .toEqual(["BIOB98H3"]);
  });

  it("joins a capital styled apart from its word (ERMIN0134)", () => {
    expect(textsOf("<p><strong>E</strong><strong>thics</strong>: EDS220H5 or EDS250H5</p>"))
      .toEqual(["Ethics : EDS220H5 or EDS250H5"]);
  });

  it("keeps the wording of an Arts & Science row that splits a word elsewhere (ASSPE0652)", () => {
    expect(textsOf("<p><em>Note 1: </em><em>HIS c</em><em>ourses listed with (.50)</em></p>"))
      .toEqual(["Note 1: HIS c ourses listed with (.50)"]);
  });
});

describe("course codes written another way", () => {
  it("completes a missing campus digit from the codes beside it (ASMIN0728)", () => {
    const html = `<p>1. 0.5 credit from CDN307H, ${link("CDN335H1")}, ${link("CDN385H1")}</p>`;
    expect(clausesOf(html)[0]!.courses).toEqual(["CDN335H1", "CDN385H1", "CDN307H1"]);
    expect(statuses(html, "CDN307H1")).toEqual({ "0.0": "met" });
    expect(statuses(html, "CDN307H5")).toEqual({ "0.0": "unmet" });
  });

  it("offers both other campuses beside UTSC codes and completes UTSC's own", () => {
    expect(completeCampusDigits("MATA22H3 or MAT240H")).toBe("MATA22H3 or (MAT240H1 / MAT240H5)");
    expect(completeCampusDigits("POLC94H3, POLC96H, POLC97H3")).toBe("POLC94H3, POLC96H3, POLC97H3");
  });

  it("goes by the codes of the same subject on a page that mixes campuses (2020-21 ASMIN2728)", () => {
    expect(completeCampusDigits("CAS201H1; CAS413H; RLG371H5")).toBe("CAS201H1; CAS413H1; RLG371H5");
    expect(completeCampusDigits("INS201Y1; ABS401H; RLG371H5")).toBe("INS201Y1; (ABS401H1 / ABS401H5); RLG371H5");
  });

  it("does not guess a campus without evidence or complete a code in a sentence", () => {
    for (const text of [
      "CDN307H or CDN335H",
      "ITA340, ITA341H1",
      // SCSPE1645 and SCMAJ1076 name courses that do not count.
      "The following do not count: ENG100H, ENG185Y1",
      "PHY136H will not be accepted in place of PHYA10H3",
      // 2019-20 ASMAJ1525 counts these three toward a rule stated in RLG courses.
      "(EAS324H, EAS325H, and EAS361Y are counted as RLG courses here). RLG205H1",
    ]) expect(completeCampusDigits(text)).toBe(text);
  });

  it("carries the subject across slash shorthand (2018-19 ASMAJ2524)", () => {
    const html = "<p>4. One half course from the following: ITA360H1/ 363H1/371H1/431H1/432H1/471H1</p>";
    expect(clausesOf(html)[0]!.text).toBe("One half course from the following: ITA360H1/ 363H1/371H1/431H1/432H1/471H1");
    expect(statuses(html, "ITA431H1")).toEqual({ "0.0": "met" });
    expect(statuses(html, "FRE431H1")).toEqual({ "0.0": "unmet" });
  });

  it("requires a course printed with a space instead of noting it (2018-19 ASSPE2015)", () => {
    const html = "<p>Higher Years:</p><p>1. POL 200Y1</p><p>2. POL214Y1/ POL224Y1</p>";
    expect(clausesOf(html)[0]).toMatchObject({
      text: "POL 200Y1", advisory: false, credits: 1, courses: ["POL200Y1"], req: course("POL200Y1"),
    });
    expect(statuses(html, "POL200Y1")).toMatchObject({ "0.0": "met", "0.1": "unmet" });
  });

  it("treats the former code of a course as the same requirement (ASMIN0135)", () => {
    const html = `<p>1. ${link("AMS200H1")} (formerly ${link("USA200H1")})</p>`;
    expect(clausesOf(html)[0]!.credits).toBe(0.5);
    expect(statuses(html, "AMS200H1")).toEqual({ "0.0": "met" });
    expect(statuses(html, "USA200H1")).toEqual({ "0.0": "met" });
    expect(statuses(html, "POL200Y1")).toEqual({ "0.0": "unmet" });
  });

  it("weighs a former full course against both of its halves (2020-21 ASMAJ2207, ASMIN0552)", () => {
    for (const word of ["formerly", "previously"]) {
      const html = `<p>1. LAS200H1 and LAS201H1 (${word} LAS200Y1).</p>`;
      expect(clausesOf(html)[0]!.credits).toBe(1);
      expect(statuses(html, "LAS200Y1")).toEqual({ "0.0": "met" });
      expect(statuses(html, "LAS200H1", "LAS201H1")).toEqual({ "0.0": "met" });
      expect(statuses(html, "LAS200H1")).toEqual({ "0.0": "partial" });
    }
  });

  it("takes each printed pair of half courses in place of the full course (2020-21 ASMIN1013, ASSPE1013)", () => {
    for (const rule of [
      "SOC101Y, or a combination of SOC102H+SOC103H, SOC102H+ SOC150H1, or SOC100H1+ SOC150H1.",
      "SOC101Y1, or a combination of ( SOC102H1 and SOC103H1), ( SOC102H1 and SOC150H1), or ( SOC100H1 and SOC150H1).",
    ]) {
      const html = `<p>1. ${rule}</p>`;
      expect(clausesOf(html)[0]!.credits).toBe(1);
      expect(statuses(html, "SOC101Y1")).toEqual({ "0.0": "met" });
      expect(statuses(html, "SOC102H1", "SOC103H1")).toEqual({ "0.0": "met" });
      expect(statuses(html, "SOC100H1", "SOC150H1")).toEqual({ "0.0": "met" });
      // Two halves the page does not pair.
      expect(statuses(html, "SOC100H1", "SOC103H1")).toEqual({ "0.0": "partial" });
    }
  });
});

describe("ranges of course codes", () => {
  // ASMAJ1013
  const html =
    '<p>4. 1.0 SOC credit from 300-level "Program-Only" courses ( ' +
    `${link("SOC317H1")} – ${link("SOC354H1")}; Offerings will vary from year to year.).</p>`;

  it("counts any course inside the range and no other", () => {
    expect(clausesOf(html)[0]!.credits).toBe(1);
    expect(statuses(html, "SOC332H1", "SOC340H1")).toEqual({ "0.0": "met" });
    expect(statuses(html, "SOC317H1", "SOC354H1")).toEqual({ "0.0": "met" });
    expect(statuses(html, "SOC303H1", "SOC367H1", "ANT332H1")).toEqual({ "0.0": "unmet" });
    expect(statuses(html, "SOC332H1")).toEqual({ "0.0": "partial" });
  });

  it("leaves out the exceptions and needs two codes of one subject and campus", () => {
    expect(parseCoursePool("FREB01H3-FREB84H3, except FREB17H3 and FREB18H3"))
      .toMatchObject({ subject: "FRE", between: ["FREB01H3", "FREB84H3"], excludes: ["FREB17H3", "FREB18H3"] });
    expect(parseCoursePool("SOC317H1 – ANT354H1")).toBeNull();
    expect(parseCoursePool("SOC354H1 – SOC317H1")).toBeNull();
  });
});

describe("stray closing brackets", () => {
  it("keeps the options after a bracket that was never opened (SCMAJ1909)", () => {
    const html =
      "<p>4. 1.0 credit from the following:<br />(ENGC75H3)/FLMC75H3 Freaks and Geeks<br />" +
      "ENGC78H3)/FLMC78H3 Dystopian Visions<br />FLMC81H3 Topics in National Cinemas<br />" +
      "(ENGC82H3)/FLMC82H3 Topics in Cinema Studies</p>";
    expect(statuses(html, "ENGC82H3", "FLMC81H3")).toEqual({ "0.0": "met" });
    expect(statuses(html, "ENGC78H3", "FLMC75H3")).toEqual({ "0.0": "met" });
    expect(statuses(html, "ENGB29H3")).not.toEqual({ "0.0": "met" });
  });

  it("shows the labelled ways to meet a rule as text (2019-20 ASSPE0652)", () => {
    const html =
      "<p>3. At least 5.0 credits at the 300-level, including 1.5 credits at the 400-level to be fulfilled " +
      "in the following ways: I) HIS476Y1 and a seminar; or II) HIS475H1 and two seminars</p>";
    expect(JSON.stringify(clausesOf(html)[0]!.req))
      .toContain("I) HIS476Y1 and a seminar; or II) HIS475H1 and two seminars");
  });

  it("does not turn a labelled note into required courses (ASMAJ1295)", () => {
    const html = "<p>1. FSL220H1</p><p>ii) Students exempted from FSL320H1 may replace it with any FRE course.</p>";
    expect(clausesOf(html)[1]!.req).toMatchObject({ kind: "text" });
  });
});

describe("text outside paragraphs and lists", () => {
  // ERSPE0751
  const html =
    `<div>14.5 credits are required.</div> <div> </div> <div>${link("ISP100H5")} (0.5 credit)</div>` +
    "<div><strong>Economics:</strong> 7.0 credits</div>" +
    `<ol><li>${link("ECO101H5")} and ${link("ECO102H5")}</li></ol>` +
    "<div><strong>Political Science:</strong> 7.0 credits in POL, including at least 1.0 credit at the 400 level" +
    " and no more than 1.0 credit at the 100 level.</div>" +
    `<ol><li>${link("POL200Y5")}</li></ol>`;

  it("keeps the total, a required course and the headings of the lists", () => {
    const completion = parseCompletionRequirements(html);
    expect(completion.totalCredits).toBe(14.5);
    expect(completion.sections.map((section) => [section.label, section.credits])).toEqual([
      [null, null], ["Economics", 7], ["Political Science", 7],
    ]);
    expect(completion.sections[0]!.clauses[1]).toMatchObject({
      text: "ISP100H5 (0.5 credit)", req: course("ISP100H5"), credits: 0.5, advisory: false,
    });
  });

  it("asks for the required course and leaves the limits in a heading to the student", () => {
    expect(statuses(html, "ECO101H5", "ECO102H5", "POL200Y5")).toEqual({
      "0.1": "unmet", "1.0": "met", "2.0": "unknown", "2.1": "met",
    });
    expect(statuses(html, "ISP100H5")).toMatchObject({ "0.1": "met", "1.0": "unmet" });
  });

  it("reads the list under a loose Notes heading as notes (ERMIN0797)", () => {
    const list = "<ol><li>A maximum of 1.0 credit may be taken from: DRE350H5, DRE352H5.</li></ol>";
    expect(clausesOf(`<p>CIN101H5</p><div><strong>Notes:</strong><br />${list}</div>`).map((clause) => clause.advisory))
      .toEqual([false, true, true]);
    // A maximum is optional even without the Notes heading.
    expect(clausesOf(`<p>CIN101H5</p><div>${list}</div>`)[1]!.advisory).toBe(true);
    expect(clausesOf(`<p>CIN101H5</p><div>${list.replace("maximum", "minimum")}</div>`)[1]!.advisory).toBe(false);
  });

  it("adds no row for a heading tag or an empty wrapper (ASSPE0509)", () => {
    expect(textsOf(
      "<div><p>1. ESS241H1</p><h3>Recommended Course Combinations:</h3><div>&nbsp;</div><p>2. ESS262H1</p></div>",
    )).toEqual(["ESS241H1", "ESS262H1"]);
  });

  it("keeps a page without any paragraph or list as one block", () => {
    expect(textsOf("<div>ESS241H1</div><div>and ESS262H1</div>")).toEqual(["ESS241H1 and ESS262H1"]);
  });
});

describe("tables", () => {
  const cell = (body: string) => `<td style="width: 8%;">${body}</td>`;
  const row = (level: string, body: string) => `<tr>${cell(`${level}-level`)}${cell(body)}</tr>`;

  // SCCER1010 sets its codes straight into the cells.
  const plain =
    "<p>2. At least 0.5 credit at the B-level, from the list of electives in Table 1 below.</p>" +
    "<p>3. At least 0.5 credit at the C- or D-level from the list of electives in Table 1 below.</p>" +
    "<p><strong>Table 1<br /></strong></p><table><tbody>" +
    row("B", `${link("AFSB51H3")}, ${link("ANTB05H3")}, or ${link("SOCB60H3")}`) +
    row("C", `${link("AFSC70H3")}/${link("HISC70H3")}, (ANTC89H3), SC10H3, POLC96H, or ${link("WSTC13H3")}`) +
    row("D", `${link("GASD02H3")} or ${link("SOCD55H3")}`) +
    "</tbody></table>";

  // SCCER1050 wraps them in paragraphs and ends its last rule with a note.
  const wrapped =
    `<p>1. ${link("ESTB03H3")}<br />` +
    "2. At least 0.5 credit at the A- or B-level, from the list of electives in Table 1 below<br />" +
    "3. At least 1.0 credit at the C- or D-level from the list of electives in Table 1 below<br /><br />" +
    "<strong>Note:</strong> Courses for which students have selected the CR/NCR option, cannot be used.</p><table>" +
    row("A", `<p>${link("EESA07H3")}, ${link("GGRA03H3")}</p>`) +
    row("B", `<p>${link("ESTB01H3")}, (MDSB05H3)/${link("MDSB32H3")}</p>`) +
    row("C", `<p>${link("ESTC34H3")}, ${link("ESTC35H3")}</p>`) +
    row("D", `<p>${link("ESTD19H3")}</p>`) +
    "</table>";

  it("counts the listed electives toward the clause that names the table", () => {
    expect(statuses(plain, "AFSB51H3", "SOCD55H3")).toEqual({ "0.0": "met", "0.1": "met" });
    expect(statuses(plain, "ANTB05H3", "POLC96H3")).toEqual({ "0.0": "met", "0.1": "met" });
    expect(statuses(wrapped, "ESTB03H3", "ESTB01H3", "ESTC34H3", "ESTD19H3"))
      .toEqual({ "0.0": "met", "0.1": "met", "0.2": "met" });
  });

  it("holds each clause to the levels it asks for", () => {
    expect(statuses(plain, "AFSB51H3", "SOCB60H3")).toMatchObject({ "0.0": "met" });
    expect(statuses(plain, "AFSB51H3", "SOCB60H3")["0.1"]).not.toBe("met");
    expect(statuses(wrapped, "ESTB03H3", "EESA07H3", "ESTB01H3", "ESTC34H3"))
      .toEqual({ "0.0": "met", "0.1": "met", "0.2": "partial" });
  });

  it("keeps a note below the rules in view as a row of its own", () => {
    expect(clausesOf(wrapped)[3]).toMatchObject({
      text: "Note: Courses for which students have selected the CR/NCR option, cannot be used.", advisory: true,
    });
    // Without a table the note stays in its row, so saved checks keep their place.
    expect(textsOf("<p>1. ESS241H1<br /><br /><strong>Note:</strong> ESS241H1 has a field trip.</p>"))
      .toEqual(["ESS241H1 Note: ESS241H1 has a field trip."]);
  });

  it("shows the rows as reference lists instead of requiring every elective", () => {
    const rows = clausesOf(wrapped).slice(4);
    expect(rows.map((clause) => [clause.text.slice(0, 8), clause.advisory, clause.credits])).toEqual([
      ["A-level:", true, null], ["B-level:", true, null], ["C-level:", true, null], ["D-level:", true, null],
    ]);
    // The code that cannot be read stays visible as an option.
    expect(JSON.stringify(clausesOf(plain)[1]!.req)).toContain('"SC10H3"');
  });

  it("leaves a rule it cannot match to the table for the student to check", () => {
    const rule = (text: string) =>
      statuses(plain.replace(/^<p>.*?<\/p>/, `<p>2. ${text}</p>`), "AFSB51H3", "SOCD55H3", "EESA07H3")["0.0"];
    expect(rule("0.5 credit at the A-level from the list of electives in Table 1 below.")).toBe("unknown");
    expect(rule("0.5 credit at the B-level from Table 1, with permission.")).toBe("unknown");
    expect(rule("0.5 credit at the B-level from Table 2.")).toBe("unknown");
  });

  it("keeps the rows of a table that no clause points to as requirements", () => {
    expect(clausesOf(`<table>${row("A", link("EESA07H3"))}</table>`)[0])
      .toMatchObject({ text: "A-level: EESA07H3", advisory: false, courses: ["EESA07H3"] });
  });
});

describe("what a clause is worth", () => {
  const creditsOf = (html: string) => clausesOf(html).map((clause) => clause.credits);

  it("is the total it prints, not that total on top of its courses", () => {
    // 2022-23 ASMAJ0135
    const html =
      `<p>1. ${link("AMS200H1")} (formerly ${link("USA200H1")}) and ${link("AMS300H1")} ` +
      `(formerly ${link("USA300H1")}) (total of 1.0 credit).</p>`;
    expect(creditsOf(html)).toEqual([1]);
    expect(progressOf(html, [], ["0.0"]).earnedCredits).toBe(1);
    // 2021-22 ASSPE1253, 2024-25 ASMIN1552
    expect(creditsOf(
      "<p>2nd year required courses (2.0 credits): ESS241H1, ESS223H1/ENV233H, ESS262H1, GGR201H1</p>" +
      "<p>Any one of: CHM210H1, CHM310H1, GGR314H1 (* if not taken above) (0.5 credit)</p>",
    )).toEqual([2, 0.5]);
  });

  it("does not come from an amount that belongs to something else", () => {
    // 2019-20 ASMAJ1469 ends a row with the heading of the next one.
    expect(creditsOf("<p>TRN250Y1 Year 3 (2 FCEs)</p>")).not.toEqual([2]);
    expect(creditsOf("<p>1. ESS241H1, ESS262H1</p><p>2. 1.0 credit from BIO120H1, BIO130H1 (0.5 credit)</p>"))
      .toEqual([1, 1]);
  });

  // 2018-19 ASMIN1240 and ASMIN2728
  const electives =
    "<p>(1 full course or its equivalent)</p><p>1. SDS255H1/ SDS256H1</p><p>SDS Electives Group:</p>" +
    "<p>ANT343H1, ANT366H1, CIN330Y1, CRI387H1 (formerly WDW387H1)</p>";

  it("is unknown for an elective list, whatever it adds up to", () => {
    for (const html of [electives, electives.replace("1 full course", "4 full courses")]) {
      expect(creditsOf(html)).toEqual([null, 0.5, null, null]);
      // The list offers courses to other rules and is not a rule itself.
      expect(clausesOf(html)[3]).toMatchObject({ advisory: true });
      expect(progressOf(html, ["ANT343H1", "SDS255H1"])).toMatchObject({ earnedCredits: 0.5, totalClauses: 1 });
    }
    // 2018-19 ASMAJ1240 and 2020-21 ASMAJ1625 have no total in a place of its own.
    const noTotal = (courses: string) => creditsOf(`<p>SDS255H1, SDS256H1</p><p>SDS Electives Group:</p><p>${courses}</p>`);
    const subjects = ["ANT", "CIN", "CRI", "ENG", "FRE", "GGR", "HIS", "JAL", "JNH", "NEW", "PHL"];
    expect(noTotal(subjects.map((subject) => `${subject}330Y1, ${subject}331Y1`).join(", "))).toEqual([1, null, null]);
    expect(noTotal("ANT330Y1, ANT331Y1")).toEqual([1, null, 2]);
  });

  it("is unknown for lists the page calls suggestions (ASMAJ2745)", () => {
    const page = (note: string) =>
      `<p>1. ESS262H1</p><p>${note}</p><p>Biogeochemistry</p><p>ESS223H1/ENV233H, ESS311H1, ESS312H1</p>`;
    const clusters = "The following clusters of courses are neither mutually exclusive nor meant to limit choice but";
    // 2020-21, then 2018-19
    for (const note of [
      `${clusters} intended to show logical course complements. These are not POSt requirements.`,
      `${clusters} intended to recommend logical course complements to the foundation and core courses.`,
    ]) {
      expect(creditsOf(page(note))).toEqual([0.5, null, null, null]);
    }
    expect(creditsOf(page("Students take all of these."))).toEqual([0.5, null, null, 1.5]);
    // The clusters end where the page goes back to numbered rules or stated amounts.
    const after = (rule: string) => creditsOf(`${page(clusters)}<p>${rule}</p>`).at(-1);
    expect(after("2. ESS461H1, ESS464H1")).toBe(1);
    expect(after("0.5 credit from ESS461H1, ESS464H1")).toBe(0.5);
    expect(after("ESS461H1, ESS464H1")).toBeNull();
  });

  it("is nothing for the lettered groups a page refers to (2021-22 ASSPE1253)", () => {
    const groups =
      "<p>Group 2A: ESS224H1, ESS241H1</p><p>Group 2B: ESS223H1/ENV233H, ESS312H1, GGR201H1</p>";
    const html =
      "<p>If you plan to become APGO certified, we suggest you consider the following courses; together they " +
      `fulfill groups 2A and 2B of the APGO requirements:</p>${groups}`;
    expect(clausesOf(html).slice(1).map((clause) => [clause.advisory, clause.credits]))
      .toEqual([[true, null], [true, null]]);
    expect(clausesOf(groups).map((clause) => [clause.advisory, clause.credits])).toEqual([[false, 1], [false, 1.5]]);
  });

  it("counts a list to choose among once, however its departments are separated (ERMAJ1056)", () => {
    const html =
      "<p>FRE382H5 and FRE380H5 / FRE383H5 ; 2.0 credits to be chosen among the FRE Language Teaching and " +
      "Learning courses: FRE325H5 , FRE351H5 , FRE352H5 ; JFL389H5 , JFL454H5 ; JLP388H5 (formerly JFL388H5 ); " +
      "1.5 credits to be chosen among the LTL Language Teaching and Learning courses: LTL380H5 , LTL382H5 , LTL383H5 .</p>";
    expect(creditsOf(html)).toEqual([4.5]);
    const fre = ["FRE382H5", "FRE380H5", "FRE325H5", "FRE351H5"];
    const ltl = ["LTL380H5", "LTL382H5", "LTL383H5"];
    expect(statuses(html, ...fre, "FRE352H5", "JFL389H5", ...ltl)).toEqual({ "0.0": "met" });
    expect(statuses(html, ...fre, "FRE352H5", "JFL389H5")).toEqual({ "0.0": "partial" });
    expect(statuses(html, ...fre, "JFL389H5", ...ltl)).toEqual({ "0.0": "partial" });
  });

  it("comes from the listed courses when the list has a name (ERSPE1092)", () => {
    const rule = "2.0 credits to be chosen among the <strong>FRE</strong> courses in Teaching and Learning";
    const html =
      `<p>3. ${rule}: ${link("FRE325H5")}, ${link("FRE352H5")}, ${link("FRE354H5")}; ` +
      `${link("JFL389H5")}, ${link("JFL454H5")}; ${link("JLP388H5")} (formerly ${link("JFL388H5")})</p>`;
    expect(creditsOf(html)).toEqual([2]);
    expect(statuses(html, "FRE210H1", "FRE245H1", "FRE246H1", "FRE272H1")).toEqual({ "0.0": "unmet" });
    expect(statuses(html, "FRE325H5", "FRE352H5", "FRE354H5", "FRE280H5")).toEqual({ "0.0": "partial" });
    expect(statuses(html, "FRE325H5", "FRE352H5", "JFL389H5", "JLP388H5")).toEqual({ "0.0": "met" });
    // Without a list the rule does mean any FRE course.
    expect(statuses("<p>3. 2.0 credits to be chosen among FRE courses</p>", "FRE280H5", "FRE299Y5", "FRE281H5"))
      .toEqual({ "0.0": "met" });
  });
});

describe("completion text with no conventional numbered course list", () => {
  it("checks the two subjects and senior course in the archived Near and Middle Eastern Civilizations minor", () => {
    const html = "<p>Four FCEs, including at least one 300+ series course. All four must be NMC and/or NML courses.</p>";
    const base = ["NMC101Y1", "NMC102Y1", "NML200Y1"];
    expect(progressOf(html, base.concat("NML300Y1"))).toMatchObject({ totalCredits: 4, percent: 100 });
    for (const other of ["NMC201Y1", "HIS300Y1", "NML300Y5", "NML300H1"]) {
      expect(progressOf(html, base.concat(other)).percent).toBeLessThan(100);
    }
  });

  it("keeps the literature and placement conditions open for manual confirmation", () => {
    const italian = "<p>(4 full courses or their equivalent)</p>" +
      "<p>Any 4 ITA courses (at least one full course equivalent must be a 300/400-level literature course)</p>";
    const french = "<p>(10 full courses or their equivalent):</p>" +
      "<p>This program has unlimited enrolment and no specific admission requirements. All students who have completed at least 4.0 full-course equivalents are eligible to enroll.</p>" +
      "<ul><li>FSL221Y1 (63%). Students exempted from FSL221Y1 may replace it with another course.</li><li>FSL321Y1</li></ul>";
    for (const html of [italian, french]) {
      expect(progressOf(html, ["ITA301Y1", "FSL221Y1"])).toMatchObject({ totalClauses: 1, metClauses: 0 });
      expect(progressOf(html, [], ["0.1"]).percent).toBe(100);
    }
    expect(progressOf("<p>This program has unlimited enrolment.</p>", []).totalClauses).toBe(0);
  });

  it("preserves worded subject weights and the manual exclusions in the Religion minor", () => {
    const html = "<p>(Four full courses or their equivalent)</p>" +
      "<p>1. One RLG FCE at the 100-level.</p><p>2. Two half-courses from the RLG 300+ series.</p>" +
      "<p>3. Four other RLG half-courses.</p><p>4. No cross-listed courses may be counted. JPR courses will be counted as Religion courses.</p>" +
      "<p>Pali, Sanskrit, Tibetan and Modern Hebrew courses will not count towards the program</p>";
    const courses = ["RLG100Y1", "RLG300H1", "JPR311H1", "RLG201H1", "RLG202H1", "RLG203H1", "RLG204H1"];
    expect(progressOf(html, courses)).toMatchObject({ totalCredits: 4, earnedCredits: 4, percent: 99 });
    expect(progressOf(html, courses, ["0.4", "0.5"]).percent).toBe(100);
    expect(progressOf(html, courses.slice(1), ["0.4", "0.5"]).percent).toBeLessThan(100);
  });

  it("applies a single stated section subtotal exactly once to unequal alternatives", () => {
    const html = "<p>(2.0 credits)</p><p>First Year (1.0 credit): BIO120H1; EEB125H1/MAT137Y1</p>" +
      "<p>Higher Years: BIO200Y1</p>";
    expect(progressOf(html, ["BIO120H1", "MAT137Y1"]).earnedCredits).toBe(1);
    expect(progressOf(html, ["BIO120H1"]).earnedCredits).toBe(0.5);
    expect(progressOf(html, ["BIO200Y1"], ["0.0"]).percent).toBe(100);
  });

  it("only credits an approval-dependent language block after confirmation", () => {
    const html = "<p>Total: 2.0 credits</p><p>2.0 FSL or FRE credits taught in French. " +
      "Only 0.5 credit taken outside of FRE or FSL courses may be accepted, and must be pre-approved.</p>";
    expect(progressOf(html, ["FSL200Y1", "FRE200Y1"]).earnedCredits).toBe(0);
    expect(progressOf(html, [], ["0.1"]).earnedCredits).toBe(2);
  });
});
