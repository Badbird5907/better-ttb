import { evaluateProgram } from "@better-ttb/shared";
import { describe, expect, it } from "vitest";
import { campusProgram } from "../../../../tools/campus-calendar";

function program(html: string, body = "") {
  return campusProgram("utsc", {
    drupal_internal__nid: 1, title: "MAJOR PROGRAM IN BIOLOGY (SCIENCE)", changed: "",
    path: { alias: "/program/test" }, field_post_code: "SCMAJ0215",
    field_completion_req: { value: html }, body: { value: body },
  });
}

function rules(html: string, body = "") {
  return program(html, body).completion!.sections.flatMap(s => s.clauses).filter(c => !c.advisory);
}

function progress(html: string, codes: string, checks: string[] = []) {
  const p = program(html);
  const completed = Object.fromEntries(codes.split(" ").filter(Boolean).map(code => [code, null]));
  return evaluateProgram(p, completed, new Set(checks));
}

describe("Scarborough course lists", () => {
  it("SCMIN1688 separates the math and intermediate choices and credits each independently", () => {
    const html = `<p>1. Introductory programming courses, 1.0 credit as follows:<br>CSCA08H3<br>CSCA48H3
      <br><strong>2.</strong> <strong>Basic mathematics courses, 0.5 credit from the following:</strong>
      <br>CSCA67H3 Discrete Mathematics<br>MATA22H3 Linear Algebra
      <br><strong>3.</strong><strong>Intermediate programming, systems, and theory courses, 1.5 credits from the following:</strong>
      <br>CSCB07H3<br>CSCB09H3<br>CSCB20H3<br>CSCB36H3</p>`;
    const core = "CSCA08H3 CSCA48H3";
    const other = "CSCB07H3 CSCB09H3 CSCB36H3";
    expect(progress(html, core + " " + other).clauses["0.1"]?.status).toBe("unmet");
    expect(progress(html, core + " CSCA67H3 CSCB07H3 CSCB09H3").clauses["0.2"]?.status).toBe("partial");
    expect(progress(html, core + " CSCA67H3 " + other).clauses).toMatchObject({
      "0.1": { status: "met", earnedCredits: 0.5 }, "0.2": { status: "met", earnedCredits: 1.5 },
    });
  });

  it.each([
    ["SCMIN2049", "Electives (2.0 credits from the following courses, including at least 1.0 credit at the C or D-level):",
      "CLAA05H3 CLAB09H3 CLAB20H3 HCSB03H3", "CLAA05H3 CLAB09H3 CLAC01H3 CLAC02H3"],
    ["SCSPE1172", "1.0 credit from the following (at least 0.5 credit must be at the C-level):",
      "BIOB11H3 CHMB41H3", "BIOB11H3 NROC61H3"],
    ["SCMAJ1909", "1.5 credits from FLM courses and/or from the courses listed below, of which at least 1.0 credit must be at the C- or D-level, with a minimum of 0.5 credit at the D-level:",
      "FLMB71H3 FLMC55H3 FLMC56H3", "FLMB71H3 FLMC55H3 FLMD93H3"],
    ["SCMAJPUBP", "3.0 credits from the following list; of these, 2.0 credits must be at the C- or D-level and an additional 0.5 credits at the D-level.",
      "CITB04H3 POLB50H3 POLC12H3 POLC13H3 POLC36H3 POLD50H3", "CITB04H3 CITC03H3 POLC12H3 POLC13H3 POLC36H3 POLD50H3"],
  ])("%s applies the level minima within the list", (_, heading, wrong, valid) => {
    const list = [...new Set((wrong + " " + valid).split(" "))].join("<br>");
    const html = `<p>4. ${heading}<br>${list}</p>`;
    expect(progress(html, wrong).metClauses).toBe(0);
    expect(progress(html, valid)).toMatchObject({ metClauses: 1, totalClauses: 1 });
  });

  it("SCMAJ0215 needs approval only when the supervised study is used", () => {
    const html = `<p>0.5 credit from the following:<br>BIOD29H3<br>
      BIOD95H3 Supervised Study in Biology (topic must be human-related and approved by the program supervisor)</p>`;
    expect(progress(html, "BIOD95H3").metClauses).toBe(0);
    expect(JSON.stringify(rules(html)[0]?.req)).toContain("approved by");
    expect(progress(html, "BIOD29H3")).toMatchObject({ metClauses: 1, totalClauses: 1 });
  });

  it("SCMINAGS keeps the lead course compulsory before a choice of two", () => {
    const html = `<p>3. 1.5 credits in Aging and Society in Practice as follows:<br>HLTC22H3 Health, Aging, and the Life Cycle
      <br>and two of the following:<br>HLTC19H3<br>HLTC42H3<br>HLTC43H3</p>`;
    expect(progress(html, "HLTC19H3 HLTC42H3 HLTC43H3").earnedCredits).toBe(1);
    expect(progress(html, "HLTC22H3 HLTC42H3 HLTC43H3")).toMatchObject({ metClauses: 2, totalClauses: 2, earnedCredits: 1.5 });
  });

  it("SCSPE0506 reserves both group minima before choosing the balance", () => {
    const html = `<p>2. 2.0 credits from the following, including at least 0.5 credit from Group A and at least 1.0 credit from Group B:
      <br>Group A – Applied Linguistics<br>LINB18H3<br>LINB20H3<br>LINB60H3
      <br>Group B - Psycholinguistics and Computational Linguistics<br>LINB19H3<br>LINB29H3<br>LINB30H3<br>LINC35H3</p>`;
    expect(progress(html, "LINB18H3 LINB20H3 LINB60H3 LINB19H3").earnedCredits).toBe(1.5);
    expect(progress(html, "LINB19H3 LINB29H3 LINB30H3 LINC35H3").metClauses).toBe(0);
    expect(progress(html, "LINB18H3 LINB20H3 LINB19H3 LINB29H3").metClauses).toBe(1);
  });

  it("SCSPE24320 and SCSPE2432Q keep trailing open strategy alternatives at the stated levels", () => {
    const html = `<p>7. Elective Courses – 0.5 credit from:<br>MGEC11H3<br>MGEC41H3<br>or any B-, C- or D-level Strategy course (MGS)</p>`;
    expect(progress(html, "MGSB22H3").metClauses).toBe(1);
    const senior = html.replace("B-, ", "");
    expect(progress(senior, "MGSB22H3").metClauses).toBe(0);
    expect(progress(senior, "MGSC14H3").metClauses).toBe(1);
    expect(progress(senior, "MGEC41H3").metClauses).toBe(1);
  });

  it("SCSPE0510 keeps abbreviated theory options for confirmation and the weighted multi-subject elective separate", () => {
    const html = `<p>8. Electives from courses related to the theory of computing (0.5 credit)<br>Choose from:
      <br>MATC09H3<br>MATC32H3<br>CSC438H Computability and Logic<br>CSC448H Formal Languages and Automata
      <br>CSC465H Formal Methods in Software Design<br>9. CSC, MAT, or STA elective (0.5 credit)
      <br>Any C- or D-level CSC, MAT, or STA course, excluding MATC82H3, MATC90H3, STAC32H3, STAC53H3 and STAD29H3.</p>`;
    for (const code of ["CSC438H", "CSC448H", "CSC465H"]) expect(JSON.stringify(rules(html)[0]?.req)).toContain(code);
    expect(progress(html, "CSC438H1 STAC32H3").metClauses).toBe(0);
    expect(progress(html, "CSC438H1 STAC50H3", ["0.0"])).toMatchObject({ metClauses: 2, totalClauses: 2, earnedCredits: 1 });
    expect(progress(html, "MATC09H3 STAC50H3").metClauses).toBe(2);
  });

  it("SCMIN1423 allows another upper-level astronomy course but still requires both named courses", () => {
    const html = `<p>1.5 credits from the following:<br>ASTB23H3<br>ASTC25H3
      <br>[ASTC02H3 Practical Astronomy: Instrumentation and Data Analysis or any other AST C- or D-level course]</p>`;
    expect(progress(html, "ASTB23H3 ASTC25H3 ASTD33H3").metClauses).toBe(1);
    expect(progress(html, "ASTB23H3 ASTC25H3 ASTB03H3").metClauses).toBe(0);
    expect(progress(html, "ASTB23H3 ASTC02H3 ASTD33H3").metClauses).toBe(0);
  });
});

