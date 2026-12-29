import { evaluateProgram, type DegreeProgram } from "@better-ttb/shared";
import { expect, it } from "vitest";
import { campusProgram } from "../../../../../tools/campus-calendar";

function program(id: string, value: string, note = "") {
  return campusProgram("utm", {
    drupal_internal__nid: 1,
    title: `Program - ${id.startsWith("ERMIN") ? "Minor" : "Specialist"} (Arts) - ${id}`,
    field_post_code: id,
    changed: "",
    path: { alias: "/program/" + id.toLowerCase() },
    field_completion_req: { value },
    field_program_note: { value: note },
  });
}

function progress(p: DegreeProgram, codes: string, saved: string[] = []) {
  const completed = Object.fromEntries(codes.split(" ").map(code => [code, null]));
  return evaluateProgram(p, completed, new Set(saved));
}

const cinema = program("ERMIN0797", `
  <p>4.0 credits are required, including at least 1.0 credit at the 300 level or above.</p>
  <p><em><strong>First Year:</strong></em> CIN101H5 and a further 0.5 credit in CIN at the 200 level.</p>
  <p><em><strong>Higher Years:</strong></em> 3.0 credits from any remaining CIN courses at the 200 level or above, VCC205H5, VCC334H5, VCC427H5.</p>
  <strong>Notes:</strong><br /><ol>
    <li>A maximum of 1.0 credit may be taken from: DRE350H5, DRE352H5, FRE393H5.</li>
    <li>Some of the choices listed above are only available to students who are enrolled in a program sponsored by the Department or Unit offering the course.</li>
    <li>A maximum of 0.5 credit may be taken from Cinema courses at St. George and departmental approval is required.</li>
  </ol>`);

it("ERMIN0797 does not apply an old higher-year check to the added 200-level half", () => {
  const codes = "CIN101H5 CIN301H5 CIN302H5 CIN303H5 CIN306H5 CIN315H5 CIN320H1";
  const saved = ["2.0", "2.4"];
  const result = progress(cinema, codes, saved);
  expect(result).toMatchObject({ earnedCredits: 3.5, percent: 87.5 });
  expect(result.clauses["2.4"]?.manual).toBe(true);
  expect(result.clauses["2.0"]?.manual).toBe(false);
  expect(progress(cinema, codes + " CIN201H5", saved).percent).toBe(100);
  expect(progress(cinema, codes, ["2.4", result.clauses["2.0"]!.overrideKey]).percent).toBe(100);
});

const junior = "CIN101H5 CIN201H5 CIN203H5 CIN205H5 CIN207H5 CIN210H5 ";

it("ERMIN0797 limits a visiting year course to half of the senior credit", () => {
  const codes = junior + "CIN290H5 CIN301Y1";
  const short = progress(cinema, codes, ["2.4"]);
  expect(short).toMatchObject({ earnedCredits: 4, percent: 99 });
  expect(short.clauses["0.0"]?.status).toBe("partial");
  expect(progress(cinema, junior + "CIN301H5 CIN301Y1", ["2.4"]).percent).toBe(100);
});

it("ERMIN0797 keeps an approved senior course when a local junior elective is spare", () => {
  const codes = junior + "CIN301H5 CIN320H1 CIN290H5";
  expect(progress(cinema, codes, ["2.4"]).percent).toBe(100);
  expect(progress(cinema, codes).percent).toBe(99);
  expect(progress(cinema, codes + " CIN302H5").percent).toBe(100);
});

