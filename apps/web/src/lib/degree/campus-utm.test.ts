import { evaluateProgram, type DegreeProgram } from "@better-ttb/shared";
import { expect, it } from "vitest";
import { campusProgram } from "../../../../../tools/campus-calendar";

function program(value: string, note = "") {
  return campusProgram("utm", {
    drupal_internal__nid: 1,
    title: "Applied Statistics - Major (Science) - ERMAJ1540",
    field_post_code: "ERMAJ1540",
    changed: "",
    path: { alias: "/program/ermaj1540" },
    field_completion_req: { value },
    field_program_note: { value: note },
  });
}

const rows = (p: DegreeProgram) => p.completion!.sections.flatMap(s => s.clauses);
const rules = (p: DegreeProgram) => rows(p).filter(c => !c.advisory);
const progress = (p: DegreeProgram, ...codes: string[]) =>
  evaluateProgram(p, Object.fromEntries(codes.map(code => [code, null])), new Set());

it("keeps a dated course in ERMAJ1013 and leaves its variable total open", () => {
  const p = program(`<p>7.0-7.5 credits are required.</p><p><strong>First Year:</strong></p>
    <ul><li>SOC100H5</li><li>ISP100H5 <i>(for students entering the program in 2024-2025 and beyond)</i></li></ul>`);
  expect(p.completion?.totalCredits).toBeNull();
  expect(progress(p, "SOC100H5", "ISP100H5")).toMatchObject({ metClauses: 2, totalClauses: 2 });
  expect(progress(p, "SOC100H5").metClauses).toBe(1);
});

it("reads the ERMAJ0205 total after its combination notice", () => {
  const p = program(`<p><strong>Note</strong>: This program must be taken concurrently with a second Major program (see notes below).</p>
    <p>8.5 credits are required including at least 2.0 at the 300/400 level.</p>
    <ol><li>BIO152H5, BIO153H5</li></ol>`);
  expect(p.completion?.totalCredits).toBe(8.5);
  expect(rows(p).find(c => c.text.startsWith("8.5"))?.req).toMatchObject({ kind: "coverage", credits: 2 });
});

it("records year amounts without claiming the following CCT courses twice in ERMAJ1040", () => {
  const p = program(`<p>8.0 credits are required including at least 3.5 at the 300/400 level. Program must be taken in combination with another major or two minors.</p>
    <p><strong>First Year:</strong> (1.5 credits required)</p>
    <ul><li>CCT109H5 and CCT110H5 and CCT111H5</li></ul>`);
  expect(p.completion?.sections.at(-1)?.credits).toBe(1.5);
  expect(progress(p, "CCT109H5", "CCT110H5", "CCT111H5")).toMatchObject({ earnedCredits: 1.5, metClauses: 1 });
  expect(rules(p).some(c => c.req?.kind === "text" && c.text.includes("combination"))).toBe(true);
});

it("keeps the ERMIN1478 level minimum on the ECO credits the minor counts", () => {
  const p = program(`<p>4.0 credits are required, including 1.0 credit at the 300/400 level.</p>
    <p><em><strong>Higher Years:</strong></em> 1.0 ECO credit at the 300/400 level. Note: ECO205Y5 cannot be used to fulfill the requirements for this program.</p>`);
  expect(progress(p, "ECO302H5", "ECO310H5")).toMatchObject({
    earnedCredits: 1, totalCredits: 4, metClauses: 2, totalClauses: 2,
  });
  expect(progress(p, "ECO302H5", "CSC311H5").metClauses).toBe(0);
});

it("requires UTM upper-year Biology courses in ERMAJ2364", () => {
  const p = program(`<p>8.0 credits are required including at least 2.0 credits at the 300/400 level.</p>
    <ol><li>2.0 credits in UTM Biology courses at the 300 or 400 level.</li></ol>`);
  const bio = ["BIO310H5", "BIO320H5", "BIO360H5"];
  expect(progress(p, ...bio, "BIO370H5")).toMatchObject({ metClauses: 2, totalClauses: 2, earnedCredits: 2 });
  expect(progress(p, ...bio, "BIO370H1", "BIO206H5", "ECO302H5").metClauses).toBe(0);
});