describe("Scarborough restrictions and substitutions", () => {
  it("SCCER1080 applies the footnote even when the overview is the entire pool", () => {
    const html = `<p>Students must complete 2.0 credits at the C- or D-level in human resources/organizational behaviour (MGH) courses offered by the Department of Management.</p>
      <p>*Note: MGHC02H3 cannot be used to towards the completion of this Certificate.</p>`;
    const other = "MGHC53H3 MGHD14H3 MGHD24H3 ";
    expect(progress(html, other + "MGHC02H3")).toMatchObject({ earnedCredits: 1.5, metClauses: 0 });
    expect(progress(html, other + "MGHD25H3")).toMatchObject({ earnedCredits: 2, metClauses: 1, totalClauses: 1 });
    expect(rules(html, "<p>Courses for which students have selected the CR/NCR option cannot be used towards the completion of this Certificate.</p>").at(-1)?.req?.kind).toBe("text");
    expect(rules("<p>*Note: MGHC02H3 cannot be used towards the completion of this Certificate.</p>")[0]?.req?.kind).toBe("text");
  });

  it("SCSPE0133 keeps core courses and bracketed exclusions out of the C minimum", () => {
    const html = `<p>1. 3.0 credits in Economics for Management Studies:<br>MGEC06H3<br>MGEC11H3<br>and<br>
      2.0 credits in Economics for Management Studies courses including at least 1.0 credit at the C-level [excluding MGEC91H3, MGEC92H3, and MGEC93H3].</p>`;
    const other = "MGEC06H3 MGEC11H3 MGEC31H3 MGED25H3 MGED63H3 ";
    expect(progress(html, other + "MGEC92H3").clauses["0.1"]).toMatchObject({ status: "partial", earnedCredits: 1.5 });
    expect(progress(html, other + "MGEC41H3").metClauses).toBe(2);
  });

  it("SCMIN2156 allows only the two stated A courses in additional French", () => {
    const html = `<p>2. Additional 2.0 credits in French<br>Notes:<br>
      1. At the A-level, only FREA01H3 and FREA02H3 may be counted towards the program completion requirements.</p>`;
    const other = "FREB44H3 FREC54H3 FREC57H3 ";
    expect(progress(html, other + "FREA96H3").earnedCredits).toBe(1.5);
    expect(progress(html, other + "FREA02H3").metClauses).toBe(1);
  });

  it("SCMIN1030A counts the retired C option and leaves the double negative for review", () => {
    const html = `<p>2. 3.0 credits in Biology*, of which at least 1.0 credit must be at the C- or D-level.
      <br>**(NROC34H3) may be used toward fulfilling this requirement.
      <br>**Neither BIOA11H3 or BIOA12H3 may not be used towards fulfilling this requirement.</p>`;
    const other = "BIOB10H3 BIOB11H3 BIOB34H3 BIOB50H3 BIOC15H3 ";
    expect(progress(html, other + "NROC34H3")).toMatchObject({ metClauses: 1, totalClauses: 2, earnedCredits: 3 });
    expect(progress(html, other + "BIOA11H3").metClauses).toBe(0);
    expect(progress(html, other.replace("BIOB34H3", "BIOC17H3") + "BIOA11H3").earnedCredits).toBe(2.5);
  });

  it("SCMIN0226 and SCMIN1077 retain abbreviated bans and incompatible combinations", () => {
    const english = `<p>2. 1.0 additional credit in ENG or FLM courses<br>
      The following courses do not count towards any English programs: ENG100H, ENG185Y.</p>`;
    expect(progress(english, "ENG100H1 FLMB75H3").earnedCredits).toBe(0.5);
    expect(progress(english, "ENGB27H3 FLMB75H3").earnedCredits).toBe(1);
    const astro = `<p>ASTA01H3<br>ASTB03H3<br>*ASTB03H3 cannot be taken in combination with any other AST course in the program.</p>`;
    expect(rules(astro).at(-1)?.req?.kind).toBe("text");
    expect(progress(astro, "ASTA01H3 ASTB03H3")).toMatchObject({ metClauses: 1, totalClauses: 2 });
  });

  it("SCSPE0815 excludes unused alternatives within the cited section range", () => {
    const html = `<p>5. Technology, Society, and Ethics course (0.5 credit)<br>CSCD03H3<br>PHLB18H3
      <br>6. Additional required courses (0.5 credit)<br>CSCC11H3
      <br>7. Additional 0.5 credits from D-level CSC courses not listed in sections 5-6.</p>`;
    const other = "PHLB18H3 CSCC11H3 ";
    expect(progress(html, other + "CSCD03H3").metClauses).toBe(2);
    expect(progress(html, other + "CSCD18H3").metClauses).toBe(3);
    expect(rules(html.replace("5-6", "1-6")).at(-1)?.req?.kind).toBe("text");
  });

  it("SCMAJ2156 accepts unused French subject choices but no double counting", () => {
    const html = `<p>2. 0.5 credit in Linguistics:<br>FREB08H3<br>FREB44H3<br>3. 0.5 credit in Culture:<br>FREB27H3<br>FREB28H3
      <br>4. 0.5 credit in French Literature taken from the following:<br>FREB35H3<br>FREC57H3
      <br>5. 1.0 credit in French Linguistics, French Culture or Literature (where not already taken) or from the list below:<br>FREB11H3<br>FREC10H3<br>FREC11H3</p>`;
    const other = "FREB44H3 FREB27H3 FREB35H3 FREB08H3";
    expect(progress(html, other).earnedCredits).toBe(2);
    expect(progress(html, other + " FREC57H3").metClauses).toBe(4);
  });

  it("SCMAJ1909 can spend unused component electives on the last credit", () => {
    const html = `<p>3. 0.5 credit from FLM courses and/or from the courses listed below:<br>FLMC55H3<br>FLMC95H3<br>ENGC04H3
      <br>4. 1.0 additional credit, either from unused courses from the list above in component 3 of the program requirements, and/or from the following:
      <br>ENGC41H3<br>ENGC54H3<br>ENGC79H3</p>`;
    expect(progress(html, "FLMC55H3 ENGC04H3").earnedCredits).toBe(1);
    expect(progress(html, "FLMC55H3 FLMC95H3 ENGC04H3").metClauses).toBe(2);
  });

  it("SCMIN0242 accepts each explicitly allowed philosophy substitute", () => {
    const html = `<p>4. 2.0 additional credits in Philosophy courses*:<br>
      *HLTA02H3 and MATC09H3 can be counted for the purpose of fulfilling this general philosophy credit requirement.</p>`;
    for (const code of ["HLTA02H3", "MATC09H3"]) expect(progress(html, "PHLA10H3 PHLB20H3 PHLB81H3 " + code).metClauses).toBe(1);
    expect(progress(html, "PHLA10H3 PHLB20H3 PHLB81H3 HLTA03H3").metClauses).toBe(0);
  });

  it("SCMAJ0133 binds exclusions and the C minimum to MGE before allowing a capped department option", () => {
    const html = `<p>2. 3.0 additional credits in MGE courses, including:<br>
      1. At least 1.5 credits at the C-level or higher [excluding MGEA01H3, MGEA05H3, MGEB01H3, MGEB05H3, MGEC91H3, MGEC92H3, and MGEC93H3]<br>
      2. Students may use up to 1.0 credit in any courses offered by the following departments: the Department of English, and the Department of Philosophy, to be counted at the A or B-level toward this requirement.</p>`;
    const valid = "MGEC08H3 MGEC31H3 MGEC41H3 MGEC61H3 MGEC71H3 PHLA10H3";
    expect(progress(html, valid).metClauses).toBe(1);
    expect(progress(html.replace("higher", "above"), valid).metClauses).toBe(1);
    expect(progress(html, "MGEA01H3 MGEA05H3 MGEB01H3 MGEB05H3 MGEC91H3 MGEC92H3 MGEC93H3").earnedCredits).toBe(0);
    expect(progress(html, "MGEC08H3 MGEC31H3 MGEC41H3 PHLA10H3 PHLA11H3 ENGA01H3").earnedCredits).toBe(2.5);
  });

  it("SCMAJ0133 keeps the substitute pair together and asks about timing only for that path", () => {
    const html = `<p>1. Required courses (1.5 credits)<br>MATA34H3<br>MGEA02H3<br>MGEA06H3
      <br>Note: Students who take MGEA01H3 and MGEA05H3 and then decide to apply to this program will be permitted to substitute MGEA01H3 and MGEA05H3 for [MGEA02H3 &amp; MGEA06H3]. However, these students will be required to complete MATA34H3 before registering in MGEB02H3.</p>`;
    expect(progress(html, "MATA34H3 MGEA02H3 MGEA06H3").metClauses).toBe(1);
    expect(progress(html, "MATA34H3 MGEA01H3 MGEA05H3")).toMatchObject({ metClauses: 0, earnedCredits: 1.5 });
    expect(progress(html, "MATA34H3 MGEA01H3 MGEA06H3").earnedCredits).toBeLessThan(1.5);
    expect(JSON.stringify(rules(html)[0]?.req)).toContain("before registering");
  });

  it.each([
    ["SCMAJ1126", "2.5 additional credits in VPSB-level, of which 1.0 credits must be from the following:<br>VPSB58H3<br>VPSB59H3<br>VPSB70H3<br>* Students may use up to 0.5 VPHB-level or 0.5 MDSB-level credit towards this requirement, provided they hold the prerequisites.", "VPSB58H3 VPSB59H3 VPSB61H3 VPSB67H3", "VPSB69H3", "VPHB39H3"],
    ["SCMIN1126", "2.5 credits at the B-level in VPS courses<br>Students may use up to 0.5 credits of VPHB-level or 0.5 credit of MDSB-level towards this requirement, provided they hold the prerequisites.", "VPSB58H3 VPSB59H3 VPSB61H3 VPSB67H3", "VPSB69H3", "MDSB20H3"],
    ["SCMAJ0617", "2.0 additional credits in Arts Management (VPA courses). Students may substitute up to 1.0 credit in any courses from the Department of Arts, Culture and Media at the B-, C-, or D-level, for which they hold the pre-requisites.", "VPAB17H3 VPAC15H3 VPAC21H3", "VPAC22H3", "MDSB20H3"],
  ])("%s keeps prerequisite confirmation within the capped alternative", (_, text, core, regular, substitute) => {
    const html = "<p>3. " + text + "</p>";
    expect(progress(html, core + " " + regular).metClauses).toBe(1);
    expect(progress(html, core + " " + substitute).metClauses).toBe(0);
    expect(JSON.stringify(rules(html)[0]?.req)).toMatch(/pre-?requisites/);
    expect(progress(html, core + " " + substitute, ["0.0"]).metClauses).toBe(1);
  });

  it("SCSPE2540A allows the supplemental IDS courses only in the balance and keeps the distribution check", () => {
    const html = `<p>Note: We highly recommend that students select IDSB07H3 as part of their core B-level courses. Students in the IDS co-op program must complete IDSB07H3 prior to enrolling in IDSC01H3.
      <br>5. Specialized Courses: Approaches to International Development (1.5 credits)
      <br>A minimum of 0.5 credit must be chosen from two different clusters below for a total of 1.0 credit. The other 0.5 credit may be selected from any of the courses listed below, and IDSC07H3, IDSC10H3 and IDSD10H3 may also be counted towards the completion of this requirement.
      <br>Culture and Society<br>AFSA01H3<br>ANTB20H3<br>Development Economics<br>MGEB32H3<br>MGEC81H3</p>`;
    expect(progress(html, "AFSA01H3 IDSC07H3 IDSD10H3").earnedCredits).toBe(1);
    expect(progress(html, "AFSA01H3 MGEB32H3 IDSC07H3")).toMatchObject({ metClauses: 1, totalClauses: 2, earnedCredits: 1.5 });
    expect(rules(html).at(-1)?.text).toContain("two different clusters");
  });
});