it("ERMIN2023 keeps an approved CSC senior course when an extra ENG half is available", () => {
  const game = program("ERMIN2023", `
    <p>4.0 credits are required, including 1.0 credit at the 300/ 400 level</p>
    <p><em>First Year:</em> ENG110H5 and CCT109H5</p>
    <p><em>Second Year:</em> ENG263H5 and CCT270H5</p>
    <p><em>Higher Years:</em></p><ul>
      <li>0.5 credit from ENG218H5 or ENG279H5 or ENG319H5</li>
      <li>0.5 credit from CCT285H5 or CCT311H5 or CCT334H5</li>
      <li>1.0 additional credit from the ENG and CCT courses listed above</li>
    </ul>`, `<ol>
      <li>Students must complete 1.5 credit of ENG courses and 1.5 credit of CCT courses as part of the Game Studies Minor.</li>
      <li>As additional course options, CSC404H5 may be used toward program completion, as can CSC397H5 and CSC398H5, depending on the course topic. Students must obtain permission in advance.</li>
    </ol>`);
  const codes = "ENG110H5 CCT109H5 ENG263H5 CCT270H5 ENG218H5 CCT285H5 ENG319H5 CSC398H5 ENG279H5";
  expect(progress(game, codes, ["4.1"]).percent).toBe(100);
  expect(progress(game, codes).percent).toBe(99);
  expect(progress(game, codes.replace("ENG319H5 ", ""), ["4.1"]).percent).toBe(99);
});

it("ERMIN1370 can replace a junior year course with a senior half and another junior half", () => {
  const philosophy = program("ERMIN1370", `
    <p>4.0 credits are required, including at least 1.0 credits at the 300/400 level.</p>
    <ol><li>At least one of PHL103H5 or PHL113H5 or PHL105Y5 or PHL233H5;</li>
    <li>At least one of PHL255H5 or PHL355H5;</li>
    <li>At least one of PHL350H5 or PHL357H5 or PHL358H5;</li>
    <li>1.5 credits in AST or BIO or ERS or CHM or PSY or PHY;</li>
    <li>1.0 credits in any other PHL course.</li></ol>`);
  const codes = "PHL103H5 PHL255H5 PHL350H5 BIO152H5 BIO153H5 PSY201H5 PHL210Y5 PHL376H5";
  const passing = progress(philosophy, codes + " PHL265H5");
  expect(passing.percent).toBe(100);
  expect(passing.clauses["0.5"]?.matchedCourses).toEqual(["PHL265H5", "PHL376H5"]);
  expect(progress(philosophy, codes)).toMatchObject({ earnedCredits: 4, percent: 99 });
});

it.each(["ERSPE0137", "ERSPE2273"])("%s counts the parenthesized MGT alternatives once within the list", id => {
  const list = "1.0 credit from: MGT252H5 or MGT262H5 or MGT353H5 or MGT363H5 or ( MGT371H5 or MGT422H5) or MGT374H5 or MGT393H5";
  const rows = `<li>${list}</li><li>1.0 credit in MGT at 200+ level</li><li>1.0 credit in MGT at 400 level</li>`;
  const p = program(id, id === "ERSPE0137"
    ? `<ol><li>MGT Requirements (3.0 credits)<ol style="list-style-type: lower-alpha;">${rows}</ol></li></ol>`
    : `<ol>${rows}</ol>`);
  const other = "MGT323H5 MGT325H5 MGT420H5 MGT421H5 ";
  const pair = "MGT371H5 MGT422H5";
  expect(progress(p, other + pair).earnedCredits).toBe(2.5);
  expect(progress(p, other + "MGT371H5 MGT262H5").earnedCredits).toBe(3);
  // The unused alternative can still go toward the separate 400-level credit.
  expect(progress(p, "MGT323H5 MGT325H5 MGT420H5 MGT262H5 " + pair).earnedCredits).toBe(3);
});

it("ERMIN1425 preserves the first parenthesized choice after a semicolon as well as those after commas", () => {
  const p = program("ERMIN1425", `<ol><li><strong>Environmental Management Perspectives:</strong>
    1.0 additional credit chosen from this list: GGR418H5, GGR461H5; (ENV351H5 or JEP351H5),
    (ENV356H5 or JEP356H5), (ENV452H5 or JEP452H5); JGE378H5</li></ol>`);
  expect(progress(p, "ENV351H5 JEP351H5").earnedCredits).toBe(0.5);
  expect(progress(p, "ENV356H5 JEP356H5").earnedCredits).toBe(0.5);
  expect(progress(p, "ENV351H5 JEP356H5").earnedCredits).toBe(1);
});
