/**
 * Refresh the Engineering calendar with `pnpm programs:engineering`.
 * The curriculum, elective catalogues and sample schedules all use the same
 * six-column tables. Only positively identified curriculum rows are mandatory.
 */
import { readFile, writeFile } from "node:fs/promises";
import { keepCheckKeys } from "../packages/shared/src/check-keys";
import type {
  DegreeProgram,
  EngineeringElectives,
  ProgramCatalog,
  ProgramClause,
  ProgramReq,
  ProgramReqSection,
  ProgramType,
} from "../packages/shared/src/programs";

type Limit = NonNullable<Extract<ProgramReq, { kind: "chooseCredits" }>["limit"]>;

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
  /** Codes the course had before, from "CDN268H1 (formerly UNI268H1)". */
  former: string[];
  session?: string;
  engineering?: boolean;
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
      [...row[0].matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/gis)].map((cell) => cell[0]),
    );
    const label = plain(cells.shift()?.[0] ?? "");
    const rows = cells
      .map((raw) => {
        const cells = raw.map(plain);
        const name = cells[0] ?? "";
        const weight = cells[5] ?? "";
        const code = name.match(/^\*?\s*([A-Z]{3,4}\d{2,3}[HY]\d)/)?.[1];
        // A shortened former number in the same row inherits the listed suffix.
        const former = [...name.matchAll(/formerly ([A-Z]{3,4}\d{2,3})([HY]\d)?\b/gi)]
          .map((m) => m[1]! + (m[2] ?? code?.slice(-2) ?? ""))
          .filter((name) => /[HY]\d$/.test(name));
        return {
          name,
          code,
          former,
          session: cells[1] ?? "",
          engineering: !!code && raw[0]!.toUpperCase().includes(`HREF="/COURSE/${code}"`),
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
  const courses = [...new Set([...codes(text), ...(req ? reqCodes(req) : [])])];
  return { index: null, text, req, credits, courses, advisory: req === null };
}

function reqCodes(req: ProgramReq): string[] {
  switch (req.kind) {
    case "course":
      return [req.code];
    case "allOf":
    case "oneOf":
      return req.items.flatMap(reqCodes);
    case "chooseCredits":
      return req.from.flatMap(reqCodes);
    case "coverage":
      return req.courses ?? [];
    default:
      return [];
  }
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

// A course not offered this year still counts for students who already took it.
function required(row: Row) {
  if (!row.code || row.credits === null) throw new Error(`Missing course or weight: ${row.name}`);
  return clause(row.name, row.credits, course(row.code));
}

/** The current code and any former ones. They're the same course. */
function codesOf(row: Row) {
  return row.code ? [row.code, ...row.former] : [];
}

/** Rows for courses named in prose, with whatever the tables say about them. */
function rowsFor(names: string[], tables: Table[]): Row[] {
  const rows = tables.flatMap((table) => table.rows);
  return names.map(
    (code) => rows.find((r) => r.code === code) ?? { name: code, code, former: [], credits: null },
  );
}

/** One row per course. Lists repeat a course in every term it runs. */
function distinct(rows: Row[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const name = row.code ?? row.name;
    return !seen.has(name) && !!seen.add(name);
  });
}

/**
 * A pick of one course, or of `credits` worth. Rows without a code ("Relevant
 * capstone with approval") stay as text. They lead because the app folds the
 * end of a long list away.
 */
function pick(rows: Row[], credits: number | null, limit?: Limit): ProgramReq {
  const open = distinct(rows.filter((r) => !r.code)).map(
    (r): ProgramReq => ({ kind: "text", text: r.name }),
  );
  const named = distinct(rows.filter((r) => r.code)).map((r) => codesOf(r).map(course));
  if (credits === null) {
    const items = [...open, ...named.flat()];
    return items.length === 1 ? items[0]! : { kind: "oneOf", items };
  }
  const from = [
    ...open,
    ...named.map((same): ProgramReq => (same.length > 1 ? { kind: "oneOf", items: same } : same[0]!)),
  ];
  return { kind: "chooseCredits", credits, from, ...(limit && { limit }) };
}

/** A shared maximum for some of the rows. */
function atMost(credits: number, rows: Row[]): Limit {
  return { credits, courses: distinct(rows).flatMap(codesOf) };
}

/** "Choose two of": a number of half courses. */
function choice(text: string, rows: Row[], count = 1, limit?: Limit) {
  const named = distinct(rows.filter((r) => r.code));
  if (named.length < count) throw new Error(`Incomplete course choice: ${text}`);
  if (count === 1) return clause(text, 0.5, pick(rows, null));
  // A full-year course is still one of the two, although it's worth 1.0 credit.
  // It can't be combined with its own half-year version either.
  const annual = named.filter((r) => /Y\d$/.test(r.code!));
  if (annual.length > 1 || (annual.length && limit)) throw new Error(`Review annual options: ${text}`);
  const same = annual.length
    ? named.filter((r) => r.code!.slice(0, -2) === annual[0]!.code!.slice(0, -2))
    : [];
  return clause(
    text,
    count * 0.5,
    pick(rows, count * 0.5, limit ?? (same.length ? atMost(0.5, same) : undefined)),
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
  return rows
    .map((r) => (r.former.length ? `${r.code} (formerly ${r.former.join(", ")})` : (r.code ?? r.name)))
    .join(", ");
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

/** Find a substitution by its target, never just the first code in the note. */
function conditionalRule(row: Row, prose: string[]) {
  const code = row.code!;
  return prose.find((line) =>
    (/^CAPSTONE REQUIREMENT:/i.test(line) && codes(line.split("(")[0]!).includes(code)) ||
    (/half-year thesis/i.test(line) && /Y\d$/.test(code) && /thesis/i.test(row.name) &&
      (codes(line).includes(code) || !codes(line).length)) ||
    (/^Students who completed /i.test(line) && line.includes("in place of " + code)),
  );
}

function conditional(row: Row, rule: string, lists?: Electives) {
  const code = row.code!;
  if (/^CAPSTONE REQUIREMENT:/i.test(rule)) {
    const projects = rule.match(/one of the following courses: ([^(]+)\(.*?only (.+?) are eligible for (\w+)\)/);
    if (!projects) throw new Error(`Review capstone rule: ${rule}`);
    const items = codes(projects[1]!).map((project): ProgramReq =>
      project === projects[3]
        ? { kind: "allOf", items: [course(project), { kind: "text", text: `for ${projects[2]}` }] }
        : course(project),
    );
    return listed(rule, row.credits, { kind: "oneOf", items });
  }
  const full = `${row.name}. ${rule}`;
  const text: ProgramReq = { kind: "text", text: rule };
  if (lists && /half-year thesis/i.test(rule)) {
    const half = code.replace(/Y(?=\d$)/, "H");
    const options = /ECE or Technical Elective/i.test(rule) ? [...lists.ece, ...lists.technical] : lists.technical;
    const spare = options.filter((r) => !r.code || !lists.paired.has(r.code));
    return clause(full, row.credits, {
      kind: "oneOf",
      items: [course(code), { kind: "allOf", items: [course(half), pick(spare, null)] }],
    });
  }
  if (lists && /^Students who completed /i.test(rule)) {
    // The earlier course determines the cohort. It never earns this slot.
    const options = /ECE Elective/i.test(rule) ? lists.ece : lists.technical;
    return clause(full, row.credits, { kind: "oneOf", items: [course(code), pick(options, null)] });
  }
  const other = codes(rule).find((c) => c !== code);
  return clause(full, row.credits, {
    kind: "oneOf",
    items: [course(code), other ? { kind: "allOf", items: [course(other), text] } : text],
  });
}

/** A requirement under the calendar's own words. Unlike a clause's text, a heading always shows. */
function listed(text: string, credits: number | null, req: ProgramReq, heading = text) {
  return clause(text, credits, { kind: "allOf", items: [{ kind: "text", text: heading }, req] });
}

interface Electives {
  technical: Row[];
  ece: Row[];
  /** Names already paired in a narrower, compulsory list. */
  paired: Set<string>;
  /** Physics' groups A and B. */
  groups: Record<string, Row[]>;
  /** Chemical's second table. Only two electives may come from it. */
  substitutes: Row[];
  /** Biomedical's focus areas, in page order. */
  areas: Row[][];
}

/** Elective catalogues: tables of their own, or a heading inside a term's table. */
function electiveLists(tables: Table[]): Electives {
  const lists: Electives = { technical: [], ece: [], paired: new Set(), groups: {}, substitutes: [], areas: [] };
  let before = "";
  for (const table of tables) {
    before = table.before || before;
    const { label } = table;
    const options = table.rows.filter((r) => r.code || /^Other technical elective$/i.test(r.name));
    const group = label.match(/^Group ([AB]) Electives$/i)?.[1];
    if (group) lists.groups[group] = options;
    else if (/^ECE Electives$/i.test(label)) lists.ece = options;
    else if (!label && /Technical Electives Substitutes$/i.test(before)) lists.substitutes = options;
    else if (
      /^Technical Electives$|^Electives [-–] (?:Fall|Winter) Term$/i.test(label) ||
      /^(?:Thesis Electives|.+ Theme) [-–] Year \d$/i.test(label) ||
      (/^Course Code$|^(?:Fall|Winter) Session [-–] Year 4$/i.test(label) &&
        /technical electives$/i.test(before))
    )
      lists.technical.push(...options);
    else if (/^(?:Fall|Winter) Session$/i.test(label)) {
      // A focus area is introduced once and continues in the next term's table.
      if (table.before) lists.areas.push([]);
      lists.areas.at(-1)?.push(...options);
      lists.technical.push(...options);
    }
    for (const { heading, rows } of groups(table.rows, (r) => !r.code && r.name.endsWith(":")))
      if (/^(?:Choose from this list of )?Technical Electives(?: \(see note\))?:$/i.test(heading) ||
          /^Choose two technical electives from the following list:$/i.test(heading))
        lists.technical.push(...rows.filter((r) => r.code));
  }
  // Both names of a renamed course must stay in a single choice. When a
  // second choice accepts the whole first list, any renamed option fits in
  // the first, freeing another course for the second (e.g. Group A or B).
  for (const table of tables.filter(curriculumLabel)) {
    for (const row of table.rows) {
      const single = row.name.match(/^\w+ \((\d)\) (?:Group ([AB])|Technical) Electives$/i);
      if (!single) continue;
      const options = single[2] ? lists.groups[single[2]] ?? [] : lists.technical;
      const renamed = distinct(options.filter((r) => r.former.length));
      if (renamed.length <= Number(single[1]) && renamed.every((r) => r.credits === 0.5))
        for (const r of renamed) lists.paired.add(r.code!);
    }
  }
  return lists;
}

const electiveCounts = (name: string) => [...name.matchAll(/\((\d)\)/g)].map((m) => Number(m[1]));

/** A number of ECE electives, and a number that may come from either list. */
function eceElectives(ece: number, either: number, lists: Electives) {
  const names = new Set(lists.ece.map((r) => r.code));
  const others = lists.technical.filter((r) => !names.has(r.code));
  return pick([...lists.ece, ...others], (ece + either) * 0.5, atMost(either * 0.5, others));
}

/**
 * "Two (2) ECE Electives and Two (2) ECE or Technical Electives and one of:
 * BME498Y1, ESC472H1", where the full-year capstone leaves one elective fewer.
 * The capstone decides how many electives there are, so judge them together.
 */
function capstoneWithElectives({ name, credits }: Row, note: string, capstones: Row[], lists: Electives) {
  const annual = note.match(/take ([A-Z]{3}\d{3}Y\d)Y? will take only one \(1\) ECE or Technical Elective\.$/)?.[1];
  const [ece, either] = electiveCounts(name);
  if (!capstones.some((r) => r.code === annual) || !ece || either !== 2) throw new Error(`Review ${note}`);
  const items = capstones.map(
    ({ code }): ProgramReq => ({
      kind: "allOf",
      items: [course(code!), eceElectives(ece, code === annual ? 1 : either, lists)],
    }),
  );
  return listed(`${name}, and one of: ${list(capstones)}. ${note}`, credits! + 0.5, { kind: "oneOf", items });
}

/** A row such as "Three (3) Technical Electives", with the list it draws from. */
function electiveRow({ name, credits }: Row, lists: Electives, condition?: string) {
  const counts = electiveCounts(name);
  // Physics prints 2.00 for three electives. The count agrees with the total it states.
  const total = counts.length ? counts.reduce((sum, n) => sum + n) * 0.5 : credits;
  const text = condition ? `${name}. ${condition}` : name;
  let rows: Row[] = [];
  if (/\bGroups? [AB]\b/.test(name)) {
    const groups = [...name.matchAll(/\b[AB]\b/g)];
    rows = groups.flatMap(([group]) => lists.groups[group] ?? []);
    if (groups.length > 1) rows = rows.filter((r) => !lists.paired.has(r.code!));
  } else if (/technical elective/i.test(name) && !/\bCS\b/.test(name)) {
    rows = lists.technical;
  }
  if (!rows.length || total === null) return manual(text, total);
  return listed(text, total, pick(rows, total > 0.5 ? total : null), name);
}

const isMixed = (c: ProgramClause) => c.text === "CS/HSS or Technical Elective";

/**
 * "CS/HSS or Technical Elective" rows. The credits stated for each kind leave
 * only one way to divide them, in any order. The technical ones can be matched
 * with the list and the others stay manual. CS/HSS comes first, as Materials
 * suggests.
 */
function splitMixedRows(sections: ProgramReqSection[], prose: string[], technical: Row[]) {
  const rows = sections.filter((s) => s.label?.startsWith("Year ")).flatMap((s) => s.clauses);
  const mixed = rows.filter(isMixed);
  if (!mixed.length) return [];
  const text = prose.join(" ");
  const credits = text.match(
    /must complete ([\d.]+) credits? of Technical Electives, and ([\d.]+) credits? of Complementary Studies/i,
  );
  const counts = [/total of (\d) Technical Electives/, /total of (\d) half year .{0,20}Complementary Studies/];
  const [needed, others] = credits
    ? [Number(credits[1]), Number(credits[2])]
    : counts.map((count) => Number(text.match(count)?.[1]) * 0.5);
  const listedIn = (name: RegExp) =>
    rows.filter((c) => !isMixed(c) && name.test(c.text)).reduce((sum, c) => sum + c.credits!, 0);
  const open = others! - listedIn(/Complementary Studies Elective/);
  if ((needed! - listedIn(/^Technical Elective/) + open) * 2 !== mixed.length)
    throw new Error(`Review elective totals: ${text.slice(0, 80)}`);
  return mixed.map((row, i) => {
    const used = `${row.text}, counted as a ${i < open * 2 ? "CS/HSS" : "technical"} elective`;
    row.req =
      i < open * 2 ? { kind: "text", text: used } : listed(used, 0.5, pick(technical, null)).req;
    return row;
  });
}

/** Positive evidence for an open Engineering technical elective: the local
 * calendar links to the course in a technical list and prints its term. */
function engineeringTechnical(tables: Table[]) {
  const catalogue = eceCatalogue(tables).filter((group) => /technical elective/i.test(group.name));
  const options = [...electiveLists(tables).technical, ...catalogue.flatMap((group) => group.rows)];
  // Some external courses also have local links. Leave shared and external
  // subject codes for approval rather than assuming the offering faculty.
  const departments = /^(?:AER|APS|BME|CHE|CIV|CME|ECE|ESC|MIE|MIN|MSE|ROB)[45]\d\dH1$/;
  return options.filter((r) => r.engineering && r.credits === 0.5 && departments.test(r.code!));
}

function curriculum(id: string, tables: Table[], prose: string[], technical: Row[]) {
  const sections: ProgramReqSection[] = [];
  const terms = new Set<string>();
  const counted = new Set<string>();
  const conditions = new Set<string>();
  const oldCurriculum: string[] = [];
  const streams: Row[][] = [];
  const oldCore: Row[] = [];
  const substitutes = new Map<string, string>();
  for (const line of prose) {
    const [a, b] = codes(line);
    if (!a || !b) continue;
    if (/^Students are able to substitute .* with the online/i.test(line)) substitutes.set(a, b);
    if (/^Students may take .* in place of /i.test(line)) substitutes.set(b, a);
  }
  const alternatives = (code: string) =>
    substitutes.has(code) ? `${code} or ${substitutes.get(code)}` : code;
  const lists = electiveLists(tables);
  // "In place of" applies to the same options in the elective groups too.
  for (const group of Object.values(lists.groups)) {
    const replacements = group.flatMap((row) => substitutes.get(row.code!) ?? []);
    group.push(...rowsFor(replacements, tables));
  }
  const electives = new Set<ProgramClause>();
  const annual: TermChoice[] = [];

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
      // Before Year 4's electives, so that "the other course will be a Technical Elective".
      const year = sections.findIndex((s) => s.label?.startsWith("Year 4"));
      sections.splice(year, 0,
        section("Year 4 · Additional choice", [choice("One of: " + list(options), options)]),
      );
      continue;
    }
    if (
      terms.has(label) ||
      terms.has(label.split(" · ")[0]!) ||
      /technical electives$/i.test(table.before)
    )
      continue;
    terms.add(label);
    const old = id === "AEMECBASC" && label.startsWith("Year 4");
    const clauses: ProgramClause[] = [];
    const extra: ProgramClause[] = [];
    let complete = true;
    let capstone: { row: Row; note: string } | undefined;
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
        if (capstone && /^and one of:$/i.test(heading)) {
          const elective = capstoneWithElectives(capstone.row, capstone.note, block, lists);
          clauses.push(elective);
          electives.add(elective);
          capstone = undefined;
        } else if (/^(?:and |at least )?(?:one|two) of:$/i.test(heading) && block.every((r) => r.code)) {
          const options = block.flatMap((r) => [r, ...rowsFor(codes(alternatives(r.code!)).slice(1), tables)]);
          const text =
            heading.replace(/^and one/, "One") +
            " " +
            block.map((r) => alternatives(r.code!)).join(", ");
          clauses.push(choice(text, options, /^two/i.test(heading) ? 2 : 1));
        } else if (
          /^Choose two technical|^Technical Electives? \(Choose|^Three courses in/i.test(heading)
        ) {
          const count = /Choose One/i.test(heading) ? 1 : /Choose two/i.test(heading) ? 2 : 3;
          if (block.some((r) => /Y\d$/.test(r.code ?? ""))) {
            annual.push({ term: label.split(" · ")[1]!, heading, rows: block, count });
            complete = false;
          } else {
            clauses.push(choice(heading + " " + list(block), block, count));
          }
        } else if (old && /^Stream Courses/i.test(heading)) {
          const choices = groups(block, (r) => !r.code);
          streams.push(...choices.map((g) => g.rows));
          const description = heading + " " + choices.map((g) => g.heading + " — " + list(g.rows)).join(". ");
          oldCurriculum.push(description);
          clauses.push(note("Old curriculum only: " + description));
        } else if (/^(?:technical electives|choose from|and one of)/i.test(heading)) {
          complete &&= old;
        } else {
          throw new Error(`Review ${id} choice group: ${heading}`);
        }
        continue;
      }
      for (const row of block) {
        const { code, name } = row;
        if (!code) {
          if (!/elective|CS\/HSS/i.test(name)) throw new Error(`Review ${id} row: ${name}`);
          if (old) {
            oldCurriculum.push(`${name} (${label.split(" · ")[1]})`);
            clauses.push(note("Old curriculum only: " + name));
            continue;
          }
          // These two flexible slots belong to the combined Years 3 and 4
          // targets below. They do not add another credit on top of them.
          if (/^Elective CS, Natural Science, or Technical Elective/i.test(name)) {
            clauses.push(note(name));
            complete = false;
            continue;
          }
          // Mineral's note specifies five electives across both terms, not five
          // per term. Chemical has joint thesis/elective requirements below.
          if (id === "AECHEBASC" || (id === "AELMEBASC" && label.startsWith("Year 4"))) {
            complete = false;
            continue;
          }
          const capstoneNote =
            /ECE Electives and/i.test(name) && prose.find((p) => /^Students who choose to take BME498Y1/i.test(p));
          if (capstoneNote) {
            conditions.add(capstoneNote);
            capstone = { row, note: capstoneNote };
            continue;
          }
          // This note changes the sessions the courses in the row may be
          // taken in. Keep it with the actual target.
          const adjustment = /Group A Electives/i.test(name)
            ? prose.find((p) => /^Students who take 2 Group A electives/i.test(p))
            : undefined;
          const elective = electiveRow(row, lists, adjustment);
          clauses.push(elective);
          if (elective.req?.kind !== "text") electives.add(elective);
          if (adjustment) {
            conditions.add(adjustment);
            if (!reqText(elective.req!).includes(adjustment)) clauses.push(note(adjustment));
          }
          continue;
        }
        if (counted.has(code)) continue; // annual courses also appear in Winter
        counted.add(code);
        const rule = conditionalRule(row, prose);
        if (old) {
          // The published fourth-year table applies only to the old cohort.
          oldCore.push(row);
          oldCurriculum.push(name);
          clauses.push(note("Old curriculum only: " + name));
        } else if (rule) {
          conditions.add(rule);
          const requirement = conditional(row, rule, lists);
          if (/^CAPSTONE REQUIREMENT:/i.test(rule)) clauses.push(requirement);
          else {
            // The alternative uses a spare elective, after the regular list.
            if (/half-year thesis/i.test(rule)) extra.unshift(requirement);
            else extra.push(requirement);
            electives.add(requirement);
            if (/^Students who completed /i.test(rule))
              extra.push(manual("Confirm that the selected course follows your cohort rule. " + rule));
          }
        } else if (substitutes.has(code)) {
          clauses.push(choice(alternatives(code), rowsFor(codes(alternatives(code)), tables)));
        } else {
          clauses.push(required(row));
        }
      }
    }
    clauses.push(...extra);
    if (capstone) throw new Error(`Review ${id} capstone: ${capstone.note}`);
    if (clauses.length) {
      const terms = section(old ? label + " (old curriculum)" : label, clauses);
      // Without its electives a term would seem to need less than it does.
      sections.push(complete ? terms : { ...terms, credits: null });
    }
  }
  if (!sections.length) throw new Error(`No curriculum found for ${id}`);
  const rules: ProgramClause[] = [];
  if (annual.length) {
    const open = prose.find((line) => /any 400 or 500 level technical course offered in Engineering/i.test(line));
    const choices = annual.flatMap((t) => t.rows);
    const excluded = new Set([...counted, ...choices.flatMap(codesOf)]);
    const others = open ? technical.filter((row) => !excluded.has(row.code!)) : [];
    const both = bothTerms(annual, others);
    sections.push(section("Year 4 · Additional choice", [both]));
    if (open) {
      conditions.add(open);
      rules.push(clause(open, null, {
        kind: "oneOf",
        items: [
          covers(both.credits!, choices, "All courses from the printed term lists"),
          { kind: "text", text: open },
        ],
      }));
    }
  }
  for (const line of prose) {
    if (id === "AEMECBASC" && /^For students who entered Year 3/.test(line)) {
      const requirements = prose.slice(prose.indexOf(line));
      rules.push(...cohortChoices(requirements, lists.technical, oldCore, streams));
      // The transcript has neither the cohort nor the prior stream selections.
      requirements.splice(1, 0, oldCurriculum.join(". ") + ".");
      rules.push(manual("Confirm your cohort, earlier streams and CS/NS electives. " +
        [...new Set(requirements.filter((r) => !/marked with an asterisk/i.test(r)))].join(" ")));
      break;
    }
    if (
      rules.some((rule) => rule.text === line) ||
      conditions.has(line) ||
      /^Students are able to substitute|^ENGINEERING ECONOMICS REQUIREMENT/i.test(line)
    )
      continue;
    if (/1000-level .*as Technical Electives with approval/i.test(line)) {
      const courses = [];
      for (const next of prose.slice(prose.indexOf(line) + 1)) {
        if (!/^[A-Z]{3}\d{4}\b/.test(next)) break;
        courses.push(next);
      }
      rules.push(note([line, ...courses].join(" · ")));
      continue;
    }
    const linked = linkedRules(line, tables, lists);
    if (linked) {
      // Materials repeats its rule above each year's lists.
      if (rules.some((rule) => rule.text === linked[0]!.text)) continue;
      // Many science electives are also in a group. Settle that one course first.
      const depth = /^MATH\/SCIENCE/.test(line) ? rules.findIndex((r) => /^DEPTH/.test(r.text)) : -1;
      rules.splice(depth < 0 ? rules.length : depth, 0, ...linked);
      // Aerospace's minimums are about the courses its own choices claim.
      if (!/^Students must take/.test(line))
        for (const rule of linked) if (rule.req && rule.req.kind !== "text") electives.add(rule);
      continue;
    }
    if (id === "AEINDBASC" && /^For students following the .* curriculum:/i.test(line)) {
      // Industrial repeats both cohorts after each year. Ask for a single
      // check of the applicable HSS minimum, without counting credits twice.
      if (!rules.some((r) => r.text.startsWith("For students following the "))) {
        const cohorts = prose.filter((p) => /^For students following the .* curriculum:/i.test(p));
        rules.push(manual([...new Set(cohorts)].join(" ")));
      }
      continue;
    }
    if (
      /^(?:FREE ELECTIVE|COMPLEMENTARY STUDIES) REQUIREMENT/i.test(line) ||
      /^(?:Students are required to complete 4 half-courses|\*In order to graduate|CS\/HSS Requirement -|At least two of the four half credit Complementary Studies)/i.test(
        line,
      ) ||
      /600 hours|all CEAB requirements|^To satisfy the CEAB|^All students must graduate/i.test(line) ||
      /^In years 3 and 4,|students must complete [\d.]+ credits? of Technical Electives/i.test(line)
    ) {
      rules.push(manual(line, statedElectives(line)));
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
  for (const row of splitMixedRows(sections, prose, lists.technical))
    if (row.req?.kind !== "text") electives.add(row);
  pairForThesis(sections, electives, lists.technical);
  reserveCore(sections, electives);
  // Group membership is needed to see which lists the ECE breadth and depth
  // rules draw from.
  const options = oldCore.length ? [note("Technical electives: " + list(distinct(lists.technical)))] : eceOptions(tables);
  if (options.length) sections.push(section("Years 3 and 4 · Course options", options));
  return sections;
}

/**
 * Materials asks for its electives in rows of 0.5 credit and lists a full-year
 * thesis worth 1.0 among them. Other pages spell out what that means: "6
 * Technical Electives (or 4 Technical Electives and CHE499Y1: Thesis)". So let
 * the thesis fill two rows, and offer only half courses in the rest.
 */
function pairForThesis(sections: ProgramReqSection[], electives: Set<ProgramClause>, technical: Row[]) {
  const thesis = distinct(technical).filter((r) => r.credits === 1);
  const isSingle = (c: ProgramClause) =>
    electives.has(c) && c.credits === 0.5 && thesis.some((r) => reqCodes(c.req!).includes(r.code!));
  const pair = sections
    .map((s) => s.clauses.filter((c) => isSingle(c) && !isMixed(c)))
    .find((rows) => rows.length === 2);
  if (!pair) {
    if (sections.some((s) => s.clauses.some(isSingle))) throw new Error(`Review ${list(thesis)}`);
    return;
  }
  const name = `Two Technical Electives, or ${list(thesis)} in place of both`;
  const both = listed(name, 1, pick(technical, 1));
  electives.add(both);
  const taken = new Set(thesis.map((r) => r.code!));
  for (const s of sections)
    s.clauses = s.clauses.flatMap((c) => {
      if (c === pair[0]) return [both];
      if (c === pair[1]) return [];
      if (isSingle(c)) c.req = without(c.req!, taken);
      return [c];
    });
}

interface TermChoice {
  term: string;
  heading: string;
  rows: Row[];
  count: number;
}

/**
 * "Choose two" in Fall and again in Winter, with the full-year thesis printed in
 * both lists. The thesis is one of the two in each term, so judge the terms
 * together: either all half courses, or one fewer in each term and the thesis.
 */
function bothTerms(terms: TermChoice[], others: Row[]) {
  const thesis = distinct(terms.flatMap((t) => t.rows).filter((r) => /Y\d$/.test(r.code ?? "")));
  if (terms.length !== 2 || thesis.length !== 1 || terms[0]!.count !== terms[1]!.count)
    throw new Error(`Review annual options: ${list(thesis)}`);
  const { code } = thesis[0]!;
  const options = (term: TermChoice, credits: number, halfThesis: boolean) => {
    const rows = term.rows.filter(
      (r) => r.code && r.code !== code && (halfThesis || r.code.slice(0, -2) !== code!.slice(0, -2)),
    );
    const name = `the ${term.term} list, or another approved technical elective`;
    const options = [{ name, code: undefined, former: [], credits: null }, ...rows];
    const usual = pick(options, credits > 0.5 ? credits : null);
    const session = term.term === "Fall" ? "F" : "S";
    const extra = others.filter((row) => row.session?.split("/").includes(session));
    if (!extra.length) return usual;
    // Prefer the named options. Each term has one "Other Technical Elective" slot.
    const expanded = pick([...options, ...extra], credits, atMost(0.5, extra));
    return { kind: "oneOf" as const, items: [usual, expanded] };
  };
  const credits = terms[0]!.count * 0.5;
  return clause(
    terms.map((t) => `${t.term}: ${t.heading} ${list(t.rows)}`).join(". "),
    credits * 2,
    {
      kind: "oneOf",
      items: [
        { kind: "allOf", items: terms.map((t) => options(t, credits, true)) },
        { kind: "allOf", items: [...terms.map((t) => options(t, credits - 0.5, false)), course(code!)] },
      ],
    },
  );
}

function reqText(req: ProgramReq): string {
  if (req.kind === "text") return req.text;
  const parts = req.kind === "chooseCredits" ? req.from : "items" in req ? req.items : [];
  return parts.map(reqText).join(" ");
}

/** Credits for rules that count electives no row of the table does. */
function statedElectives(line: string) {
  if (/^COMPLEMENTARY STUDIES REQUIREMENT: In each of terms 3F, 3S, 4F, and 4S/.test(line)) return 2;
  const count = line.match(/^In years 3 and 4, students must complete (?:a total of )?(\d) /)?.[1];
  return count ? Number(count) * 0.5 : null;
}

const numbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/** Rules whose courses the page lists elsewhere. */
function linkedRules(line: string, tables: Table[], lists: Electives): ProgramClause[] | undefined {
  // ECE: "A minimum of three kernel courses from Group C and one kernel course from Group B"
  if (/^(?:BREADTH|DEPTH) REQUIREMENT/.test(line)) {
    const catalogue = eceCatalogue(tables);
    const parts = [
      ...line.matchAll(/(one|two|three) (?:additional )?(kernel )?courses? from (Group [ABC])/g),
    ].map(([, count, kernel, group]) => ({
      credits: numbers[count!]! * 0.5,
      rows: catalogue
        .filter((c) => c.name.startsWith(group!) && (!kernel || /kernel/i.test(c.name)))
        .flatMap((c) => c.rows),
    }));
    if (parts.length !== 2 || parts.some((p) => !p.rows.length)) throw new Error(`Review ${line}`);
    const items: ProgramReq[] = [
      { kind: "text", text: line },
      ...parts.map(({ credits, rows }) => pick(rows, credits > 0.5 ? credits : null)),
    ];
    return [clause(line, parts[0]!.credits + parts[1]!.credits, { kind: "allOf", items })];
  }
  if (/^MATH\/SCIENCE REQUIREMENT: At least one /.test(line)) {
    return [listed(line, 0.5, pick(scienceElectives(tables), null))];
  }
  if (/^TECHNICAL ELECTIVE REQUIREMENT: A minimum of three /.test(line)) {
    const rows = eceCatalogue(tables).flatMap((c) => c.rows);
    return [listed(line, 1.5, pick(rows, 1.5))];
  }
  if (/^FREE ELECTIVE REQUIREMENT: One is required and may be an ECE course/i.test(line)) {
    const items: ProgramReq[] = [
      { kind: "pool", credits: 0.5, subject: "ECE", description: "One additional ECE course" },
      { kind: "text", text: "A non-technical (CS/HSS) course" },
    ];
    return [listed(line, 0.5, { kind: "oneOf", items })];
  }
  // Chemical: four of the six must come from the first table.
  if (/^In years 3 and 4, students must complete a total of 6 Technical Electives \(or 4 /.test(line)) {
    const all = [...lists.technical, ...lists.substitutes];
    const thesis = codes(line)[0]!;
    const items = [
      pick(all, 3, atMost(1, lists.substitutes)),
      { kind: "allOf" as const, items: [pick(lists.technical, 2), course(thesis)] },
    ];
    return [listed(line, 3, { kind: "oneOf", items })];
  }
  // Mineral states three targets in one note.
  const mineral = line.match(
    /^\*Note: (Students are required to select 5 electives in Year 4\.) These must include (2 technical electives) \(1\.0 credits\) and (2 CS\/HSS electives) \(1\.0 credits\) and (1 Free Elective) \(0\.50 credits\)/,
  );
  if (mineral) {
    const load = line.match(/[^.]*minimum required course load of [\d.]+ credits per term\./i);
    return [
      listed("Year 4: " + mineral[2], 1, pick(lists.technical, 1)),
      manual("Year 4: " + mineral[3], 1),
      manual("Year 4: " + mineral[4], 0.5),
      ...(load ? [manual(load[0].trim())] : []),
      note(line),
    ];
  }
  // Materials: the term rows count the five electives. This judges their level.
  const materials = line.match(/A total of 5 Technical Electives[^.]+\./i)?.[0];
  if (materials) {
    const upper = lists.technical.filter((r) => /^[A-Z]{3}[45]/.test(r.code ?? ""));
    if (!/at least two of which must be from the 400-\/500-/.test(materials)) throw new Error(`Review ${line}`);
    const approval = line.match(/Other courses can (?:also )?be considered [^.]+\./)?.[0];
    if (!approval) throw new Error(`Review ${line}`);
    return [clause(materials, null, covers(1, upper, materials)), note(approval)];
  }
  // Aerospace: rules about the courses already picked from the term lists.
  if (/^Students must take a half-year thesis in 4F or 4S, or take a full-year thesis/.test(line)) {
    const theses = tables.flatMap((t) => t.rows).filter((r) => /^ESC499/.test(r.code ?? ""));
    return [clause(line, null, covers(0.5, theses, line))];
  }
  const least = line.match(/^Students must take at least (one|three) of [A-Z]{3}\d/);
  if (least) return [clause(line, null, covers(numbers[least[1]!]! * 0.5, rowsFor(codes(line), tables), line))];
  // Biomedical: "a minimum of two technical electives from one focus area (A; B; C; or D)"
  const areas = line.match(/^Students are required to take a minimum of two technical electives from one focus area \((.+)\)/);
  if (areas) {
    const names = areas[1]!.split(/; (?:or )?/);
    if (names.length !== lists.areas.length) throw new Error(`Review focus areas: ${line}`);
    const items = names.map((name, i) => covers(1, lists.areas[i]!, `two technical electives from ${name}`));
    return [clause(line, null, { kind: "oneOf", items })];
  }
  // These limits apply to all courses taken, even those no clause claims.
  if (/^Students (?:enrolled .* may take a maximum|may take only one of)/i.test(line)) return [manual(line)];
}

/** A minimum over courses the other rows already count. */
function covers(credits: number, rows: Row[], description: string): ProgramReq {
  return { kind: "coverage", credits, courses: distinct(rows.filter((r) => r.code)).flatMap(codesOf), description };
}

/**
 * Rows claim completed courses in order, so an elective row must not offer a
 * course the program requires or one that a later choice needs. A minimum over
 * the electives must not count the course a core choice has used.
 */
function reserveCore(sections: ProgramReqSection[], electives: Set<ProgramClause>) {
  for (const s of sections) {
    const first = s.clauses.findIndex((c) => electives.has(c));
    const choices = s.clauses.filter(
      (c, i) => first >= 0 && i > first && !electives.has(c) && c.req && c.req.kind !== "text",
    );
    if (choices.length)
      s.clauses.splice(0, s.clauses.length, ...s.clauses.slice(0, first), ...choices,
        ...s.clauses.slice(first).filter((c) => !choices.includes(c)));
  }
  const clauses = sections.flatMap((s) => s.clauses);
  const core = clauses.filter((c) => !electives.has(c) && c.req);
  const offered = new Set([...electives].flatMap((c) => (hasCoverage(c.req!) ? [] : reqCodes(c.req!))));
  for (const s of sections)
    s.clauses = s.clauses.map((c) => {
      if (!electives.has(c)) return c;
      const rest = core.filter(
        (other) => other.req!.kind === "course" || clauses.indexOf(other) > clauses.indexOf(c),
      );
      const required = without(c.req!, new Set(rest.flatMap((r) => reqCodes(r.req!))));
      const choices = core.filter((other) => !rest.includes(other) && other.req!.kind === "oneOf");
      return clause(c.text, c.credits, choices.reduce((req, choice) => besideChoice(req, choice, offered), required));
    });
}

/**
 * "If students take both MSE401H1F and MSE543H1F, one of the courses will be 4th
 * year core courses and the other course will be a Technical Elective." A
 * minimum sees both courses but not which row used them. So it either leaves the
 * core choice out, or counts all of it and asks for that much more.
 */
function besideChoice(req: ProgramReq, choice: ProgramClause, offered: Set<string>): ProgramReq {
  if (req.kind === "oneOf")
    return { ...req, items: req.items.map((item) => besideChoice(item, choice, offered)) };
  if (req.kind !== "coverage") return req;
  const options = reqCodes(choice.req!);
  const alone = without(req, new Set(options));
  if (reqCodes(alone).length === req.courses!.length) return req;
  // An option outside the minimum's list must not reach it through an elective row.
  if (options.some((code) => offered.has(code) && !req.courses!.includes(code)))
    throw new Error(`Review ${req.description}`);
  const both = {
    ...req,
    credits: req.credits + choice.credits!,
    courses: [...new Set([...req.courses!, ...options])],
    description: `one fewer if you take both ${options.join(" and ")}`,
  };
  return { kind: "oneOf", items: [alone, both] };
}

/**
 * Rows claim completed courses in order, and a choice takes the first option
 * that fits. Put the courses that the fewest later lists offer first, so that
 * each row leaves the next ones what they need. `later` has the number of those
 * lists for each course, and the result adds this requirement's own.
 */
function leastSharedFirst(req: ProgramReq, later: Map<string, number>): Map<string, number> {
  switch (req.kind) {
    case "allOf":
      return req.items.reduceRight((uses, item) => leastSharedFirst(item, uses), later);
    case "oneOf":
    case "chooseCredits":
      break;
    default:
      return later;
  }
  const options = req.kind === "oneOf" ? req.items : req.from;
  if (req.kind === "oneOf" && options.some((r) => r.kind !== "course" && r.kind !== "text")) {
    // Only one of these is used, so they don't compete with each other.
    const branches = options.map((item) => leastSharedFirst(item, later));
    const names = new Set(branches.flatMap((uses) => [...uses.keys()]));
    return new Map([...names].map((code) => [code, Math.max(...branches.map((uses) => uses.get(code) ?? 0))]));
  }
  // Text has no codes and stays in front.
  const shared = (option: ProgramReq) => Math.max(0, ...reqCodes(option).map((code) => later.get(code) ?? 0));
  const limit = req.kind === "chooseCredits" ? req.limit : undefined;
  // A list with a maximum isn't read in order, and needs the courses under it less.
  if (!limit) options.sort((a, b) => shared(a) - shared(b));
  const uses = new Map(later);
  for (const code of new Set(reqCodes(req)))
    uses.set(code, (uses.get(code) ?? 0) + (limit?.courses.includes(code) ? 0.5 : 1));
  return uses;
}

function hasCoverage(req: ProgramReq): boolean {
  return req.kind === "coverage" || ("items" in req && req.items.some(hasCoverage));
}

function without(req: ProgramReq, taken: Set<string>): ProgramReq {
  const keep = (items: ProgramReq[]) =>
    items.filter((r) => r.kind !== "course" || !taken.has(r.code)).map((r) => without(r, taken));
  switch (req.kind) {
    case "allOf":
    case "oneOf":
      return { ...req, items: keep(req.items) };
    case "chooseCredits": {
      const limit = req.limit && { ...req.limit, courses: req.limit.courses.filter((c) => !taken.has(c)) };
      return { ...req, from: keep(req.from), ...(limit && { limit }) };
    }
    case "coverage":
      return { ...req, courses: req.courses!.filter((c) => !taken.has(c)) };
    default:
      return req;
  }
}

/** ECE's groups of kernel courses and technical electives. */
function eceCatalogue(tables: Table[]) {
  const sets = new Map<string, Row[]>();
  for (const table of tables) {
    const group = table.before.match(/Group [ABC] Courses$/i)?.[0];
    if (!group || !/^(?:Fall|Winter) Term .*Year 3 or 4/i.test(table.label)) continue;
    for (const { heading, rows } of groups(table.rows, (r) => !r.code)) {
      const name = group + " · " + heading.toLowerCase();
      sets.set(name, [...(sets.get(name) ?? []), ...rows]);
    }
  }
  return [...sets].map(([name, rows]) => ({ name, rows: distinct(rows) }));
}

function scienceElectives(tables: Table[]) {
  const start = tables.findIndex((t) => /SCIENCE\/MATH ELECTIVES$/i.test(t.before));
  if (start < 0) return [];
  const rest = tables.slice(start).filter((t) => /^(?:Fall|Winter) Term .*Year 3 or 4/i.test(t.label));
  return distinct(rest.flatMap((t) => t.rows).filter((r) => r.code));
}

function eceOptions(tables: Table[]) {
  const options = eceCatalogue(tables).map(({ name, rows }) => note(name + ": " + list(rows)));
  const science = scienceElectives(tables);
  if (science.length) options.push(note("Science/math electives: " + list(science)));
  return options;
}

/** Both paths need four electives, including a starred design course. The
 * fifth replaces the old capstone and two stream choices in the new path. */
function cohortChoices(lines: string[], technical: Row[], core: Row[], streams: Row[][]) {
  const counts = lines.flatMap((line) =>
    [...line.matchAll(/(\d+) Technical Electives from our approved list/gi)].map((m) => Number(m[1])),
  );
  const design = distinct(technical.filter((r) => r.name.includes("*")));
  const multi = streams.filter((group) => group.length > 1);
  if (counts.join() !== "4,5" || !design.length || core.length !== 1 || !streams.length || multi.length > 1 ||
      !lines.some((line) => /same two streams/i.test(line)) ||
      lines.filter((line) => /at least one .*marked with an asterisk/i.test(line)).length !== 2)
    throw new Error("Review fourth-year streams and technical electives");
  const old: ProgramReq = {
    kind: "allOf",
    items: [course(core[0]!.code!), pick(streams.flat(), 1, multi[0] && atMost(0.5, multi[0]))],
  };
  const path = `Old curriculum: ${list(core)} and one course from each of two streams. New curriculum: a fifth technical elective.`;
  // An annual thesis and its half-year version can only fill one of the
  // common choices, so neither is needed in the fifth slot.
  const fifth = technical.filter((r) => !/thesis/i.test(r.name));
  return [
    choice("Engineering design courses marked with an asterisk: " + list(design), design),
    choice("Three other technical electives from the approved list", technical, 3),
    clause(path, null, { kind: "oneOf", items: [old, pick(fifth, null)] }),
  ];
}

// Certificates mostly use headings inside tables. The AI and Bioengineering
// minors follow this convention too (even though AI's table says "Year 1").
function tableRequirements(id: string, tables: Table[], prose: string[]) {
  const clauses: ProgramClause[] = [];
  let project: Row[] = [];
  for (const { label, rows } of tables) {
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
      const heading = group.heading || (/^As needed/i.test(label) ? label : "");
      let { rows } = group;
      if (/^As needed to bring credit weight to 3\.0/i.test(heading)) {
        // Bioengineering's themes also name courses from its earlier choices, which
        // count here once those choices are filled.
        const themes = prose.filter((p) => /\btheme: [A-Z]{3}\d/.test(p)).flatMap(codes);
        rows = distinct([...rows, ...rowsFor(themes, tables)]);
        // The last choice can itself be a full-year project, so the top-up
        // list is conditional. Keep both in one target, of which at least one
        // course comes from the first list.
        const { text } = clauses.pop()!;
        const total = 3 - section("Core", clauses).credits!;
        const first = new Set(project.map((r) => r.code));
        const extra = rows.filter((r) => !first.has(r.code));
        clauses.push(
          clause(
            `${text}. ${heading} ${list(rows)}`,
            total,
            pick([...project, ...rows], total, atMost(total - 0.5, extra)),
          ),
        );
        continue;
      }
      if (/^(?:required|mandatory)/i.test(heading) || (!heading && rows.length === 1)) {
        clauses.push(...rows.map(required));
        continue;
      }
      const title = heading || prose.find((p) => /minimum of 3 courses from the list/i.test(p));
      if (!title) throw new Error(`Review ${id}: unlabelled course list`);
      const count = /(?:three|3)\b/i.test(title) ? 3 : /^(?!one or two).*two/i.test(title) ? 2 : 1;
      clauses.push(choice(title + " " + list(rows), rows, count, exclusions(prose, rows)));
      project = rows;
    }
  }
  return clauses;
}

/** "Only one of ECE345, ECE358, CSC263 and MIE245 may be taken as they are exclusions." */
function exclusions(prose: string[], rows: Row[]) {
  const line = prose.find((p) => /Only one of (?:[A-Z]{3}\d{3}(?:, | and )?)+ may be taken/.test(p));
  const names: string[] = line?.match(/[A-Z]{3}\d{3}/g) ?? [];
  const same = rows.filter((r) => names.includes(r.code?.slice(0, 6) ?? ""));
  return same.length > 1 ? atMost(0.5, same) : undefined;
}

// Some programs describe the requirements in prose and repeat the courses
// sorted by term. Those tables indicate availability only. Parse the prose
// before the first table, preserving repeated "One of" headings in order.
function proseRequirements(id: string, html: string, tables: Table[], prose: string[]) {
  // A nested list can be followed by a required course in the parent
  // list (e.g. BME498Y1). End a run of options at the closing list tag.
  const lines = html.split(/<table\b/i)[0]!
    .split(/<\/(?:ol|ul)>/i)
    .flatMap((part) => [...paragraphs(part), ""]);
  const start = lines.findIndex((line) => /^The requirements for/i.test(line));
  if (start < 0) throw new Error(`Missing requirements for ${id}`);
  const clauses: ProgramClause[] = [];
  // A condition on the three courses below, worth nothing by itself.
  const intro = lines[start]!;
  const affiliation = /at least one course must be FASE affiliated/i.test(intro);
  if (affiliation) {
    // Engineering links to its own courses locally and to Arts & Science externally.
    const local = tables.flatMap((t) => t.rows.filter((r) => r.engineering));
    const rule = "At least one selected course must be FASE affiliated.";
    clauses.push(clause(intro, 0, {
      kind: "oneOf",
      items: [covers(0.5, local, rule), { kind: "text", text: "Other affiliation confirmed by the Faculty" }],
    }));
  }
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^Notes?:/i.test(line)) break;
    if (/^(?:(?:two|three|four) (?:\(\d\) )?(?:course electives|other)|4\) Choose)/i.test(line)) {
      const credits = /^two/i.test(line) ? 1 : /^three/i.test(line) ? 1.5 : 2;
      const project = /if the thesis or capstone project is/i.test(line) ? clauses.pop() : undefined;
      clauses.push(...minorElectives(line.replace(/^4\) /, ""), credits, tables, prose, project));
      break;
    }
    if (
      /^(?:(?:choose )?one\b|equity and justice|technology and society|ethics and broader)/i.test(line)
    ) {
      const items: string[] = [];
      while (lines[i + 1]?.match(/^[A-Z]{3,4}\d{2,3}[HY]\d/)) items.push(lines[++i]!);
      const rows = rowsFor(codes(items.join(" ")), tables);
      const text = line + " " + list(rows);
      if (affiliation) rows.sort((a, b) => Number(!!b.engineering) - Number(!!a.engineering));
      if (lines[i + 1]?.startsWith("Thesis or Capstone")) {
        const name = lines[++i]!;
        const project: Row = { name, code: undefined, former: [], credits: null };
        clauses.push(choice(text + " or " + name, [project, ...rows]));
      } else {
        clauses.push(choice(text, rows));
      }
      continue;
    }
    if (/^Required Departmental|^MUN\d/.test(line)) {
      clauses.push(choice(line, rowsFor(codes(line), tables)));
      continue;
    }
    if (/^(?:\d\) )?[A-Z]{3,4}\d{2,3}[HY]\d/.test(line)) {
      const row = rowsFor(codes(line).slice(0, 1), tables)[0]!;
      if (id === "AEMINBME" && row.code === "CHE353H1") {
        const exception = lines.find((line) => line.includes("can replace CHE353H1"));
        if (!exception) throw new Error("Review Biomedical Engineering transfer exception");
        clauses.push(conditional({ ...row, name: line, credits: 0.5 }, exception));
      } else if (row.credits !== null) clauses.push(required(row));
      else clauses.push(choice(line, rowsFor(codes(line), tables)));
    }
  }
  return clauses;
}