describe("Scarborough headings and subject pools", () => {
  it.each([
    ["SCSPE24320", "0.5 credit at the D-level in either Management or Economics for Management Studies courses"],
    ["SCSPE2431Q", "0.5 credit at the D-level in Management, Economics or CSC courses."],
    ["SCSPE24313", "0.5 credit of D-level in Management or Economic courses."],
  ])("%s accepts D-level Management and Economics without opening the pool to every subject", (_, line) => {
    const html = `<p>6. ${line}</p>`;
    for (const code of ["MGHD27H3", "MGED63H3"]) expect(progress(html, code).metClauses).toBe(1);
    for (const code of ["MGHC02H3", "MATD01H3"]) expect(progress(html, code).metClauses).toBe(0);
    expect(progress(html, "CSCD01H3").metClauses).toBe(line.includes("CSC") ? 1 : 0);
  });

  it("SCMIN2289 preserves all three exclusions in a mandatory statistics elective", () => {
    const html = "<p>4. In addition, 0.5 credit must be chosen from any C- or D-level STA course (excluding STAC32H3, STAC53H3 and STAD29H3).</p>";
    expect(progress(html, "STAC32H3 STAC53H3 STAD29H3 STAB52H3 CSCC01H3").earnedCredits).toBe(0);
    expect(progress(html, "STAC50H3").metClauses).toBe(1);
  });

  it("SCMAJ0652 inherits History for a level-only pool and SCMIN0580 leaves topical eligibility manual", () => {
    const html = "<p>Students must complete at least 7.0 credits in History.<br>3. 1.0 credit at the C- or D-level</p>";
    expect(progress(html, "HISC01H3 HISD46H3").earnedCredits).toBe(1);
    expect(progress(html, "HISB40H3 MATD01H3").earnedCredits).toBe(0);
    const topical = "<p>Students must complete at least 4.0 credits in Food Studies-focused courses, including the following:<br>1. FSTB01H3<br>2. An additional 3.5 credits, of which at least 2.0 credits must be at the C- or D-level</p>";
    expect(rules(topical).at(-1)?.req).toMatchObject({ kind: "text", text: expect.stringContaining("at least 2.0") });
  });

  it("SCCBUS credits just the balance after the named subset and keeps the CGPA check", () => {
    for (const verb of ["Pass", "Complete"]) {
      const html = `<p>Students must complete the following:<br>1. ${verb} 6.0 credits in Economics for Management Studies courses and Management courses, including:
        <br>[[MGEA01H3 and MGEA05H3] or [MGEA02H3 and MGEA06H3]]<br>MGTA01H3<br>MGTA02H3
        <br>2. Earn a cumulative grade point average of at least 2.00.</p>`;
      const core = "MGEA02H3 MGEA06H3 MGTA01H3 MGTA02H3";
      expect(progress(html, core)).toMatchObject({ totalCredits: 6, earnedCredits: 2, metClauses: 1, totalClauses: 3 });
      expect(progress(html, core + " MGEB02H3 MGEB06H3 MGEB11H3 MGEB12H3 MGMA01H3 MGHB02H3 MGAB01H3 MGAB02H3"))
        .toMatchObject({ earnedCredits: 6, metClauses: 2, percent: 99 });
    }
  });

  it("SCMAJ1060 and SCSPE1180 skip headings while preserving placement hours", () => {
    const html = `<p><strong>Required Courses and Suggested Course Sequence:</strong><br>1. BIOA01H3
      <br>4. Work Term Placements<br>In addition to the Core requirements above, students must complete a minimum of two 300-hour not-for-credit work term placements:</p>`;
    expect(progress(html, "BIOA01H3")).toMatchObject({ metClauses: 1, totalClauses: 2 });
    expect(rules(html)[1]?.text).toContain("300-hour");
  });

  it("SCSPE1190 skips the repeated introduction but keeps the conditional D requirement", () => {
    const html = `<p>Standard Stream<br>In addition to the Core requirements above, students must complete 1.5 credits from the following:
      <br>4. (1.5 credits)<br>Choose from the following:<br>VPAB18H3<br>VPAC21H3<br>VPAC22H3<br>VPAD10H3
      <br>Note: one of the D-level choices is required if a D-level course is not taken as a part of component 2 (Management Courses) or component 3 (Arts Courses).</p>`;
    expect(progress(html, "VPAB18H3 VPAC21H3 VPAC22H3")).toMatchObject({ metClauses: 1, totalClauses: 2 });
    expect(rules(html)[1]?.req).toMatchObject({ kind: "text", text: expect.stringContaining("component 2") });
    expect(progress(html, "VPAB18H3 VPAC21H3 VPAD10H3", ["0.2"]).metClauses).toBe(2);
  });

  it("SCSPE2540 keeps the partial reference and both coverage minima without a lead-in check", () => {
    for (const word of ["components", "parts"]) {
      const html = `<p>The program requires a total of 15.0 credits, 4.0 credits of which must be at the C- or D-level, including at least 1.0 credit at the D-level. Students must complete ${word} 1-3 and 5 of the program requirements as described in the Specialist Program in International Development Studies (Arts).
        <br>In addition, students must complete:<br>IDSC01H3<br>IDSD01Y3</p>`;
      expect(rules(html)).toHaveLength(3);
      expect(rules(html)[1]?.req?.kind).toBe("text");
      const ids = "IDSC01H3 IDSD01Y3 IDSC12H3 IDSC14H3 IDSC07H3 IDSC20H3 IDSD10H3";
      expect(progress(html, ids, ["0.1"]).clauses["0.0"]?.status).toBe("unknown");
      expect(progress(html, ids, ["0.0", "0.1"]).metClauses).toBe(3);
    }
  });

  it("SCMINMDS separates a matching enrolment cap from the C-level credit", () => {
    const html = "<p>3. 1.0 additional credit in MDS C-level courses (please note that you can enroll in a maximum of 1.0 credits at MDS C-level).</p>";
    expect(progress(html, "MDSC10H3 MDSC11H3")).toMatchObject({ metClauses: 1, totalClauses: 1, earnedCredits: 1 });
    expect(progress(html, "MDSB20H3 MDSC11H3").earnedCredits).toBe(0.5);
    expect(rules(html.replace("maximum of 1.0", "maximum of 0.5")).at(-1)?.req?.kind).toBe("text");
  });

  it("SCMAJ1060C keeps both versions of the availability condition and a separate duration check", () => {
    const html = `<p>Co-op Work Term Requirements<br>Students must be available for work terms in each of the Fall, Winter, and Summer semesters and must complete at least one of their required work terms in either a Fall or Winter semester. This requires that students take courses during the Summer semesters.
      <br>Students must successfully complete three Co-op work terms, totaling 12 months in duration.
      <br>Students must be available for work terms during the Fall, Winter, and Summer semesters, and are required to complete at least one of their work terms in either the Fall or Winter semester. As a result, students must also take courses during at least one Summer semester.</p>`;
    expect(rules(html)).toHaveLength(2);
    expect(rules(html)[1]?.text).toContain("12 months");
    expect(program(html).completion!.sections[0]?.clauses).toHaveLength(3);
    expect(rules(html.replace("either the Fall or Winter", "the Winter"))).toHaveLength(3);
  });

  it("SCSPE0455 keeps the stream total outside the last core course", () => {
    const html = `<p>Core (8.5 credits)<br>4. C-level courses (1.5 credits)<br>CSCC43H3 Introduction to Databases
      <br>CSCC69H3 Operating Systems<br>CSCC73H3 Algorithm Design and Analysis<br><strong>Information Systems Stream</strong>
      <br>This stream requires a total of 29 courses (14.5 credits).</p>`;
    expect(progress(html, "CSCC43H3 CSCC69H3 CSCC73H3")).toMatchObject({ totalCredits: 14.5, metClauses: 1, totalClauses: 1 });
    expect(progress(html, "CSCC43H3 CSCC69H3").metClauses).toBe(0);
  });

  it("SCSPEPMD recognizes a research minimum without a heading star and resumes mandatory text", () => {
    const html = `<p>8. 1.0 credit from the following D-level HLT courses, including at least one research-based course:
      <br>HLTD02H3 Health Research Seminar (*research-based course)<br>HLTD80H3<br>HLTD81H3
      <br>Recommended Course Sequence<br>Students must complete a minimum of two 300-hour not-for-credit work term placements:</p>`;
    expect(progress(html, "HLTD80H3 HLTD81H3").metClauses).toBe(0);
    expect(progress(html, "HLTD80H3 HLTD02H3")).toMatchObject({ metClauses: 1, totalClauses: 2 });
  });

  it("SCSPE1376, SCSPE1995 and SCMIN2295 keep changed subset sizes manual", () => {
    for (const html of [
      "<p>2.0 credits in any D-level or 400-level CHM course, including two of the following:<br>CHMD90Y3<br>CHMD91H3<br>CHMD92H3</p>",
      "<p>1.5 credits in D-level CHM courses<br>including<br>1.0 credits from the following:<br>CHMD90Y3<br>CHMD91H3<br>and<br>0.5 credit from the following:<br>BIOD12H3<br>CHMD69H3</p>",
      "<p>5. 1.0 credit from the following:<br>[two of the following: any ACT, CSC, MAT, STA course]<br>GGRB02H3<br>HLTB15H3</p>",
    ]) expect(rules(html).map(c => c.req?.kind)).toEqual(["text"]);
  });
});