it("checks both overlapping minima in ERSPE1020 without giving extra credit", () => {
  const p = program(`<p>14.5 credits are required, including at least 6.0 credits at the 300/400 level, of which 1.0 credits must be at the 400 level.</p>
    <ol><li>CHM110H5, CHM120H5</li></ol>`);
  expect(rules(p)[0]?.req).toMatchObject({ kind: "allOf", items: [
    { kind: "coverage", credits: 6, levels: [300, 400] },
    { kind: "coverage", credits: 1, levels: [400] },
  ] });
  expect(rules(p)[0]?.credits).toBeNull();
});

it("keeps ERMAJ1056's specific French teaching requirement manual", () => {
  const p = program("<p>8.0 credits are required, of which 0.5 credit must be a 400-level FRE language teaching and learning course.</p>");
  expect(p.completion?.totalCredits).toBe(8);
  expect(rules(p)[0]?.req).toMatchObject({ kind: "text", text: expect.stringContaining("teaching") });
  expect(progress(p, "FRE442H5").metClauses).toBe(0);
});

it("keeps advice separate from required coursework in ERSPE1009 and ERSPE1882", () => {
  const p = program(`<ol><li>CHM110H5, CHM120H5</li></ol>
    <p>The following courses are highly recommended for students interested in Forensic Toxicology: BIO200H5*, FSC370H5, FSC371H5</p>
    <p>It is recommended that students interested in pursuing this program consider completing SOC100H5.</p>`);
  expect(progress(p, "CHM110H5", "CHM120H5")).toMatchObject({ metClauses: 1, totalClauses: 1 });
  expect(rows(p).filter(c => c.advisory)).toHaveLength(2);
});

it("keeps ERMAJ0151's required course when only its timing is recommended", () => {
  const p = program("<p>7.5 credits, meeting the following requirements:</p><ol><li>RLG101H5. It is recommended that this course be completed in the first year.</li></ol>");
  expect(progress(p, "RLG101H5")).toMatchObject({ totalCredits: 7.5, metClauses: 1, totalClauses: 1 });
  expect(progress(p).metClauses).toBe(0);
});

it("keeps the required selection from recommended courses in ERSPE1868", () => {
  const p = program("<ol><li>At least 1.0 credit from the following list of recommended courses, of which at least 0.5 credit must be at the 400-level: BIO315H5 or BIO341H5 or BIO443H5 or BIO481Y5</li></ol>");
  expect(progress(p).totalClauses).toBe(1);
  expect(progress(p).metClauses).toBe(0);
});

it("applies the ERMIN1370 exclusion to the open PHL pool and keeps the shared cap for review", () => {
  const note = `<ul><li>Students cannot use more than 1.0 credits from 100-level PHL courses for program completion credit.</li>
    <li>Students also cannot use <a href='/course/PHL204H5'>PHL204H5</a> for program completion credit.</li></ul>`;
  const p = program(`<ol><li>At least one of PHL103H5 or PHL113H5 or PHL105Y5 or PHL233H5;</li>
    <li>1.0 credits in any other PHL course.</li></ol>`, note);
  expect(p.completion?.rawHtml).toContain(note);
  // PHL204H5 fills neither rule, so one of the two stays open.
  expect(progress(p, "PHL103H5", "PHL113H5", "PHL204H5")).toMatchObject({ metClauses: 1, earnedCredits: 1 });
  expect(progress(p, "PHL103H5", "PHL113H5", "PHL245H5").clauses["0.1"]?.status).toBe("met");
  expect(rules(p).at(-1)?.req).toMatchObject({ kind: "text", text: expect.stringContaining("100-level") });
});

it("counts the ERMAJ1850 program-note minimum only on program courses", () => {
  const p = program("<p>8.0 credits are required.</p><ul><li>1.5 credits from any 300- or 400-level LIN/JAL/JFL/JLP courses</li></ul>",
    "<ol><li>Students must have a minimum of 0.5 credits at the 400-level.</li></ol>");
  expect(progress(p, "LIN301H5", "LIN302H5", "LIN401H5")).toMatchObject({ metClauses: 2, totalClauses: 2, earnedCredits: 1.5 });
  expect(progress(p, "LIN301H5", "LIN302H5", "LIN303H5", "ECO401H5").metClauses).toBe(1);
});