/**
 * "Four (4) other electives from the list of designated courses". The page
 * splits the list in two and asks for a minimum from one of the halves, which
 * makes the rest of the target a maximum for the other.
 */
function minorElectives(line: string, credits: number, tables: Table[], prose: string[], project?: ProgramClause) {
  const lists = minorLists(tables);
  const rule = [line, ...prose].join(" ");
  const [preferred, minimum] =
    /at least (?:2|two)(?: electives)? must be from the Advanced category/i.test(rule)
      ? ["Advanced Courses", 1]
      : /at least 1\.0 FCE must come from List A/i.test(rule)
        ? ["List A", 1]
        : /At least one elective \(0\.5 FCE\) must come from the Technical/i.test(rule)
          ? ["One (1) Technical Elective", 0.5]
          : [undefined, 0];
  if (preferred ? !lists.has(preferred) || lists.size !== 2 : lists.size !== 1)
    throw new Error(`Review elective lists: ${line}`);
  const rows = [...lists.values()].flat();
  const first = new Set(preferred && lists.get(preferred)!.map((r) => r.code));
  const rest = rows.filter((r) => r.code && !first.has(r.code));
  // Three electives (including two Advanced) are common to both paths.
  // Approval of a project and confirmation of its weight are separate facts.
  if (project) {
    const reduced = line.match(/(\d\.\d) FCE weight, students will only require (\w+) electives/i);
    if (!reduced || !/Thesis or Capstone/i.test(project.text)) throw new Error("Review " + line);
    const common = numbers[reduced[2]!]! * 0.5;
    if (common !== credits - 0.5 || common < minimum) throw new Error("Review " + line);
    const extra = `Remaining 0.5 FCE from a fourth elective or the second half of an approved ${reduced[1]} FCE thesis or capstone`;
    // Keep the named project alternative available unless the Advanced
    // minimum needs it. In that case the project itself needs approval.
    const limit = atMost(common - minimum, rest);
    const regular = rows.filter((r) => !project.courses.includes(r.code!));
    const secondHalf: Row = { name: "Second half of an approved project", code: undefined, former: [], credits: null };
    return [
      clause("Three electives including two Advanced", common, {
        kind: "oneOf", items: [pick(regular, common, limit), pick(rows, common, limit)],
      }),
      project,
      listed(extra, credits - common, pick([secondHalf, ...rows], null)),
      note(line),
    ];
  }
  const req = pick(rows, credits, preferred ? atMost(credits - minimum, rest) : undefined);
  // The heading restates the same credit target and stays visible above the options.
  return [listed(line, credits, req)];
}

