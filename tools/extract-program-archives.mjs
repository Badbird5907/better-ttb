/**
 * Rebuild archived Arts & Science program data from U of T's published PDFs.
 * Requires Poppler (pdftohtml). Pass a local PDF or a cached copy of its XML:
 *
 *   node tools/extract-program-archives.mjs path/to/2025-26.pdf
 *   pdftohtml -xml -i -stdout path/to/2025-26.pdf > 2025-26.xml
 *   node tools/extract-program-archives.mjs 2025-26.xml 2024-25.xml
 *
 * The 2019-20 PDF has empty font maps. Use its preparer first:
 *
 *   uv run --with pymupdf tools/prepare-calendar-2019.py path/to/2019-20_ARTSCI_Calendar_final.pdf > 2019-20.xml
 *   node tools/extract-program-archives.mjs 2019-20.xml
 *
 * Download PDFs from https://artsci.calendar.utoronto.ca/archived-calendars
 * XML coordinates below are in Poppler's default scale (1.5x).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const output = fileURLToPath(new URL("../apps/web/public/programs/", import.meta.url));
const programCode = /\bAS(?:SPE|MAJ|MIN|CER|FOC)\d{4}[A-Z]?\b/;

// Shared focuses list a different ASFOC code for each eligible program in
// the enrolment text. Use the live calendar's slug for their uncoded heading.
// Older editions with a code in the heading retain that code as their ID.
const sharedFocusSlugs = new Map([
  ["Focus in Green Chemistry", "focus-green-chemistry"],
  ["Focus in Practical Chemical Analysis", "focus-practical-chemical-analysis"],
  ["Focus in Data Science in Business", "focus-data-science-business"],
  [
    "Focus in Managing in Diverse Economies (UofT Global Scholar)",
    "focus-managing-diverse-economies-uoft-global-scholar",
  ],
  [
    "Focus in International Business (UofT Global Scholar)",
    "focus-international-business-uoft-global-scholar",
  ],
]);

function plainText(xml) {
  return xml
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
    .replace(/[\u200b\u00ad]/g, "")
    .replace(/\s+/g, " ");
}

function escape(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// These two-column PDFs have running headers and page numbers outside the
// body. Preserve Poppler's reading order: a single page may contain two
// successive pairs of columns, e.g. the last program above a course index.
// Merge adjacent inline style/link fragments sharing a baseline.
function* lines(xml) {
  const sizes = new Map();
  for (const [, id, size] of xml.matchAll(/<fontspec id="(\d+)" size="(\d+)"/g)) {
    sizes.set(id, Number(size));
  }
  for (const [, page, body] of xml.matchAll(
    /<page number="(\d+)"[^>]*>([\s\S]*?)<\/page>/g,
  )) {
    const rows = [];
    for (const [, y, x, width, font, fragment] of body.matchAll(
      /<text top="(\d+)" left="(\d+)" width="(\d+)" height="\d+" font="(\d+)"[^>]*>(.*?)<\/text>/g,
    )) {
      const top = Number(y);
      const left = Number(x);
      const size = sizes.get(font);
      if (top < 35 || top >= 1130 || size < 10) continue;
      const text = plainText(fragment);
      if (!text.trim()) continue;
      const col = left >= 470 ? 1 : 0;
      const last = rows.at(-1);
      if (last && last.col === col && Math.abs(top - last.top) <= 4) {
        last.text += (left - last.end > 2 ? " " : "") + text;
        last.end = left + Number(width);
      } else {
        rows.push({
          page: Number(page),
          col,
          top,
          end: left + Number(width),
          size,
          text,
          heading: size >= 24,
        });
      }
    }
    for (const line of rows) {
      line.text = line.text.replace(/\s+/g, " ").trim();
      yield line;
    }
  }
}

const completion = /^Completion Requirements?\s*:?$/i;
const enrolment = /^Enrolment Requirements?\s*:?$/i;
const bullet = /^[•●▪]\s*/;
const alpha = /^[a-z][.)]\s+/;
const numbered = /^\d{1,2}[a-z]?[.)]\s+/;

// Departments often append advising and course information after the final
// program, in a smaller heading style. Keep program subheadings (year, eligible
// courses, notes) and stop at clearly separate departmental sections.
const departmentSection =
  /(?:^Regarding\b|^Lab Materials Fee\b|^First Year Seminars\b|^Faculty of Arts & Science Language\b|^Combined Degree Program\b|^(?:Other|Joint) Programs\b|^Discipline-Specific\b|: see\b)/i;

function join(a, b) {
  return a + (a.endsWith("-") ? "" : " ") + b;
}

