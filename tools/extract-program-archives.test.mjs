import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { extractPrograms } from "./extract-program-archives.mjs";

function page(number, title, course) {
  return `<page number="${number}">
    <text top="50" left="60" width="300" height="25" font="1">${title}</text>
    <text top="90" left="60" width="300" height="16" font="2">Enrolment Requirements:</text>
    <text top="110" left="60" width="300" height="16" font="2">ASFOC2431G or ASFOC2676A</text>
    <text top="140" left="60" width="300" height="16" font="2">Completion Requirements:</text>
    <text top="160" left="60" width="300" height="16" font="2">${course}</text>
  </page>`;
}

test("keeps the first complete shared focus and preserves older printed codes", () => {
  const title = "Focus in Data Science in Business";
  const programs = extractPrograms(`
    <fontspec id="1" size="25"/>
    <fontspec id="2" size="16"/>
    ${page(1, "Introduction", "ECO101H1")}
    ${page(383, title, "CSC108H1")}
    ${page(1315, title, "CSC148H1")}
    ${page(1316, "Focus in International Business (UofT Global Scholar) - ASFOC2431F", "RSM437H1")}
  `);
  assert.equal(programs.length, 2);
  assert.equal(programs[0].code, "ASFOC2431F");
  assert.equal(programs[0].slug, undefined);
  assert.deepEqual(programs[1], {
    code: null,
    slug: "focus-data-science-business",
    title,
    page: 383,
    completionHtml: "<p>CSC108H1</p>",
    enrolmentHtml: "<p>ASFOC2431G or ASFOC2676A</p>",
  });
});

test("the five shared 2025–26 focuses use current IDs and retain their PDF requirements", () => {
  const catalog = (file) =>
    JSON.parse(readFileSync(new URL("../apps/web/public/" + file, import.meta.url), "utf8")).programs;
  const current = catalog("programs.json");
  const shared = catalog("programs/2025-26.json").filter((row) => row.code === null);
  assert.equal(shared.length, 5);
  assert.deepEqual(Object.fromEntries(shared.map((row) => [row.slug, row.page])), {
    "focus-data-science-business": 383,
    "focus-green-chemistry": 240,
    "focus-international-business-uoft-global-scholar": 1316,
    "focus-managing-diverse-economies-uoft-global-scholar": 1315,
    "focus-practical-chemical-analysis": 240,
  });
  for (const row of shared) {
    assert.equal(current.find((p) => p.name === row.title)?.id, row.slug);
    assert.ok(new Set(row.enrolmentHtml.match(/\bASFOC\d{4}[A-Z]\b/g)).size > 1);
    assert.match(row.completionHtml, /2\.5 credits/);
  }
});