/** Each possible prefix needs at least one selected course outside it. */
function mixedPrefixes(line: string, clauses: ProgramClause[]) {
  const prefixes = [...new Set(clauses.flatMap((c) => c.courses.map((code) => code.slice(0, 3))))];
  const items = prefixes.map((prefix): ProgramReq => ({
    kind: "coverage",
    credits: 0.5,
    subjects: prefixes.filter((other) => other !== prefix),
    description: "At least one course outside " + prefix,
  }));
  return clause(line, null, { kind: "allOf", items });
}

/** Prefer a complete unrestricted selection. Check the student's home program
 * just once if a restricted option is needed, even across several choices. */
function homeProgram(line: string, clauses: ProgramClause[]) {
  const restricted = new Set(codes(line));
  const unrestricted: string[] = [];
  let credits = 0;
  for (const c of clauses) {
    if (!c.req || !c.courses.some((code) => restricted.has(code))) continue;
    const other = without(c.req, restricted);
    unrestricted.push(...reqCodes(other));
    credits += c.credits!;
    if (c.req.kind === "oneOf" && c.req.items.every((item) => item.kind === "course")) {
      const restrictedOption = (item: ProgramReq) => Number(item.kind === "course" && restricted.has(item.code));
      c.req.items.sort((a, b) => restrictedOption(a) - restrictedOption(b));
    } else {
      c.req = { kind: "oneOf", items: [other, c.req] };
    }
  }
  if (!credits) throw new Error("Review restricted options: " + line);
  return clause(line, null, {
    kind: "oneOf",
    items: [
      { kind: "coverage", credits, courses: unrestricted, description: "Use unrestricted options for these choices" },
      { kind: "text", text: line },
    ],
  });
}

