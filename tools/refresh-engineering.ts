/**
 * Refresh the Engineering calendar with `pnpm programs:engineering`.
 * The curriculum, elective catalogues and sample schedules all use the same
 * six-column tables. Only positively identified curriculum rows are mandatory.
 */
import { writeFile } from "node:fs/promises";
import type {
  DegreeProgram,
  ProgramCatalog,
  ProgramClause,
  ProgramReq,
  ProgramReqSection,
  ProgramType,
} from "../packages/shared/src/programs";

const origin = "https://engineering.calendar.utoronto.ca";
const source = origin + "/jsonapi/node/programs";
const output = new URL("../apps/web/public/programs/engineering.json", import.meta.url);

interface Attributes {
  title: string;
  changed: string;
  field_post_code: string;
  field_section: string[];
  path: { alias: string };
  field_completion_req: { value: string };
  field_admission_requirements: { value: string } | null;
  field_enrolment_requirements: { value: string } | null;
}

async function download() {
  const records: Attributes[] = [];
  let url = source + "?page%5Blimit%5D=50";
  while (url) {
    if (new URL(url).origin !== origin || records.length > 500)
      throw new Error(`Unexpected pagination at ${url}`);
    const response = await fetch(url, {
      headers: {
        Accept: "application/vnd.api+json",
        "User-Agent": "better-ttb-degree-planner/1.0 (+https://github.com/Badbird5907/better-ttb)",
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GET ${url} failed (${response.status})`);
    const page = (await response.json()) as {
      data: { attributes: Attributes }[];
      links?: { next?: { href: string } };
    };
    if (!page.data?.length) throw new Error(`Missing program data at ${url}`);
    records.push(...page.data.map((row) => row.attributes));
    const next = page.links?.next?.href;
    url = next ? new URL(next, origin).href : "";
  }
  return records;
}

function plain(html: string) {
  return html
    .replace(/<\/?(?:br|p|li|h\d|tr|td|th)\b[^>]*>/gi, " ")
    .replace(/<[^>]+>|[\u200b\ufeff]/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function codes(text: string) {
  return [...new Set(text.match(/[A-Z]{3,4}\d{2,3}[HY]\d/g))];
}

interface Row {
  name: string;
  code: string | undefined;
  credits: number | null;
}

interface Table {
  before: string;
  label: string;
  rows: Row[];
}

function parseTables(html: string) {
  const tables: Table[] = [];
  let start = 0;
  for (const table of html.matchAll(/<table\b[^>]*>(.*?)<\/table>/gis)) {
    const cells = [...table[0].matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gis)].map((row) =>
      [...row[0].matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/gis)].map((cell) => plain(cell[0])),
    );
    const label = cells.shift()?.[0] ?? "";
    const rows = cells
      .map((cells) => {
        const name = cells[0] ?? "";
        const weight = cells[5] ?? "";
        return {
          name,
          code: name.match(/^\*?\s*([A-Z]{3,4}\d{2,3}[HY]\d)/)?.[1],
          credits: /^\d+(?:\.\d+)?$/.test(weight) ? Number(weight) : null,
        };
      })
      .filter((row) => row.name);
    tables.push({ before: plain(html.slice(start, table.index)), label, rows });
    start = table.index + table[0].length;
  }
  return tables;
}

function paragraphs(html: string) {
  const prose = html.replace(/<table\b.*?<\/table>/gis, "\n");
  return prose
    .split(/<\/?(?:p|li|h\d)\b[^>]*>/gi)
    .map(plain)
    .filter(Boolean);
}

function clause(text: string, credits: number | null, req: ProgramReq | null): ProgramClause {
  return { index: null, text, req, credits, courses: codes(text), advisory: req === null };
}

function manual(text: string, credits: number | null = null) {
  return clause(text, credits, { kind: "text", text });
}

function note(text: string) {
  return clause(text, null, null);
}

function course(code: string): ProgramReq {
  return { kind: "course", code };
}

function required(row: Row) {
  if (!row.code || row.credits === null) throw new Error(`Missing course or weight: ${row.name}`);
  if (/not offered/i.test(row.name)) return manual(row.name, row.credits);
  return clause(row.name, row.credits, course(row.code));
}

function choice(text: string, count = 1) {
  const options = codes(text);
  if (options.length < count) throw new Error(`Incomplete course choice: ${text}`);
  if (!options.every((code) => /H\d$/.test(code))) return manual(text);
  const credits = count * 0.5;
  const items = options.map(course);
  return clause(
    text,
    credits,
    count > 1
      ? { kind: "chooseCredits", credits, from: items }
      : items.length === 1
        ? items[0]!
        : { kind: "oneOf", items },
  );
}

function section(label: string, clauses: ProgramClause[]): ProgramReqSection {
  const graded = clauses.filter((c) => !c.advisory);
  const credits =
    graded.length && graded.every((c) => c.credits !== null)
      ? Math.round(100 * graded.reduce((sum, c) => sum + c.credits!, 0)) / 100
      : null;
  return { label, clauses, credits };
}

function list(rows: Row[]) {
  return rows.map((r) => r.code ?? r.name).join(", ");
}

// A heading applies until the next heading, not just the next course.
function groups(rows: Row[], isHeading: (row: Row) => boolean) {
  const result: { heading: string; rows: Row[] }[] = [{ heading: "", rows: [] }];
  for (const row of rows) {
    if (isHeading(row)) result.push({ heading: row.name, rows: [] });
    else result.at(-1)!.rows.push(row);
  }
  return result.filter((g) => g.rows.length);
}

function curriculumLabel(table: Table) {
  const term = table.label.match(/^(Fall|Winter) Session\s*[-–]\s*Year (\d)$/i);
  if (term) return `Year ${term[2]} · ${term[1]}`;
  if (/^Year \d$/i.test(table.label)) return "Year " + table.label.slice(-1);
  if (/^Required Course\s*[-–]\s*Year /i.test(table.label))
    return table.label.slice(table.label.indexOf("Year"));
  if (table.label === "Core Courses" && /year 4/i.test(table.before)) return "Year 4";
  return null;
}

// These conditions change which course is required. Keep the whole condition
// with the row so completing a single named course cannot bypass it.
function conditionalRule(code: string, prose: string[]) {
  switch (code) {
    case "ECE496Y1":
      return prose.find((p) => /^CAPSTONE REQUIREMENT:/i.test(p));
    case "ESC499Y1":
      return prose.find((p) => /half-year thesis/i.test(p));
    case "CIV401H1":
      return prose.find((p) => /in place of CIV401H1/i.test(p));
    case "CHE374H1":
      return prose.find((p) => /in place of CHE374H1/i.test(p));
  }
}

function curriculum(id: string, tables: Table[], prose: string[]) {
  const sections: ProgramReqSection[] = [];
  const terms = new Set<string>();
  const counted = new Set<string>();
  const conditions = new Set<string>();
  const oldCurriculum: string[] = [];
  const substitutes = new Map<string, string>();
  for (const line of prose) {
    const [a, b] = codes(line);
    if (!a || !b) continue;
    if (/^Students are able to substitute .* with the online/i.test(line)) substitutes.set(a, b);
    if (/^Students may take .* in place of /i.test(line)) substitutes.set(b, a);
  }
  const alternatives = (code: string) =>
    substitutes.has(code) ? `${code} or ${substitutes.get(code)}` : code;

  for (const [i, table] of tables.entries()) {
    const label = curriculumLabel(table);
    if (!label) continue;
    // Energy Systems' Year 4 core is followed by two session tables of
    // *electives*. Biomedical Systems and Materials publish cross-table choices.
    if (/students must also take (?:at least )?one of:$/i.test(table.before)) {
      const options = [...table.rows];
      for (const next of tables.slice(i + 1)) {
        if (next.before || !curriculumLabel(next)) break;
        options.push(...next.rows);
      }
      sections.push(section("Year 4 · Additional choice", [choice("One of: " + list(options))]));
      continue;
    }
    if (
      terms.has(label) ||
      terms.has(label.split(" · ")[0]!) ||
      /technical electives$/i.test(table.before)
    )
      continue;
    terms.add(label);
    const clauses: ProgramClause[] = [];
    const rows = table.rows.filter((row) => !/^Core Required Courses?:?$/i.test(row.name));
    for (const { heading, rows: block } of groups(
      rows,
      (r) =>
        !r.code &&
        (r.name.endsWith(":") || (r.name === "Complementary Studies Elective" && r.credits === null)),
    )) {
      if (heading && !/^Complementary Studies Elective/i.test(heading)) {
        // Stream and technical lists can span sessions. Where the prose gives
        // one combined target, never charge each term's options separately.
        if (/^(?:and |at least )?(?:one|two) of:$/i.test(heading) && block.every((r) => r.code)) {
          const text =
            heading.replace(/^and one/, "One") +
            " " +
            block.map((r) => alternatives(r.code!)).join(", ");
          clauses.push(choice(text, /^two/i.test(heading) ? 2 : 1));
        } else if (
          /^Choose two technical|^Technical Electives? \(Choose|^Three courses in/i.test(heading)
        ) {
          const options = heading + " " + list(block);
          clauses.push(
            block.every((row) => row.code && row.credits === 0.5)
              ? choice(options, /Choose One/i.test(heading) ? 1 : /Choose two/i.test(heading) ? 2 : 3)
              : manual(options),
          );
        } else if (id === "AEMECBASC" && /^Stream Courses/i.test(heading)) {
          const streams = groups(block, (r) => !r.code)
            .map((g) => g.heading + " — " + list(g.rows))
            .join(". ");
          oldCurriculum.push(heading + " " + streams);
        } else if (!/^(?:technical electives|choose from|and one of)/i.test(heading)) {
          throw new Error(`Review ${id} choice group: ${heading}`);
        }
        continue;
      }
      for (const row of block) {
        const { code, name, credits } = row;
        if (!code) {
          if (!/elective|CS\/HSS/i.test(name)) throw new Error(`Review ${id} row: ${name}`);
          // The note specifies five electives across both terms, not five per term.
          if (id === "AELMEBASC" && label.startsWith("Year 4")) continue;
          if (id === "AECHEBASC") continue; // joint thesis/elective requirements below
          if (id === "AEMECBASC" && label.startsWith("Year 4")) continue; // old curriculum
          // These notes change the number of courses in the row or the
          // sessions they may be taken in. Keep them with the actual target.
          const adjustment = /ECE Electives and/i.test(name)
            ? prose.find((p) => /^Students who choose to take BME498Y1/i.test(p))
            : /Group A Electives/i.test(name)
              ? prose.find((p) => /^Students who take 2 Group A electives/i.test(p))
              : undefined;
          if (adjustment) conditions.add(adjustment);
          clauses.push(adjustment ? manual(name + ". " + adjustment) : manual(name, credits));
          continue;
        }
        if (counted.has(code)) continue; // annual courses also appear in Winter
        counted.add(code);
        const rule = conditionalRule(code, prose);
        if (id === "AEMECBASC" && label.startsWith("Year 4")) {
          // The published fourth-year table applies only to the old cohort.
          oldCurriculum.push(name);
          clauses.push(note("Old curriculum only: " + name));
        } else if (rule) {
          conditions.add(rule);
          const exception = /in place of/i.test(rule);
          clauses.push(manual(exception || !rule.includes(code) ? name + ". " + rule : rule, credits));
        } else if (substitutes.has(code)) {
          clauses.push(choice(alternatives(code)));
        } else {
          clauses.push(required(row));
        }
      }
    }
    if (clauses.length) {
      const old = id === "AEMECBASC" && label.startsWith("Year 4");
      sections.push(section(old ? label + " (old curriculum)" : label, clauses));
    }
  }
  if (!sections.length) throw new Error(`No curriculum found for ${id}`);
  const rules: ProgramClause[] = [];
  for (const line of prose) {
    if (id === "AEMECBASC" && /^For students who entered Year 3/.test(line)) {
      // Keep the two cohorts together. Only one set of rules applies.
      const requirements = prose.slice(prose.indexOf(line));
      requirements.splice(1, 0, oldCurriculum.join(". ") + ".");
      rules.push(manual(requirements.join(" ")));
      break;
    }
    if (
      rules.some((rule) => rule.text === line) ||
      conditions.has(line) ||
      /^Students are able to substitute|^ENGINEERING ECONOMICS REQUIREMENT/i.test(line)
    )
      continue;
    if (id === "AEINDBASC" && /^For students following the .* curriculum:/i.test(line)) {
      // Industrial repeats both cohorts after each year. Ask for a single
      // check of the applicable HSS minimum, without counting credits twice.
      if (!rules.some((r) => r.text.startsWith("For students following the "))) {
        const cohorts = prose.filter((p) => /^For students following the .* curriculum:/i.test(p));
        rules.push(manual([...new Set(cohorts)].join(" ")));
      }
      continue;
    }
    if (id === "AEMMSBASC" && /^The MSE Department Technical Electives/i.test(line)) {
      const target = line.match(/A total of 5 Technical Electives[^.]+\./i)?.[0];
      if (target && !rules.some((r) => r.text === target)) rules.push(manual(target));
      continue;
    }
    if (
      /^(?:BREADTH|DEPTH|MATH\/SCIENCE|TECHNICAL ELECTIVE|FREE ELECTIVE|COMPLEMENTARY STUDIES) REQUIREMENT/i.test(
        line,
      ) ||
      /^(?:Students are required to complete 4 half-courses|\*In order to graduate|CS\/HSS Requirement -|At least two of the four half credit Complementary Studies)/i.test(
        line,
      ) ||
      /600 hours|all CEAB requirements|^To satisfy the CEAB|^All students must graduate/i.test(line) ||
      /^In years 3 and 4,|^\*Note: Students are required to select|^Students must take at least|^Students must take a half-year thesis/i.test(
        line,
      ) ||
      /^Students are required to take a minimum|students must complete [\d.]+ credits? of Technical Electives|^Students enrolled .* may take a maximum/i.test(
        line,
      )
    ) {
      rules.push(manual(line));
    } else if (
      (/elective|HSS|may take|may be taken|may not enroll|concurrently|capstone|thesis|curriculum change/i.test(
        line,
      ) ||
        /^For students |^In 4F,|^TrackOne is|^Attention:|^If students take|^APS305H1/i.test(line)) &&
      !/^(?:several engineering minors|students registered|table \d|the cross disciplinary)/i.test(
        line,
      ) &&
      line.length > 25
    ) {
      rules.push(note(line));
    }
  }
  if (rules.length) sections.push(section("Additional requirements and notes", rules));
  // Group membership is needed to check ECE breadth and depth. A course
  // may also appear in math/science, so leave the allocation to the student.
  const options = eceOptions(tables);
  if (options.length) sections.push(section("Years 3 and 4 · Course options", options));
  return sections;
}

function eceOptions(tables: Table[]) {
  const options: ProgramClause[] = [];
  const science = new Set<string>();
  for (const table of tables) {
    if (!/^(?:Fall|Winter) Term .*Year 3 or 4/i.test(table.label)) continue;
    const group = table.before.match(/Group [ABC] Courses$/i)?.[0];
    if (group) {
      const sets = new Map<string, Set<string>>();
      for (const block of groups(table.rows, (r) => !r.code)) {
        const set = sets.get(block.heading) ?? new Set<string>();
        for (const row of block.rows) if (row.code) set.add(row.code);
        sets.set(block.heading, set);
      }
      for (const [heading, set] of sets) {
        options.push(note(group + " · " + heading.toLowerCase() + ": " + [...set].join(", ")));
      }
    } else if (/SCIENCE\/MATH ELECTIVES$/i.test(table.before) || science.size) {
      for (const row of table.rows) if (row.code) science.add(row.code);
    }
  }
  if (science.size) options.push(note("Science/math electives: " + [...science].join(", ")));
  return options;
}

// Certificates mostly use headings inside tables. The AI and Bioengineering
// minors follow this convention too (even though AI's table says "Year 1").
function tableRequirements(id: string, tables: Table[], prose: string[]) {
  const clauses: ProgramClause[] = [];
  for (const { label, rows } of tables) {
    if (/^As needed/i.test(label)) {
      clauses.push(manual(label + " " + list(rows)));
      continue;
    }
    if (id === "AECERMINR") {
      const themes = groups(rows, (r) => !r.code);
      clauses.push(required(themes.shift()!.rows[0]!));
      const text = themes.map((g) => g.heading + " — " + list(g.rows)).join(". ");
      // Each theme is a complete pair. A course occurs in several
      // themes, so a flat two-course choice would permit invalid mixes.
      const items = themes.map((theme): ProgramReq => {
        if (theme.rows.length !== 2 || theme.rows.some((r) => !r.code || r.credits !== 0.5))
          throw new Error(`Review ${id} theme: ${theme.heading}`);
        return { kind: "allOf", items: theme.rows.map((r) => course(r.code!)) };
      });
      clauses.push(
        clause("Two courses from one of the following themes. " + text, 1, { kind: "oneOf", items }),
      );
      continue;
    }
    for (const group of groups(rows, (r) => !r.code && r.name.endsWith(":"))) {
      const { rows, heading } = group;
      if (/^(?:required|mandatory)/i.test(heading) || (!heading && rows.length === 1)) {
        clauses.push(...rows.map(required));
        continue;
      }
      const title = heading || prose.find((p) => /minimum of 3 courses from the list/i.test(p));
      if (!title) throw new Error(`Review ${id}: unlabelled course list`);
      const text = title + " " + list(rows);
      const count = /(?:three|3)\b/i.test(title) ? 3 : /two/i.test(title) ? 2 : 1;
      if (/^as needed|^one or two/i.test(title) || rows.some((r) => !r.code || r.credits !== 0.5)) {
        // The Bioengineering prose explicitly requires one 0.5 FCE course
        // here, despite a 0.54 table cell. The later project group varies.
        const half =
          id === "AEMINBIO" &&
          /^At least one/i.test(title) &&
          rows.every((r) => r.code) &&
          prose.some((p) => /^Choose at least 1 course \(0\.5 FCE\)/i.test(p));
        clauses.push(half ? choice(text) : manual(text));
      } else {
        clauses.push(choice(text, count));
      }
    }
  }
  return clauses;
}

// Some programs describe the requirements in prose and repeat the courses
// sorted by term. Those tables indicate availability only. Parse the prose
// before the first table, preserving repeated "One of" headings in order.
function proseRequirements(id: string, html: string, tables: Table[]) {
  // A nested list can be followed by a required course in the parent
  // list (e.g. BME498Y1). End a run of options at the closing list tag.
  const lines = html.split(/<table\b/i)[0]!
    .split(/<\/(?:ol|ul)>/i)
    .flatMap((part) => [...paragraphs(part), ""]);
  const start = lines.findIndex((line) => /^The requirements for/i.test(line));
  if (start < 0) throw new Error(`Missing requirements for ${id}`);
  const clauses: ProgramClause[] = [];
  if (id === "AECERJEDI") clauses.push(manual(lines[start]!));
  const rows = tables.flatMap((table) => table.rows);
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^Notes?:/i.test(line)) break;
    if (/^(?:(?:two|three|four) (?:\(\d\) )?(?:course electives|other)|4\) Choose)/i.test(line)) {
      if (id === "AEMINNANO") {
        const project = clauses.pop()!;
        clauses.push(manual(project.text + " " + line, 2.5));
      } else {
        const credits = /^two/i.test(line) ? 1 : /^three/i.test(line) ? 1.5 : 2;
        clauses.push(manual(line.replace(/^4\) /, ""), credits));
      }
      break;
    }
    if (
      /^(?:(?:choose )?one\b|equity and justice|technology and society|ethics and broader)/i.test(line)
    ) {
      const items: string[] = [];
      while (lines[i + 1]?.match(/^[A-Z]{3,4}\d{2,3}[HY]\d/)) items.push(lines[++i]!);
      const text = line + " " + codes(items.join(" ")).join(", ");
      if (lines[i + 1]?.startsWith("Thesis or Capstone")) {
        clauses.push(manual(text + " or " + lines[++i]!));
      } else {
        clauses.push(choice(text));
      }
      continue;
    }
    if (/^Required Departmental|^MUN\d/.test(line)) {
      clauses.push(choice(line));
      continue;
    }
    if (/^(?:\d\) )?[A-Z]{3,4}\d{2,3}[HY]\d/.test(line)) {
      const code = codes(line)[0]!;
      const row = rows.find((r) => r.code === code);
      if (id === "AEMINBME" && code === "CHE353H1") {
        const exception = lines.find((line) => line.includes("can replace CHE353H1"));
        if (!exception) throw new Error("Review Biomedical Engineering transfer exception");
        clauses.push(manual(line + ". " + exception, 0.5));
      } else if (row) clauses.push(required(row));
      else clauses.push(choice(line));
    }
  }
  return clauses;
}

function credential(id: string, html: string, tables: Table[], prose: string[]) {
  const useProse =
    ["AECERJEDI", "AECERPHEN", "AECERPPGE"].includes(id) ||
    (id.startsWith("AEMIN") && !["AEMINAIEN", "AEMINBIO"].includes(id));
  const clauses = useProse ? proseRequirements(id, html, tables) : tableRequirements(id, tables, prose);
  if (!clauses.length) throw new Error(`Empty requirements for ${id}`);
  // When a final choice can itself be a full-year project, the top-up
  // list is conditional. Keep both in a single manual credit target.
  if (/^As needed to bring credit weight to 3\.0/i.test(clauses.at(-1)!.text)) {
    const topUp = clauses.pop()!;
    const project = clauses.pop()!;
    const earlier = section("Core", clauses).credits;
    clauses.push(manual(project.text + ". " + topUp.text, earlier === null ? null : 3 - earlier));
  }
  const notes: ProgramClause[] = [];
  for (const line of prose) {
    if (/^Of the |^At least 2 electives/i.test(line)) notes.push(manual(line));
    else if (
      /not eligible|with the exception of students|except (?:those|students|the Lassonde)|not allowed|only open to|may be only used|^Robotics Major students/i.test(
        line,
      ) ||
      /not offered in|^Students pursuing .*minimum of 3 courses \(1\.5 FCE\)|^Departmental Thesis \(requires approval/i.test(
        line,
      ) ||
      /^Note: (?:Only|Enrollment)|^Students may only receive|^If a student|^A (?:thesis|Biomedical Engineering Minor student)|^Either a /i.test(
        line,
      ) ||
      /^If a Thesis|^Entry into|^\*|^#|^This minor program will no longer|^Courses requiring special|^Enrolment in/i.test(
        line,
      )
    ) {
      // Some introductory paragraphs include the eligibility exception at the very end.
      const condition = line
        .split(/(?<=\.) (?=[A-Z])/)
        .find((sentence) => /except (?:students|those)|with the exception of students/i.test(sentence));
      notes.push(note((condition ?? line).replace(/ Courses in italics are restricted.*$/i, "")));
    }
  }
  if (/courses in italics are restricted/i.test(plain(html))) {
    const italic = [...html.matchAll(/<em>(.*?)<\/em>/gis)].map((m) => plain(m[0]));
    notes.push(
      note("Restricted to Engineering Science students: " + codes(italic.join(" ")).join(", ")),
    );
  }
  const sections = [section("Course requirements", clauses)];
  if (notes.length) sections.push(section("Conditions and exclusions", notes));
  if (useProse && id.startsWith("AEMIN")) {
    const electives = minorOptions(tables);
    if (electives.length) sections.push(section("Elective options", electives));
  }
  return sections;
}

function minorOptions(tables: Table[]) {
  const lists = new Map<string, Set<string>>();
  let category = "";
  for (const table of tables) {
    for (const row of [{ name: table.before }, { name: table.label }, ...table.rows]) {
      const heading = row.name.match(
        /(Introductory Courses|Advanced Courses|Elective Courses|List [AB]|One \(1\) Technical Elective)$/i,
      );
      if (heading) category = heading[0];
      else if (
        /^(?:Core Requirement Courses|Required Courses|Engineering Economics Course)/i.test(row.name)
      )
        category = "";
      else if (category && "code" in row && (row.code || /capstone|thesis|MUSXXX/i.test(row.name))) {
        const set = lists.get(category) ?? new Set<string>();
        set.add(row.code ?? row.name);
        lists.set(category, set);
      }
    }
  }
  return [...lists].map(([name, set]) => note(name + ": " + [...set].join(", ")));
}

function programType(code: string): ProgramType {
  if (code.startsWith("AECER")) return "certificate";
  if (code.startsWith("AEMIN")) return "minor";
  if (/^AEESCBASE[A-Z]$/.test(code)) return "major";
  if (code === "AEESCBASE" || /^AE[A-Z]+BASC$/.test(code)) return "engineering";
  throw new Error(`Unknown program code ${code}`);
}

function displayName(title: string, code: string) {
  if (code === "AEENGBASC") return "Track One (First Year Undeclared Engineering)";
  return title
    .replace(/ \(AE[A-Z]+\)$/, "")
    .replace(/^UNDERGRADUATE PROGRAM IN /, "")
    .replace(/\b[A-Z]+\b/g, (word) =>
      /^(?:AND|OF|IN)$/.test(word) ? word.toLowerCase() : word[0] + word.slice(1).toLowerCase(),
    )
    .replace("Uoft", "U of T");
}

function toProgram(a: Attributes): DegreeProgram {
  const id = a.field_post_code.trim();
  const title = a.title.trim();
  const alias = a.path.alias;
  const rawHtml = a.field_completion_req.value;
  if (!title.endsWith(`(${id})`) || !/^\/[a-z0-9-]+$/.test(alias) || !rawHtml.trim())
    throw new Error(`Invalid program metadata: ${title}`);
  const type = programType(id);
  const tables = parseTables(rawHtml);
  const prose = paragraphs(rawHtml);
  const sections =
    type === "minor" || type === "certificate"
      ? credential(id, rawHtml, tables, prose)
      : curriculum(id, tables, prose);
  const enrolment = [a.field_admission_requirements, a.field_enrolment_requirements]
    .map((field) => field?.value ?? "")
    .filter((text) => plain(text))
    .join("\n");
  return {
    id,
    code: id,
    slug: alias.slice(1),
    title,
    name: displayName(title, id),
    degree: null,
    type,
    sections: a.field_section,
    changed: a.changed,
    url: origin + alias,
    enrolmentRawHtml: enrolment || null,
    completion: {
      rawHtml,
      sections,
      // A term's weights are not a degree total (some programs cover just
      // two years, and elective and thesis pathways may overlap).
      totalCredits: type === "minor" || type === "certificate" ? (sections[0]?.credits ?? null) : null,
      confidence: "partial",
    },
    courseCodes: codes(plain(rawHtml)).sort(),
  };
}

const programs = (await download()).map(toProgram).sort((a, b) => a.id.localeCompare(b.id));
if (programs.length < 47 || new Set(programs.map((p) => p.id)).size !== programs.length)
  throw new Error("Incomplete or duplicate Engineering program data");
const metadata: Omit<ProgramCatalog, "programs"> = {
  version: 1,
  scrapedAt: new Date().toISOString(),
  source,
};
const lines = programs.map((p) => JSON.stringify(p));
await writeFile(
  output,
  JSON.stringify(metadata).slice(0, -1) + ',"programs":[\n' + lines.join(",\n") + "\n]}\n",
);
console.log(`Wrote ${programs.length} programs to ${output.pathname}`);