it("accepts the explicit alternate in ERCER1450 without making it compulsory", () => {
  const p = program("<p>3.0 credits are required.</p><ol><li>CSC108H5 or MGT201H5</li></ol>",
    "<ul><li><a href='/course/CSC110Y5'>CSC110Y5</a> can be used as an alternate to <a href='/course/CSC108H5'>CSC108H5</a>.</li></ul>");
  expect(progress(p, "CSC110Y5")).toMatchObject({ metClauses: 1, totalClauses: 1, earnedCredits: 0.5 });
  expect(progress(p, "MGT201H5").metClauses).toBe(1);
  expect(progress(p, "CSC111H5").metClauses).toBe(0);
});

it("does not turn application equivalents into degree requirements in ERMAJ1111", () => {
  const p = program("<ol><li>MGM101H5 and MGT120H5</li></ol>",
    "<p>Please note the following list of acceptable equivalents for application to the POST:</p><table><tr><td>MGT120H5</td><td>UTSG: RSM219H1</td></tr></table>");
  expect(rows(p).some(c => c.advisory && c.text.includes("RSM219H1"))).toBe(true);
  expect(progress(p, "MGM101H5", "RSM219H1").metClauses).toBe(0);
  expect(progress(p, "MGM101H5", "MGT120H5").metClauses).toBe(1);
});

it("keeps a minimum mark manual even when the course is present in ERMAJ1944", () => {
  const p = program("<p>PHY146H5 and PHY147H5</p>", "<ol><li>At least 60% mark in PHY147H5</li></ol>");
  expect(progress(p, "PHY146H5", "PHY147H5")).toMatchObject({ metClauses: 1, totalClauses: 2 });
});

it("reserves senior and non-first-year credits for the single-pool ERMIN0231", () => {
  const p = program("<p>4.0 credits in PHL are required, including at least 1.0 credits at the 300/400 level.</p>",
    "<ul><li>Students cannot use more than 1.0 credits from 100-level PHL courses for program completion credit.</li><li>Students also cannot use PHL204H5 for program completion credit.</li></ul>");
  const courses = ["PHL103H5", "PHL113H5", "PHL200H5", "PHL239H5", "PHL245H5", "PHL350H5", "PHL355H5"];
  expect(progress(p, ...courses, "PHL105Y5", "PHL204H5").earnedCredits).toBe(3.5);
  expect(progress(p, ...courses, "PHL105Y5", "PHL265H5")).toMatchObject({ earnedCredits: 4, percent: 100 });
});

it("reads nested ERMIN0506 requirements separately from the total", () => {
  const p = program(`<p>4.0 credits are required.</p><ul><li>1.0 credit: LIN101H5 and LIN102H5</li>
    <li>1.0 credit: Core requirement <ul><li>1.0 credit from the following: LIN228H5 or LIN229H5 or LIN231H5</li></ul></li>
    <li>1.0 credit: Upper-year courses</li><ul><li>1.0 credit from any 300- or 400-level LIN/JAL/JFL/JLP courses</li></ul></ul>`);
  expect(rules(p).map(c => c.credits)).toEqual([1, 1, 1]);
  expect(progress(p, "LIN101H5", "LIN102H5", "LIN228H5", "LIN229H5").metClauses).toBe(2);
});

it("uses ERMIN2524's category directory as options", () => {
  const p = program(`<p>4.0 ITA credits are required, including at least 1.0 credit at the 300/400 level.</p>
    <ul><li>2.0 additional credits from any of the Italian course categories</li></ul>`,
    `<p><strong>COURSE CATEGORIES:</strong></p><p><b>Italian Cinema</b> - ITA242H5; ITA247H5; ITA307H5; ITA309H5; ITA311H5</p>`);
  const cinema = ["ITA242H5", "ITA247H5", "ITA307H5"];
  expect(progress(p, ...cinema, "ITA309H5")).toMatchObject({ metClauses: 2, totalClauses: 2 });
  expect(progress(p, ...cinema, "ITA450H5").metClauses).toBe(0);
});

