import { describe, expect, it } from "vitest";
import { evaluateProgram, type DegreeProgram } from "@better-ttb/shared";
import { campusProgram } from "../../../../tools/campus-calendar";
import { resolveUtscCoops } from "../../../../tools/campus-utsc";

function program(html: string, title = "MAJOR PROGRAM IN HUMAN BIOLOGY (SCIENCE)", body = "") {
  return campusProgram("utsc", {
    drupal_internal__nid: 1, title, changed: "", path: { alias: "/program/test" },
    field_post_code: "SCMAJ0215", field_completion_req: { value: html }, body: { value: body },
  });
}

function requirements(p: DegreeProgram) {
  return p.completion!.sections.flatMap(s => s.clauses).filter(c => !c.advisory);
}

function progress(p: DegreeProgram, ...codes: string[]) {
  return evaluateProgram(p, Object.fromEntries(codes.map(code => [code, null])), new Set());
}

describe("Scarborough calendar", () => {
  it("SCSPE0351A keeps each year after the first in the same paragraph", () => {
    const p = program(`<p><strong>Second Year: 5.0 credits</strong><br>CHMB55H3
      <br><br><strong>Third Year: 4.0 credits</strong><br>EESC03H3 Geographic Information Systems and Remote Sensing
      <br><strong>Fourth Year: 2.0 credits</strong><br>EESC37H3 Structural Geology</p>`);
    expect(p.completion!.sections.map(s => s.credits)).toEqual([5, 4, 2]);
    expect(progress(p, "CHMB55H3")).toMatchObject({ metClauses: 1, totalClauses: 3 });
    expect(progress(p, "CHMB55H3", "EESC03H3", "EESC37H3").metClauses).toBe(3);
  });

  it("SCMIN1688 starts a requirement even when only the number is bold", () => {
    const p = program(`<p>1. Introductory programming courses, 1.0 credit as follows:<br>CSCA08H3<br>CSCA48H3
      <br><strong>2.</strong> <strong>Basic mathematics courses, 0.5 credit from the following:</strong>
      <br>CSCA67H3 Discrete Mathematics<br>MATA22H3 Linear Algebra
      <br><strong>3.</strong><strong>Intermediate programming, systems, and theory courses, 1.5 credits from the following:</strong>
      <br>CSCB07H3<br>CSCB09H3<br>CSCB20H3<br>CSCB36H3</p>`);
    expect(requirements(p).map(c => c.index)).toEqual(["1", "2", "3"]);
    expect(progress(p, "CSCA08H3", "CSCA48H3")).toMatchObject({ metClauses: 1, totalClauses: 3 });
  });

  it("SCMAJ0215 requires introductory chemistry I even with both alternatives", () => {
    const p = program(`<p><strong>Program Requirements:<br></strong>This program consists of 8.5 credits.</p>
      <p><strong>2. 1.0 Credit in Introductory Chemistry Courses</strong>
      <br><a href="/course/CHMA10H3">CHMA10H3</a> Introductory Chemistry I: Structure and Bonding
      <br>[CHMA11H3 Introductory Chemistry II: Reactions and Mechanisms or CHMA12H3 Advanced General Chemistry]</p>`);
    expect(progress(p, "CHMA11H3", "CHMA12H3").metClauses).toBe(0);
    for (const second of ["CHMA11H3", "CHMA12H3"]) {
      expect(progress(p, "CHMA10H3", second)).toMatchObject({ metClauses: 1, totalCredits: 8.5, earnedCredits: 1 });
    }
  });

  it("SCSPE1660 separates the total from the required courses and groups titled pairs", () => {
    const p = program(`<p>This program requires 15.5 credits as follows:<br><strong>First Year:</strong>
      <br>CHMA10H3 Introductory Chemistry I<br>[CSCA08H3 Introduction to Computer Science or CSCA20H3 Introduction to Programming]
      <br><strong>Second Year</strong><br>MATB41H3 Calculus III</p>`);
    expect(progress(p, "CHMA10H3", "CSCA20H3", "MATB41H3")).toMatchObject({
      metClauses: 2, totalClauses: 2, totalCredits: 15.5, earnedCredits: 1.5,
    });
    expect(progress(p, "CHMA10H3", "MATB41H3").metClauses).toBe(1);
  });

  it("SCMAJ1160 counts the laboratory course and keeps its label", () => {
    const p = program("<p><strong>2. Laboratory Methods (0.5 credit)</strong><br>PSYB70H3 Methods in Psychological Science</p>");
    expect(requirements(p)[0]?.text).toContain("Laboratory Methods (0.5 credit)");
    expect(progress(p, "PSYB70H3").metClauses).toBe(1);
    expect(progress(p, "PSYA01H3").metClauses).toBe(0);
  });

  it("SCMAJ1688 keeps an official heading without charging its credits twice", () => {
    const p = program(`<p><strong>1. A-level courses (1.0 credit)</strong><br><a>CSCA08H3</a> Introduction to Computer Science
      <br><a>CSCA48H3</a> Introduction to Computer Science II</p>
      <p>4. CSC electives (1.0 credit)<br>1.0 credits in any C- or D-level CSC courses.</p>`);
    expect(requirements(p).map(c => c.credits)).toEqual([1, 1]);
    expect(requirements(p)[0]?.text).toContain("A-level courses (1.0 credit)");
    expect(progress(p, "CSCC01H3", "CSCC09H3").metClauses).toBe(1);
    expect(progress(p, "CSCC01H3", "CSCB09H3").metClauses).toBe(0);
  });

  it("SCMIN2030 continues one choice across three paragraphs", () => {
    const p = program(`<p>2. Public Law Electives (1.5 credits from the following):</p>
      <p>POLC30H3<br>POLC33H3</p><p>POLC34H3</p><p>POLD46H3</p>`);
    expect(progress(p, "POLC30H3", "POLC34H3", "POLD46H3")).toMatchObject({ metClauses: 1, totalClauses: 1 });
    expect(progress(p, "POLC30H3", "POLC34H3").metClauses).toBe(0);
  });

  it("SCMAJ0215 separates the compulsory zero-credit project from the choice", () => {
    const p = program(`<p>7. 0.5 Credit of C-Level Courses<br>Choose From:<br>BIOC10H3 Cell Biology<br>BIOC15H3 Genetics
      <br>BIOC90H3 Integrative Multimedia Documentary Project (CR/NCR 0.0 credit)*
      <br>*<strong>Note</strong>: Completion of BIOC90H3 is a graduation requirement for students in this program.</p>`);
    expect(requirements(p).map(c => c.credits)).toEqual([0.5, 0]);
    expect(progress(p, "BIOC10H3", "BIOC15H3").metClauses).toBe(1);
    expect(evaluateProgram(p, { BIOC10H3: 0.5, BIOC90H3: 0 }, new Set())).toMatchObject({ metClauses: 2, earnedCredits: 0.5 });
  });

  it("SCMAJ0215 keeps codes mentioned in advice out of the math choice", () => {
    const p = program(`<p>4. 0.5 Credit in Mathematics or Statistics<br>Choose From:<br>MATA29H3 Calculus I<br>PSYA06H3 Data Analysis
      <br>*Note: We recommend students only consider PSYA06H3 if taking PSYA01H3 or PSYA02H3.</p>`);
    expect(progress(p, "PSYA01H3").metClauses).toBe(0);
    expect(progress(p, "PSYA06H3")).toMatchObject({ totalClauses: 1, metClauses: 1 });
  });

  it("SCSPE2432A keeps professional designation advice out of degree requirements", () => {
    const p = program(`<p>At least 0.5 credit at the D-level course from:<br>MGAD20H3 Advanced Auditing<br>MGAD40H3 Management Control Systems<br><br><strong>Notes:</strong><br>
      <strong>2. The Chartered Professional Accountancy (CPA) requirements:</strong><br>
      Students interested in the CPA designation must also complete: MGAD40H3 Management Control Systems.</p>
      <p>Students are strongly advised to refer to the CPA Ontario website. This website will have the designation's specified minimum grade and the updated program requirements.</p>`);
    expect(progress(p, "MGAD20H3")).toMatchObject({ metClauses: 1, totalClauses: 1 });
    expect(p.completion!.sections.flatMap(s => s.clauses)).toContainEqual(
      expect.objectContaining({ advisory: true, text: expect.stringContaining("CPA Ontario") }),
    );
  });

  it("SCCER1070 respects the exception after the Finance pool", () => {
    const p = program(`<p>2. 1.5 additional credits, at the C- or D-level, in Finance (MGF) courses offered by the Department of Management.*
      <br>*Note: MGFC10H3 cannot be used to towards the completion of this Certificate.</p>`);
    expect(progress(p, "MGFC10H3").earnedCredits).toBe(0);
    expect(progress(p, "MGFC30H3").earnedCredits).toBe(0.5);
  });

  it("SCMIN0652 checks the upper-year minimum within the history total", () => {
    const p = program(`<p>Program Requirements<br>Students must complete 4.0 credits in History,
      of which at least 1.0 credit must be at the C- and/or D-level.</p>`);
    const lower = ["HISB40H3", "HISB41H3", "HISB42H3", "HISB43H3", "HISB44H3", "HISB45H3"];
    expect(progress(p, ...lower, "HISB46H3", "HISC01H3")).toMatchObject({ metClauses: 1, totalClauses: 2 });
    expect(progress(p, ...lower, "HISD46H3", "HISC01H3")).toMatchObject({ metClauses: 2, totalCredits: 4, earnedCredits: 4 });
  });

  it("SCSPE1160 keeps the D-level minimum inside the C/D minimum", () => {
    const p = program(`<p>Program Requirements<br>The Program requires completion of 13.0 credits,
      including at least 4.0 credits at the C- or D-level, of which at least 1.0 credit must be at the D-level:</p>
      <p>1. Introduction to Psychology (1.0 credit)<br>PSYA01H3<br>PSYA02H3</p>`);
    expect(requirements(p)[0]?.req).toMatchObject({ kind: "allOf", items: [
      { kind: "coverage", credits: 4, levels: [300, 400] }, { kind: "coverage", credits: 1, levels: [400] },
    ] });
  });

  it("SCMAJ2086G and SCSPE1376 keep year headings and totals out of the checklist", () => {
    const p = program(`<p>The Program requires completion of 14.0 credits as follows:</p>
      <p><strong>Second Year<br>3.0 credits</strong><br>3. 0.5 credit from the following:</p>
      <p>HLTB50H3<br>HLTB60H3</p>`);
    expect(progress(p, "HLTB50H3")).toMatchObject({ totalCredits: 14, metClauses: 1, totalClauses: 1 });
    expect(p.completion!.sections.at(-1)?.label).toContain("Second Year");
  });

  it("SCSPEJOU keeps a starred course and separates the starred fourth-year pool", () => {
    const p = program(`<p>*JOUB11H3 News Reporting<br>*A minimum grade of 60% is required in these courses.
      <br>4. Fourth Year (3.0 credits):<br>* 2.5 credits at the C- or D-level in MDS or JOU courses,
      of which at least 0.5 credit must be at the D-level.<br>JOUD10H3</p>`);
    expect(requirements(p).map(c => c.credits)).toEqual([0.5, null, 2.5, 0.5]);
    expect(progress(p, "JOUB11H3", "JOUD10H3").metClauses).toBe(2);
  });

  it("SCMAJNME and SCSPEJOU clean joint titles and preserve body restrictions", () => {
    const p = program("<p>1. BIOA01H3</p>", "MAJOR (JOINT) PROGRAM IN NEW MEDIA STUDIES (ARTS)",
      "<p>The Major program in Biology (Science) cannot be combined with any other Major program offered by the Department of Biological Sciences.</p>");
    expect(p.name).toBe("New Media Studies Major (Joint)");
    expect(p.completion!.sections.flatMap(s => s.clauses).some(c => c.req?.kind === "text" && c.text.includes("cannot be combined"))).toBe(true);
    expect(program("<p>1. JOUB11H3</p>", "SPECIALIST (JOINT) PROGRAM IN JOURNALISM (ARTS)").name).toBe("Journalism Specialist (Joint)");
  });

  it("SCCER1060 keeps CR/NCR restrictions and normalizes doubled spaces", () => {
    const p = program("<p>1. MGEC11H3</p>", "CERTIFICATE IN ECONOMICS WITHIN MANAGEMENT AND INTERNATIONAL  BUSINESS",
      "<p>Courses for which students have selected the CR/NCR option, cannot be used towards the completion of this Certificate</p>");
    expect(p.name).toBe("Economics within Management and International Business Certificate");
    expect(p.completion!.sections[0]?.clauses.at(-1)?.text).toContain("CR/NCR option");
  });

  it("SCSPE2432B puts Co-op before the subject in the picker", () => {
    const p = program("<p>1. MGEC11H3</p>", "SPECIALIST (CO-OPERATIVE) PROGRAM IN MANAGEMENT AND ACCOUNTING (BACHELOR OF BUSINESS ADMINISTRATION)");
    expect(p.name).toBe("Co-op Management and Accounting Specialist");
  });

  it("SCMAJ0361C links the unique base major and skips extra work terms", () => {
    const base = program("<p>Students must complete 9.0 credits as follows:<br>CHMA10H3 Introductory Chemistry I</p>",
      "MAJOR PROGRAM IN ENVIRONMENTAL CHEMISTRY (SCIENCE)");
    const coop = program(`<p>Academic Program Requirements<br>Students must complete the program requirements as described in the Major in Environmental Chemistry.
      <br>Planning Your Co-op Work Terms &amp; Academics<br>To be eligible for their first work term, students must have completed at least 7.0 credits.
      <br>Co-op Course Requirements<br>Required Work Term Courses:<br>COPC01H3 (First work term)
      <br>Additional Work Terms &amp; Courses:<br>COPC04H3 (Fourth work term)</p>`, "MAJOR (CO-OPERATIVE) PROGRAM IN ENVIRONMENTAL CHEMISTRY (SCIENCE)");
    expect(coop.completion!.totalCredits).toBeNull();
    expect(progress(coop, "COPC01H3").metClauses).toBeLessThan(requirements(coop).length);
    resolveUtscCoops([coop, base]);
    expect(coop.courseCodes).toContain("CHMA10H3");
    expect(progress(coop, "COPC01H3", "CHMA10H3")).toMatchObject({ metClauses: 2, totalClauses: 2, totalCredits: 9 });
  });

  it("SCSPE0510C follows the stream in its title when the page only names the subject", () => {
    const text = "<p>Students must complete the program requirements as described in the Specialist Program in Computer Science.</p>";
    const coop = program(text, "SPECIALIST (CO-OPERATIVE) PROGRAM IN COMPUTER SCIENCE - Comprehensive Stream (SCIENCE)");
    const unnamed = program(text, "SPECIALIST (CO-OPERATIVE) PROGRAM IN COMPUTER SCIENCE (SCIENCE)");
    const streams = [["Comprehensive", "CSCD37H3"], ["Software Engineering", "CSCD01H3"]].map(([stream, code]) =>
      program(`<p>${code}</p>`, "SPECIALIST PROGRAM IN COMPUTER SCIENCE - " + stream + " Stream (SCIENCE)"));
    resolveUtscCoops([coop, unnamed, ...streams]);
    expect(progress(coop, "CSCD37H3")).toMatchObject({ metClauses: 1, totalClauses: 1 });
    expect(progress(coop, "CSCD01H3").metClauses).toBe(0);
    expect(requirements(unnamed)[0]?.req?.kind).toBe("text");
    expect(progress(unnamed, "CSCD37H3").metClauses).toBe(0);
  });

  it("SCSPE1150C keeps a calculus sequence intact across a line break", () => {
    const p = program(`<p>3. 1.0 Credit in Mathematics<br>Choose from:<br>
      [MATA29H3 Calculus I for the Life Sciences and MATA35H3 Calculus II for Biological Sciences] or
      <br>[MATA30H3 Calculus I for Physical Sciences and MATA36H3 Calculus II for Physical Sciences]</p>`);
    expect(progress(p, "MATA29H3", "MATA36H3").metClauses).toBe(0);
    expect(progress(p, "MATA30H3", "MATA36H3").metClauses).toBe(1);
  });

  it("SCMAJ1160M permits either distribution but requires courses from both groups", () => {
    const p = program(`<p>5. Psychosocial and Psychobiological Breadth (1.5 credits):
      <br>Students are required to take 1.0 credit from one group and 0.5 credit from the other group:
      <br>Psycho-Social Grouping:<br>PSYB38H3<br>PSYC15H3<br>PSYC17H3
      <br>Psycho-Biological Grouping:<br>PSYB55H3<br>PSYC31H3</p>`);
    expect(progress(p, "PSYB38H3", "PSYC15H3", "PSYC17H3").metClauses).toBe(0);
    expect(progress(p, "PSYB38H3", "PSYC15H3", "PSYC31H3").metClauses).toBe(1);
    expect(progress(p, "PSYB38H3", "PSYB55H3", "PSYC31H3").metClauses).toBe(1);
  });

  it("SCCER1050 links only the requested levels of the elective table", () => {
    const p = program(`<p>2. At least 0.5 credit at the A- or B-level, from the list of electives in Table 1 below</p>
      <table><tr><td>A-level</td><td><p>EESA07H3, EESA11H3</p></td></tr>
      <tr><td>B-level</td><td>ANTB01H3, ANTB64H3</td></tr>
      <tr><td>D-level</td><td>ESTD19H3, POLD89H3</td></tr></table>`);
    expect(progress(p, "POLD89H3").metClauses).toBe(0);
    expect(progress(p, "ANTB64H3")).toMatchObject({ metClauses: 1, totalClauses: 1 });
  });

  it("SCMAJ1126 counts a named minimum inside a larger studio art pool", () => {
    const p = program(`<p>3. 2.5 additional credits in VPSB-level, of which 1.0 credits must be from the following:
      <br>VPSB58H3 Video Art<br>VPSB59H3 Sculpture<br>VPSB70H3</p>`);
    const other = ["VPSB01H3", "VPSB02H3", "VPSB03H3"];
    expect(progress(p, ...other, "VPSB04H3", "VPSB58H3").metClauses).toBe(0);
    expect(progress(p, ...other, "VPSB58H3", "VPSB59H3")).toMatchObject({ metClauses: 1, earnedCredits: 2.5 });
  });

  it("SCSPEPMD requires a marked research option only once", () => {
    const p = program(`<p>8. 1.0 credit from the following D-level HLT courses, including at least one *research-based course:
      <br>HLTD02H3 Health Research Seminar (*research-based course)<br>HLTD80H3 Critical Health Education
      <br>HLTD81H3 Health Professions Education</p><p>Recommended Course Sequence<br>Fourth Year
      <br>1.0 credit from the following that includes at least one *research-based course:<br>HLTD02H3<br>HLTD80H3</p>`);
    expect(progress(p, "HLTD80H3", "HLTD81H3").metClauses).toBe(0);
    expect(progress(p, "HLTD02H3", "HLTD81H3")).toMatchObject({ metClauses: 1, totalClauses: 1 });
  });

  it("SCSPE0455 uses the stream total instead of the core or a neighbouring stream", () => {
    const p = program(`<p>The program requirements comprise a core of 17 courses (8.5 credits), common to all streams
      and additional requirements which depend on the stream, for a total of 27 courses (13.5 credits).</p>
      <p>Core (8.5 credits)<br>2. A-level courses (0.5 credit)<br>CSCA08H3</p>
      <p>Information Systems Stream<br>This stream requires a total of 29 courses (14.5 credits).</p>`);
    expect(progress(p, "CSCA08H3")).toMatchObject({ totalCredits: 14.5, totalClauses: 1, metClauses: 1 });
  });

  it("SCSPE1995 includes both fourth-year choices in the stated chemistry amount", () => {
    const p = program(`<p>1.5 credits in D-level CHM courses<br>including<br>0.5-1.0 credits from the following:
      <br>CHMD90Y3 Directed Research<br>CHMD91H3 Directed Research<br>and<br>0.5 credit from the following:
      <br>BIOD12H3 Protein Homeostasis<br>CHMD69H3 Chemical Elements in Living Systems</p>`);
    expect(progress(p, "CHMD90Y3", "CHMD69H3")).toMatchObject({ earnedCredits: 1.5, totalClauses: 1, metClauses: 1 });
    expect(progress(p, "CHMD91H3", "CHMD69H3").metClauses).toBe(0);
    expect(progress(p, "CHMD90Y3", "CHMD91H3").metClauses).toBe(0);
  });
});