describe("Scarborough references across requirements", () => {
  it("SCSPE1203 and its co-op let a second research course count toward the earlier cognate choice", () => {
    const html = `<p>11. 0.5 Credit of Cognate Biology Courses<br>Choose from:<br>BIOC10H3<br>BIOC11H3
      <br>13. 0.5 credit of D-level Research-oriented Course Work<br>Choose from:<br>BIOD12H3<br>BIOD13H3<br>BIOD15H3
      <br>Note: Any of these courses not used to satisfy this requirement may be used to fulfill the '0.5 Credit of Cognate Biology Courses'.</p>`;
    expect(progress(html, "BIOD12H3").earnedCredits).toBe(0.5);
    expect(progress(html, "BIOD12H3 BIOD13H3").metClauses).toBe(2);
    expect(progress(html.replace("may be used", "can be used"), "BIOC10H3 BIOD12H3").metClauses).toBe(2);
  });

  it("SCMIN0133 allows one statistics substitute outside the economics C-level minimum", () => {
    const html = `<p>2.0 credits in Economics for Management Studies, including 1.0 credit at the C-level or higher.<br>Notes:
      <br>2. Students may count STAB22H3, STAB23H3, (PSYB07H3), PSYB06H3 or a statistics course that is B-level or higher as a 0.5 credit B-level Economics course in the Minor Program in Economics for Management Studies. A maximum of 0.5 credit can be used for exclusions to MGEB11H3 and MGEB12H3.</p>`;
    expect(progress(html, "MGEC02H3 MGEC06H3 MGEB11H3 PSYB06H3").earnedCredits).toBe(2);
    expect(progress(html, "MGEC02H3 MGEC06H3 STAB22H3 STAB23H3").earnedCredits).toBe(1.5);
    expect(progress(html, "MGEC02H3 MGEB02H3 MGEB11H3 STAC50H3").earnedCredits).toBe(1.5);
    expect(rules(html).at(-1)?.req?.kind).toBe("text");
  });

  it("SCMAJ2030 attaches approved alternatives to both applications lists", () => {
    const html = `<p>Applications in Public Law (0.5 credit from the following):<br>POLC30H3<br>POLC33H3
      <br>Advanced Applications in Public Law (0.5 credit from the following):<br>POLD30H3<br>POLD32H3
      <br>In meeting the applications and advanced applications requirements, students can apply to count up to 1.0 credit from other appropriate courses, if approved by the Public Law Program Administrator.</p>`;
    expect(progress(html, "POLC33H3 POLD30H3")).toMatchObject({ metClauses: 2, totalClauses: 2 });
    expect(progress(html, "POLC33H3 POLD46H3").metClauses).toBe(1);
    for (const row of rules(html)) expect(JSON.stringify(row.req)).toContain("approved by");
  });

  it("SCMINGAS keeps alternative paths separate and falls back on incomplete wording", () => {
    const html = `<p>2. For the remaining 3.5 credits, students have two alternatives:<br>
      Complete 3.5 credits in GAS courses, of which at least 1.5 credits must be at the C- or D-level<br>or<br>
      Complete 2.5 credits in GAS courses, of which at least 1.0 credit must be at the C- or D-level, plus 1.0 credit from Asian language courses.</p>`;
    expect(rules(html).map(c => c.req?.kind)).toEqual(["oneOf"]);
    expect(rules(html.replace("<br>or<br>", "<br>")).map(c => c.req?.kind)).toEqual(["text"]);
  });

  it("SCSPEMIT checks the amount of each track before making it a complete option", () => {
    const html = `<p>and 1.0 credit in track-specific courses, as follows:
      <br>Students pursuing the Audio Engineering Certificate must complete: MBTC60H3 Live Sound Engineering<br>MBTC66H3
      <br>Students pursuing the Music Business Certificate must complete: MBTC71H3 Music Marketing and Social Media</p>`;
    const complete = html.replace("</p>", "<br>MBTC73H3</p>");
    expect(progress(complete, "MBTC60H3 MBTC71H3").metClauses).toBe(0);
    expect(progress(complete, "MBTC71H3 MBTC73H3").metClauses).toBe(1);
    expect(progress(html, "MBTC60H3 MBTC66H3").metClauses).toBe(1);
    expect(rules(html)[0]?.req).toMatchObject({ kind: "oneOf", items: [{ kind: "allOf" }, { kind: "text" }] });
    expect(progress(html, "MBTC71H3").metClauses).toBe(0);
    expect(JSON.stringify(rules(html)[0]?.req)).toContain("Music Business Certificate");
  });
});

it("SCMAJ0133 and SCSPE0133 accept a complete calculus pair in either order of the alternatives", () => {
  const pair = "[[MATA29H3 or MATA30H3] and [MATA35H3 or MATA36H3]]";
  for (const choice of [pair + " or MATA34H3", "MATA34H3 or " + pair]) {
    const core = `<p>1. Required courses (1.0 credit)<br>MATA34H3<br>MGEB11H3<br>Students must also complete ${choice}.</p>`;
    const separate = `<p>2. (0.5 credit):<br>${choice}</p>`;
    for (const html of [core, separate]) {
      expect(progress(html, "MGEB11H3 MATA29H3 MATA35H3")).toMatchObject({
        metClauses: 1, totalClauses: 1, earnedCredits: html === core ? 1 : 0.5,
      });
      expect(progress(html, "MGEB11H3 MATA34H3").metClauses).toBe(1);
      expect(progress(html, "MGEB11H3 MATA29H3 MATA30H3").metClauses).toBe(0);
      expect(progress(html, "MGEB11H3 MATA35H3").metClauses).toBe(0);
    }
  }
});