function credential(id: string, html: string, tables: Table[], prose: string[]) {
  const useProse =
    ["AECERJEDI", "AECERPHEN", "AECERPPGE"].includes(id) ||
    (id.startsWith("AEMIN") && !["AEMINAIEN", "AEMINBIO"].includes(id));
  const clauses = useProse
    ? proseRequirements(id, html, tables, prose)
    : tableRequirements(id, tables, prose);
  if (!clauses.length) throw new Error(`Empty requirements for ${id}`);
  // Music Technology prints 0.00 beside one of "3 courses (1.5 FCE)".
  const stated = Number(prose.join(" ").match(/minimum of \d courses \((\d\.\d) FCE\)/)?.[1]);
  const blank = clauses.filter((c) => c.req?.kind === "course" && c.credits === 0);
  const printed = section("Core", clauses).credits;
  if (stated && blank.length === 1 && printed !== null && printed < stated) {
    clauses.push(manual(
      `The calendar lists ${blank[0]!.courses[0]} at 0.00. Confirm how the remaining ${stated - printed} FCE of the stated ${stated} FCE minimum is satisfied.`,
      stated - printed,
    ));
  }
  const notes: ProgramClause[] = [];
  for (const line of new Set(prose)) {
    const sharing = line.match(/no course counted for degree credit,? can be counted for more than one minor or certificate[.]/i);
    // This sentence sometimes follows the timetable disclaimer in the same paragraph.
    const approval = line.match(/Students must secure approval from their home department before selecting [^.]+\./i);
    if (sharing) notes.push(manual(sharing[0].replace(/^no/i, "No")));
    // Even disjoint course sets cannot earn two mutually exclusive credentials.
    else if (/^Students may only receive credit on their transcript for one of\b/i.test(line))
      notes.push(manual(line));
    else if (approval) notes.push(note(approval[0]));
    else if (/may be only used towards the Minor by/i.test(line)) notes.push(homeProgram(line, clauses));
    else if (/not all can have the same course prefix/i.test(line)) notes.push(mixedPrefixes(line, clauses));
    else if (/^Of the .*Advanced category|^At least 2 electives.*Advanced category/i.test(line))
      notes.push(note(line));
    else if (/^Of the /i.test(line)) notes.push(manual(line));
    else if (
      /not eligible|with the exception of students|except (?:those|students|the Lassonde)|not allowed|only open to|^Robotics Major students/i.test(
        line,
      ) ||
      /not offered in|^Students pursuing .*minimum of 3 courses \(1\.5 FCE\)|^Departmental Thesis \(requires approval/i.test(
        line,
      ) ||
      /^Note: (?:Only|Enrollment)|^If a student|^A (?:thesis|Biomedical Engineering Minor student)|^Either a /i.test(
        line,
      ) ||
      // Conditions on the electives the app now matches with the list.
      /^Some departments may require|^(?:The )?(?:Faculty of )?Arts (?:and|&) Science courses listed below/i.test(line) ||
      /only eligible for Free Elective|Technical Elective Substitutions|^Note (?:on|for) Electives:/i.test(line) ||
      /^If a Thesis|^Entry into|^\*|^#|^This minor program will no longer|^Courses requiring special|^Enrolment in/i.test(
        line,
      )
    ) {
      // An introductory paragraph can include both an exception and advice on overlapping courses.
      const conditions = line
        .split(/(?<=\.) (?=[A-Z])/)
        .filter((sentence) =>
          /except (?:students|those)|with the exception of students|will have to take additional courses/i.test(sentence),
        );
      notes.push(note((conditions.join(" ") || line).replace(/ Courses in italics are restricted.*$/i, "")));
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
    const electives = [...minorLists(tables)].map(([name, rows]) => note(name + ": " + list(rows)));
    if (electives.length) sections.push(section("Elective options", electives));
  }
  return sections;
}

function minorLists(tables: Table[]) {
  const lists = new Map<string, Row[]>();
  let category = "";
  for (const table of tables) {
    const headings = [table.before, table.label].map(
      (name): Row => ({ name, code: undefined, former: [], credits: null }),
    );
    for (const row of [...headings, ...table.rows]) {
      const heading = row.name.match(
        /(Introductory Courses|Advanced Courses|Elective Courses|List [AB]|One \(1\) Technical Elective)$/i,
      );
      if (heading) category = heading[0];
      else if (
        /^(?:Core Requirement Courses|Required Courses|Engineering Economics Course)/i.test(row.name)
      )
        category = "";
      else if (category && (row.code || /capstone|thesis|MUSXXX/i.test(row.name)))
        lists.set(category, distinct([...(lists.get(category) ?? []), row]));
    }
  }
  return lists;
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

/** Link the credit rows to the separate graduation rule, if any. The
 * timetable supplies classifications at evaluation time, never enrolment dates. */
function engineeringElectives(sections: ProgramReqSection[]) {
  const result: EngineeringElectives = { slots: [] };
  for (const [i, section] of sections.entries()) {
    // A combined curriculum choice has its own elective counts and confirmation.
    if (section.label?.includes("(old curriculum)")) return;
    for (const [j, { req, text, credits }] of section.clauses.entries()) {
      const key = `${i}.${j}`;
      if (!req) continue;
      if (/^FREE ELECTIVE REQUIREMENT: .*or a non-technical \(CS\/HSS\)/i.test(text))
        result.free = key;
      if (req.kind !== "text") continue;
      if (credits && /\b(?:Complementary Studies|CS\/HSS|HSS\/CS|CS)\b/i.test(req.text)) {
        result.slots.push(key);
        continue;
      }
      const hss = text.match(
        /^All students must graduate with ([\d.]+) credit in Humanities & Social Sciences \(HSS\)\. Students will gain 0\.5 HSS credit from ([A-Z]{3}\d{3}H1)\.$/,
      );
      if (hss) {
        result.minimum = key;
        result.hssOnly = Number(hss[1]);
        result.hssCore = hss[2]!;
      } else if (/^Students are required to complete 4 half-courses of CS\/HSS/.test(text)) {
        result.minimum = key;
        const core = text.match(/core course ([A-Z]{3}\d{3}H1).*counts as one half-course .*towards an HSS requirement/);
        if (core) result.hssCore = core[1]!;
      } else if (
        /^\*In order to graduate, .*Complementary Studies|^CS\/HSS Requirement -/i.test(text) ||
        /^For students following the .*Complementary Studies|Faculty graduation requirement of 2.0 CS\/HSS/i.test(text)
      ) {
        result.minimum = key;
      }
      const limit = text.match(/may take a maximum of \w+ \((\d+)\) 300- or 400- ?series courses in the Department of Computer Science \(CSC\)/);
      if (limit) result.cscLimit = { key, maximum: Number(limit[1]) };
    }
  }
  return result.slots.length || result.cscLimit ? result : undefined;
}

function toProgram(a: Attributes, tables: Table[], technical: Row[]): DegreeProgram {
  const id = a.field_post_code.trim();
  const title = a.title.trim();
  const alias = a.path.alias;
  const rawHtml = a.field_completion_req.value;
  if (!title.endsWith(`(${id})`) || !/^\/[a-z0-9-]+$/.test(alias) || !rawHtml.trim())
    throw new Error(`Invalid program metadata: ${title}`);
  const type = programType(id);
  const prose = paragraphs(rawHtml);
  const sections =
    type === "minor" || type === "certificate"
      ? credential(id, rawHtml, tables, prose)
      : curriculum(id, tables, prose, technical);
  const electives = type === "engineering" || type === "major"
    ? engineeringElectives(sections)
    : undefined;
  const choices = sections.flatMap((s) => s.clauses).flatMap((c) => c.req ?? []);
  leastSharedFirst({ kind: "allOf", items: choices }, new Map());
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
      ...(electives && { engineeringElectives: electives }),
      // A term's weights are not a degree total (some programs cover just
      // two years, and elective and thesis pathways may overlap).
      totalCredits: type === "minor" || type === "certificate" ? (sections[0]?.credits ?? null) : null,
      confidence: "partial",
    },
    courseCodes: [...new Set([...codes(plain(rawHtml)), ...choices.flatMap(reqCodes)])].sort(),
  };
}

const pages = (await download()).map((a) => ({ a, tables: parseTables(a.field_completion_req.value) }));
const technical = pages.flatMap(({ tables }) => engineeringTechnical(tables));
const programs = pages.map(({ a, tables }) => toProgram(a, tables, technical)).sort((a, b) => a.id.localeCompare(b.id));
// Engineering Science majors start in Year 3. The Year 2 HSS core cannot
// earn another elective there, even when the major omits the foundation rows.
const foundation = programs.find((p) => p.completion?.engineeringElectives?.hssOnly);
const hssCore = foundation?.completion?.engineeringElectives?.hssCore;
for (const program of programs) {
  const electives = program.completion?.engineeringElectives;
  if (program.type === "major" && electives && hssCore) electives.hssCore = hssCore;
}
if (programs.length < 47 || new Set(programs.map((p) => p.id)).size !== programs.length)
  throw new Error("Incomplete or duplicate Engineering program data");
// Students' manual checks were saved against the catalogue that ships today.
const shipped = JSON.parse(await readFile(output, "utf8")) as ProgramCatalog;
const fresh = keepCheckKeys(shipped.programs, programs);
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
if (fresh > 0)
  console.log(`${fresh} requirements are new or reworded; saved checks on the old wording won't apply`);
