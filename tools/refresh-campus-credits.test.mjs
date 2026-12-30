import assert from "node:assert/strict";
import test from "node:test";
import { groupCourses, saveIndex } from "./refresh-campus-credits.mjs";

test("normalizes the two UTSC spellings without guessing at similar or partial labels", () => {
  const groups = groupCourses("utsc", [
    { title: "WSTB25H3", field_breadth_requirements: ["History, Philosophy and Cultural Studies"] },
    { title: "ACMB10H3", field_breadth_requirements: ["Social & Behavioural Sciences"] },
    { title: "HLTB30H3", field_breadth_requirements: ["Social and Behavioural Sciences", "Unrecognized"] },
    { title: "CHMD39H3", field_breadth_requirements: [] },
    { title: "ITA499H5", field_breadth_requirements: ["Natural Sciences"] },
  ]);
  assert.deepEqual(groups, {
    Arts: [], HisPhil: ["WSTB25H3"], SocBeh: ["ACMB10H3"], NatSci: [], Quant: [], None: [],
  });
});

test("distinguishes explicit None and zero from missing values and preserves both distributions", () => {
  const course = (title, field_credit, ...field_distribution_requirements) =>
    ({ title, field_credit, field_distribution_requirements });
  const groups = groupCourses("utm", [
    course("ABC100H5", "0.50", "None"),
    course("ABC101H5", "0.00", "Humanities"),
    course("ABC102H5", "0.50"),
    course("ABC103H5", null, "Humanities"),
    course("ABC104Y5", "0.50", "Humanities"),
    course("ABC105Y5", "1.00", "Science", "Social Science"),
  ]);
  assert.deepEqual(groups, {
    Hum: [], Sci: ["ABC105Y5"], SSc: ["ABC105Y5"], None: ["ABC100H5", "ABC101H5"],
  });
});

test("rejects duplicate codes, missing fields and truncated feeds before publishing", async () => {
  const row = { title: "ITA499H5", field_credit: "0.50", field_distribution_requirements: ["Humanities"] };
  assert.throws(() => groupCourses("utm", [row, row]), /Duplicate/);
  assert.throws(() => groupCourses("utm", [{ title: row.title }]), /Missing/);
  await assert.rejects(saveIndex([row], []), /Incomplete ERIN/);
});