it("keeps the second-year WRI minimum inside ERMIN1302's numbered list", () => {
  const p = program(`<p><strong>First &amp; Second Years:</strong></p>
    <ol><li>First Year: WRI173H5 (0.5 credit)</li><li>Second Year: A minimum of 0.5 WRI credit at the 200-level</li></ol>`);
  expect(progress(p, "WRI173H5", "WRI203H5")).toMatchObject({ metClauses: 2, totalClauses: 2 });
  expect(progress(p, "WRI173H5", "WRI310H5").metClauses).toBe(1);
});

it("requires a selection from every group in ERMAJ1160", () => {
  const p = program(`<ol><li>1.5 credits from the following courses: 0.5 credit must be taken from each group:
    <ol style="list-style-type: lower-alpha;"><li>Biological Bases of Behaviour: PSY346H5, PSY351H5</li>
    <li>Perception/Cognition/Communication: PSY312H5, PSY316H5</li>
    <li>Developmental/Abnormal/Social/Personality: PSY310H5, PSY311H5</li></ol></li></ol>`);
  expect(progress(p, "PSY346H5", "PSY312H5", "PSY310H5")).toMatchObject({ metClauses: 3, totalClauses: 3 });
  expect(progress(p, "PSY346H5", "PSY351H5", "PSY310H5").metClauses).toBe(2);
});

it("respects both group minima and the larger total in ERCER0250", () => {
  const p = program(`<p>2.0 credits are required, with at least 0.5 credit at the 300+ level and at least 0.5 credit from each of the following two groups:</p>
    <p>Group 1: Technical perspectives on Artificial Intelligence<br />CCT212H5 or CCT404H5 or CCT431H5 or CSC105H5</p>
    <p>Group 2: Social perspectives on Artificial Intelligence<br />EDS285H5 or ENG107H5 or LIN340H5</p>`);
  expect(progress(p, "CCT212H5", "CCT404H5", "CCT431H5", "EDS285H5").percent).toBe(100);
  expect(progress(p, "CCT212H5", "CCT404H5", "CCT431H5", "CSC105H5").percent).toBeLessThan(100);
});

it("lets later ERCER1450 electives use unused options from earlier requirements", () => {
  const p = program(`<ol><li>1. ECO372H5 or ECO375H5</li>
    <li>2. 0.5 credit from the courses in requirement 1 or ECO310H5 or ECO324H5</li>
    <li>3. 1.0 credit from the courses in requirement 2 or CSC311H5 or CSC413H5</li></ol>`);
  expect(progress(p, "ECO372H5", "ECO375H5", "ECO310H5", "CSC311H5").metClauses).toBe(3);
  expect(progress(p, "ECO372H5", "ECO310H5", "CSC311H5").metClauses).toBeLessThan(3);
});

it("uses the listed electives in ERMIN2023 instead of any ENG course", () => {
  const p = program(`<p><em>Higher Years:</em></p><ul>
    <li>0.5 credit from ENG218H5 or ENG279H5 or ENG319H5</li>
    <li>0.5 credit from CCT285H5 or CCT311H5 or CCT334H5</li>
    <li>1.0 additional credit from the ENG and CCT courses listed above</li></ul>`);
  expect(progress(p, "ENG218H5", "ENG279H5", "CCT285H5", "CCT311H5").metClauses).toBe(3);
  expect(progress(p, "ENG218H5", "ENG280H5", "CCT285H5", "CCT311H5").metClauses).toBeLessThan(3);
});

it("counts the ERMIN0615 requirements once even with a recommended schedule", () => {
  const p = program(`<p>4.0 credits in FAH are required, including:</p><ol><li>FAH101H5</li></ol>
    <p>The following program structure is highly recommended:</p>
    <p><b>First Year:</b> 1.0 credits: FAH101H5 and 0.5 credit in FAH at the 200 level</p>`);
  expect(progress(p, "FAH101H5")).toMatchObject({ metClauses: 1, totalClauses: 1, earnedCredits: 0.5 });
});