function paragraphs(body) {
  // Body lines are 16–18 units apart. A blank line separates paragraphs,
  // except that list entries and section labels can run together.
  const result = [];
  let previous;
  for (const line of body) {
    const text = line.text;
    const gap =
      previous && previous.page === line.page && previous.col === line.col
        ? line.top - previous.top
        : 0;
    const last = result.at(-1);
    if (
      !last ||
      gap > 25 ||
      bullet.test(text) ||
      alpha.test(text) ||
      numbered.test(text) ||
      /^(?:Notes?|(?:First|Second|Third|Fourth|Higher|Later) Years?)\s*:/i.test(text)
    ) {
      result.push(text);
    } else {
      result[result.length - 1] = join(last, text);
    }
    previous = line;
  }

  let html = "";
  let list = null;
  // Older editions number advisory notes like the requirements. Keep
  // them attached to the notes heading until the next prose paragraph.
  let notes = false;
  for (const text of result) {
    const noteItem = notes && numbered.test(text);
    const kind = noteItem || bullet.test(text) ? "ul" : alpha.test(text) ? "ol" : null;
    if (!kind) notes = /^notes?\s*:?$/i.test(text);
    if (list !== kind) {
      if (list) html += `</${list}>`;
      if (kind === "ul") html += "<ul>";
      if (kind === "ol") html += '<ol style="list-style-type: lower-alpha;">';
      list = kind;
    }
    const tag = kind ? "li" : "p";
    const content = noteItem
      ? text.replace(numbered, "")
      : text.replace(bullet, "").replace(alpha, "");
    html += `<${tag}>${escape(content)}</${tag}>`;
  }
  return html + (list ? `</${list}>` : "");
}

export function extractPrograms(xml) {
  const programs = new Map();
  let title = "";
  let page = 0;
  let body = [];
  let previous;
  function flush() {
    // Some joint programs are printed in multiple departments. Use the
    // first complete copy so the record and its page link stay together.
    const code = title.match(programCode)?.[0] ?? null;
    const id = code ?? sharedFocusSlugs.get(title);
    if (!id || programs.has(id)) return;
    const start = body.findIndex((line) => completion.test(line.text));
    if (start < 0 || start === body.length - 1) return;
    const enrol = body.findIndex((line) => enrolment.test(line.text));
    const requirements = body.slice(start + 1);
    const end = requirements.findIndex(
      (line) => line.size >= 18 && departmentSection.test(line.text),
    );
    const completionHtml = paragraphs(end < 0 ? requirements : requirements.slice(0, end));
    if (!completionHtml) return;
    const enrolmentHtml =
      enrol >= 0 && enrol < start ? paragraphs(body.slice(enrol + 1, start)) : null;
    const identity = code ? { code } : { code, slug: id };
    programs.set(id, { ...identity, title, page, completionHtml, enrolmentHtml });
  }

  for (const line of lines(xml)) {
    if (line.heading) {
      if (
        body.length ||
        (previous && line.top - previous.top > 40) ||
        /\bPrograms$/i.test(title)
      ) {
        flush();
        title = "";
        body = [];
      }
      if (!title) page = line.page;
      title = title ? title + " " + line.text : line.text;
      previous = line;
    } else {
      body.push(line);
    }
  }
  flush();
  return [...programs.values()].sort((a, b) =>
    (a.code ?? a.slug).localeCompare(b.code ?? b.slug),
  );
}

function generate(file) {
  const year = basename(file).match(/^\d{4}-\d{2}/)?.[0];
  if (!year || !/\.(xml|pdf)$/i.test(file))
    throw new Error("Expected a YYYY-YY PDF or XML file");
  const suffix = year === "2019-20" ? "_final" : "";
  const source = `https://artsci.calendar.utoronto.ca/sites/default/files/PDFs/${year}_ARTSCI_Calendar${suffix}.pdf`;
  const xml = /\.xml$/i.test(file)
    ? readFileSync(file, "utf8")
    : execFileSync("pdftohtml", ["-xml", "-i", "-stdout", resolve(file)], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
  const programs = extractPrograms(xml);
  if (programs.length < 300)
    throw new Error(`Unexpectedly few programs in ${file}: ${programs.length}`);
  mkdirSync(output, { recursive: true });
  const rows = programs.map((program) => JSON.stringify(program)).join(",\n");
  writeFileSync(
    resolve(output, year + ".json"),
    `{"year":"${year}","source":"${source}","programs":[\n${rows}\n]}\n`,
  );
  console.log(year, programs.length, "programs");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length < 3) {
    throw new Error("Pass one or more local calendar PDFs or XML files, e.g. 2025-26.pdf");
  }
  for (const file of process.argv.slice(2)) generate(file);
}