it("uses only the remaining credit for the ERMIN1135 top-up", () => {
  const p = program(`<p>4.0 credits of FRE are required, which must include:</p><ol>
    <li>A minimum of 2.0 credits of FRE language from the following: FRE180H5 / FRE181H5 / FRE282H5 / FRE283H5</li>
    <li>1.0 credit of FRE at the 300/400 level.</li>
    <li>Additional FRE credits to fulfill 4.0 credits.</li></ol>`);
  expect(rules(p).map(c => c.credits)).toEqual([2, 1, 1]);
  const core = ["FRE180H5", "FRE181H5", "FRE282H5", "FRE283H5", "FRE382H5", "FRE383H5"];
  expect(progress(p, ...core, "FRE227H5", "FRE240H5").percent).toBe(100);
  expect(progress(p, ...core, "FRE227H5", "ENG240H5").percent).toBeLessThan(100);
});

it("keeps independent reading in ERSPE0151 as a manual requirement", () => {
  const p = program("<p>10.0 credits, meeting the following requirements:</p><ol><li>0.5 RLG Independent Reading course</li></ol>");
  expect(rules(p)[0]).toMatchObject({ credits: 0.5, req: { kind: "text" } });
  expect(progress(p, "RLG312H5").metClauses).toBe(0);
});

it("keeps ERSPE1338's statistics choice distinct from its dated note", () => {
  const p = program(`<ol><li>Statistics Requirement (recommended completion prior to 4th year): ANT407H5 / FSC341H5
    <br />* STA215H5 will no longer be accepted as an option to satisfy the Statistics requirement past September 2027.</li></ol>`);
  expect(progress(p, "ANT407H5")).toMatchObject({ metClauses: 1, totalClauses: 1 });
  expect(rows(p).some(c => c.advisory && c.text.includes("September 2027"))).toBe(true);
});

it("keeps ERSPE2364's related courses optional and capped", () => {
  const p = program(`<ol><li>5.5 additional UTM BIO or JCB credits. At least 5.0 of these credits must be at the 300 level or above, of which at least 1.0 must be at the 400 level</li></ol>
    <p>Up to 1.0 credit may be taken from the following biology-related courses: GGR305H5 or GGR307H5 or GGR309H5.</p>`);
  const biology = ["BIO310H5", "BIO311H5", "BIO312H5", "BIO313H5", "BIO314H5", "BIO315H5", "BIO316H5", "BIO400Y5"];
  expect(progress(p, ...biology, "BIO317H5", "BIO318H5")).toMatchObject({ metClauses: 1, totalClauses: 1 });
  expect(progress(p, ...biology.slice(1), "GGR305H5", "GGR307H5", "GGR309H5").metClauses).toBe(0);
});

it("keeps the ERMAJ0797 introductory courses and distributions outside its suggested schedule", () => {
  const p = program(`<p>7.5 credits are required, including CIN101H5, CIN102H5, CIN201H5, ISP100H5 and 5.5 additional credits from CIN and/or cross-listed courses. Within the 5.5 additional credits:</p>
    <ul><li>1.5 credits must be at the 200-level;</li><li>2.0 credits must be at the 300-level or above; and</li><li>0.5 must be at the 400-level.</li></ul>
    <p>Recommended Structure of Program Requirements:</p><p>First Year:</p><ul><li>CIN101H5 and CIN102H5 and CIN201H5</li></ul>
    <p>Note: Cross-listed courses may count for up to 2.0 credits toward the CIN Major.</p>
    <p>Cross-listed courses:<br />DRE350H5 Film Genres in Performance (HUM)</p>`);
  expect(rules(p).find(c => c.credits === 5.5)?.req).toMatchObject({
    kind: "chooseCredits", limit: { credits: 2, courses: ["DRE350H5"] },
    minimums: [{ level: 200, exact: true }, { level: 300, exact: false }, { level: 400, exact: true }],
  });
  expect(progress(p, "CIN101H5", "CIN102H5", "CIN201H5", "ISP100H5").earnedCredits).toBe(2);
});
