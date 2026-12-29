import type { ProgramClause, ProgramReq, ProgramReqSection } from "./programs";

interface Parser {
  creditsForReq(req: ProgramReq): number | null;
  extractCourseCodes(text: string): string[];
  markAsReference(row: ProgramClause): void;
  reparseClause(text: string): ProgramReq | null;
}

const course = (code: string): ProgramReq => ({ kind: "course", code });
const manual = (text: string): ProgramReq => ({ kind: "text", text });
const all = (...items: ProgramReq[]): ProgramReq => ({ kind: "allOf", items });
const one = (...items: ProgramReq[]): ProgramReq => ({ kind: "oneOf", items });

/** The note pairs each project choice with a different amount from the same list. */
function projectChoices(rows: ProgramClause[], parser: Parser): void {
  const notes = rows.map((row) => row.text).join(" ");
  const pair = notes.match(/Students taking only (\w+) must take ([\d.]+) credits from program electives .*?may choose to take both \1 and (.*?) and would then need to take only ([\d.]+) credits? from the program electives/);
  if (!pair) return;
  const [, half, alone, others, together] = pair;
  const codes = parser.extractCourseCodes(others!);
  if (!codes.length) return;
  const permission = notes.match(/Students intending to take (\w+) must obtain permission[^.]*\./);
  for (const row of rows) {
    if (row.req?.kind !== "allOf") continue;
    const parts = row.req.items;
    const projects = parts.at(-2);
    const electives = parts.at(-1);
    if (projects?.kind !== "oneOf" || electives?.kind !== "chooseCredits" ||
        projects.items.length !== codes.length + 1 ||
        !projects.items.every((item) => item.kind === "course" && (item.code === half || codes.includes(item.code)))) continue;
    const year = one(...codes.map((code) => code === permission?.[1]
      ? all(course(code), manual(permission[0])) : course(code)));
    const routes = one(
      all(year, electives),
      all(course(half!), { ...electives, credits: Number(alone) }),
      all(course(half!), year, { ...electives, credits: Number(together) }),
    );
    row.req = all(...parts.slice(0, -2), routes);
  }
}

/** An introductory course and its explicitly unused upper-year replacement fill
 * one slot. The later-year subtotal and the activity do not add any credits. */
function linkedChoices(sections: ProgramReqSection[], rows: ProgramClause[], parser: Parser): void {
  for (const row of rows) {
    const replacement = row.text.match(/^If a student has not completed (\w+) then an additional ([\d.]+) credit (\d+)\+ level ([A-Z]{3}) course that is not used towards any other program requirement must be completed/);
    if (replacement) {
      const [, code, amount, level, subject] = replacement;
      const first = rows.find((r) => /^First year\b/i.test(r.text) && r.courses.includes(code!));
      if (first?.req?.kind !== "allOf") continue;
      const index = first.req.items.findIndex((item) => item.kind === "course" && item.code === code);
      if (index < 0) continue;
      first.req.items[index] = one(course(code!), {
        kind: "pool", subject: subject!, minLevel: Number(level), credits: Number(amount), description: row.text,
      });
      parser.markAsReference(row);
      for (const header of rows) {
        if (/^Later years \([\d.]+ credits\/[\d.]+ credits for students who have not completed /.test(header.text) &&
            header.courses.includes(code!)) parser.markAsReference(header);
      }
    }
    const activity = row.text.match(/^The choices from (\d+) must satisfy .*?activity by including at least ([\d.]+) credit from the following:/);
    if (!activity || !row.courses.length) continue;
    const matches: string[] = [];
    sections.forEach((section, i) => section.clauses.forEach((candidate, j) => {
      if (candidate.index === activity[1] && candidate.req?.kind === "chooseCredits") matches.push(`${i}.${j}`);
    }));
    if (matches.length !== 1) continue;
    const minimum: ProgramReq = { kind: "coverage", credits: Number(activity[2]), courses: row.courses, description: row.text };
    row.req = /stream will also meet this requirement/.test(row.text) ? one(minimum, manual(row.text)) : minimum;
    row.credits = null;
    row.coverageOf = matches;
  }
}

/** One focus is a whole pathway. Keep every printed list at its original
 * position, but allocate courses only for the selected alternative. */
function disciplinaryFocuses(rows: ProgramClause[], parser: Parser): void {
  const gate = rows.findIndex((row) => /must enrol in and complete at least one disciplinary focus\./i.test(row.text));
  if (gate < 0) return;
  const options: ProgramReq[] = [];
  for (const row of rows.slice(gate + 1)) {
    const heading = row.text.match(/^(?:.+? \(ASFOC\w+\):|[A-Za-z &]+) \(([\d.]+)(?: or [\d.]+)? credits\) (?:- )?/i);
    if (!heading || !row.courses.length) continue;
    const req = row.req;
    const option = req?.kind === "allOf" && req.items[0]?.kind === "text"
      ? all(...req.items.slice(1)) : req;
    // A grade condition, or a parsed list that doesn't account for the
    // printed amount, needs the student's confirmation.
    options.push(option && !row.text.includes("%") && parser.creditsForReq(option) === Number(heading[1])
      ? option : manual(row.text));
    parser.markAsReference(row);
  }
  if (!options.length) return;
  const rule = rows[gate]!;
  rule.advisory = false;
  rule.req = one(...options);
  rule.credits = null;
  for (const row of rows) {
    if (/^- (?:Students with a strong background .* may omit |Recommended: introductory course in disciplinary focus)|^Students interested in .* should consider additional courses|^Students in the Focus .* can request .* waive /.test(row.text)) {
      parser.markAsReference(row);
    }
  }
}

/** The designator minimum overlaps the component lists. Matching the
 * designator alone cannot establish a progression in one or two languages. */
export function resolveLanguageComponents(rows: ProgramClause[], subjects: string[]): boolean {
  const languages = rows.find((row) => /primary source languages \(with [A-Z]{3} designator\)/.test(row.text));
  const spec = languages?.text.match(/^([\d.]+) credits in one or two primary source languages \(with ([A-Z]{3}) designator\)/);
  if (!languages || !spec || !subjects.includes(spec[2]!)) return false;
  languages.credits = Number(spec[1]);
  languages.req = all({
    kind: "pool", subject: spec[2]!, credits: languages.credits, description: spec[0],
  }, manual(languages.text));
  for (const row of rows) {
    const stream = row.text.match(/^([\d.]+) credits? in (\w+) or (\w+) stream courses or those from a list of pre-approved courses/);
    if (!stream) continue;
    const codes = rows.filter((r) => stream.slice(2).some((name) => r.text.startsWith(name + " Stream:")))
      .flatMap((r) => r.courses);
    row.credits = Number(stream[1]);
    if (codes.length) row.req = {
      kind: "chooseCredits", credits: row.credits, from: [...new Set(codes)].map(course).concat(manual(row.text)),
    };
  }
  return true;
}

function recommendedPlans(rows: ProgramClause[], text: string, parser: Parser): void {
  // The heading is outside the paragraphs from which saved rows are built.
  const plans = rows.findIndex((row) => /^Students interested in /.test(row.text) &&
    text.includes("Recommended Course Combinations: " + row.text));
  if (plans >= 0) {
    for (const row of rows.slice(plans)) {
      if (row.index || /\b(?:must|required)\b/i.test(row.text)) break;
      if (row.courses.length) parser.markAsReference(row);
    }
    for (const [i, row] of rows.slice(0, plans).entries()) {
      const heading = rows[i - 1]?.text.match(/Geosciences \(([\d.]+) credits\):$/);
      if (heading && row.req?.kind === "text") row.credits = Number(heading[1]);
    }
  }
}

/** Only the rows referring to the appendices select courses. */
function societyCourses(rows: ProgramClause[], total: number | null, parser: Parser): void {
  const society = rows.find((row) => /^A minimum of [\d.]+ Society-Culture credits/.test(row.text));
  const selection = society?.text.match(/^A minimum of ([\d.]+) Society-Culture credits, with at least ([\d.]+) credits at the (\d+)-level or above, of which at least ([\d.]+) credit must be at the (\d+)-level/);
  const list = rows.find((r) => /^Society-Culture Courses [A-Z]{3}\d/.test(r.text));
  const extra = rows.find((r) => /^Additional [A-Z]{3} courses to a total of /.test(r.text));
  const proficiency = rows.find((r) => /^At least .* proficiency in .* placement/.test(r.text));
  if (!society || !selection || !list || !extra || !proficiency || !total) return;
  const outside = rows.find((r) => /^Society-Culture Courses on .* Offered by Other Departments/.test(r.text));
  const max = rows.find((r) => /^[\d.]+ credits may be courses on .* offered by other departments/.test(r.text));
  if (!outside || !max) return;
  for (const row of rows) {
    if (row === list || row === outside || /^(?:Core|Language) Courses [A-Z]{3}\d/.test(row.text)) parser.markAsReference(row);
  }
  // Proficiency can be demonstrated by placement. Language courses still
  // count toward the balance, regardless of how the student qualified.
  proficiency.checkOnly = true;
  proficiency.req = manual(proficiency.text);
  society.credits = Number(selection[1]);
  society.req = {
    kind: "chooseCredits", credits: society.credits, from: [...list.courses, ...outside.courses].map(course),
    minimums: [{ level: Number(selection[3]), credits: Number(selection[2]) },
      { level: Number(selection[5]), credits: Number(selection[4]), exact: true }],
    limit: { courses: outside.courses, credits: parseFloat(max.text) },
  };
  const balance = total - rows.reduce((sum, row) => sum + (row === extra ? 0 : row.credits ?? 0), 0);
  if (balance <= 0) return;
  extra.credits = balance;
  extra.req = { kind: "pool", credits: balance, subject: extra.text.split(" ")[1]!, description: extra.text };
}

/** Only the exclusion named in the note activates the substitute. */
function substitutions(rows: ProgramClause[], parser: Parser): void {
  const electives: ProgramReq[] = [];
  let subject: string | undefined;
  for (const row of rows) {
    const instead = row.text.match(/Students with (\w+) cannot take (\w+) \(it is an exclusion\)\. Such students can instead substitute any (\d+)-level ([A-Z]{3}) or ([A-Z]{3}) course to meet the \2 requirement/);
    if (instead) {
      const [, whenCompleted, insteadOf, level, a, b] = instead;
      const core = rows.find((r) => r.req?.kind === "allOf" &&
        r.req.items.some((item) => item.kind === "course" && item.code === insteadOf));
      if (core) core.substitution = {
        whenCompleted: whenCompleted!, insteadOf: insteadOf!,
        replacement: { kind: "pool", credits: 0.5, levels: [Number(level)], subjects: [a!, b!], description: `${level}-level ${a} or ${b} course` },
      };
    }
    const note = row.text.match(/^(.+?) is (?:strongly )?recommended .*?Students taking one of these (?:[A-Z]{3} )?courses can have it count in lieu of (?:a )?0\.5 300-level (?:([A-Z]{3}) )?course required for this program/);
    if (!note) continue;
    subject ??= note[2];
    const options = parser.reparseClause(note[1]!);
    if (options?.kind === "oneOf") electives.push(...options.items);
  }
  // The notes permit a half each in isolation. Leave combinations for review.
  if (!subject || !electives.length) return;
  const row = rows.find((r) => /^[\d.]+ additional credits from 300\+ level /.test(r.text) &&
    r.req?.kind === "pool" && r.req.subject === subject);
  if (row?.req?.kind !== "pool" || !row.credits || row.credits <= 0.5) return;
  row.req = one(row.req, all(
    { kind: "chooseCredits", credits: 0.5, from: electives },
    { ...row.req, credits: row.credits - 0.5 },
  ));
}

function coverageOnly(req: ProgramReq | null): boolean {
  return req?.kind === "coverage" || (req?.kind === "allOf" && req.items.every(coverageOnly));
}

/** A named exception after the program total belongs alongside the ordinary
 * courses. Derive the balance only when every other component has a price. */
function additionalCourses(rows: ProgramClause[], total: number): void {
  for (const row of rows) {
    const rule = row.text.match(/^Additional (\d+(?:\/\d+)?)-level ([A-Z]{3})(?:\/| or )([A-Z]{3}) (0\.5 credit )?courses to a total of ([\d.]+) credits\. (?:\(Note: (\w+) can be used toward this requirement\)\.|(\w+) is also acceptable\.)$/);
    const balance = row.req?.kind === "text" && row.text.match(
      /^Additional (?:[a-z]+ courses,? to|[A-Z]{3}(?:\/ [A-Z]{3})+ courses to|credits \(excluding those already counted\) from Groups [A-Z, ]+ or [A-Z] for) a total of (\d+(?:\.\d+)?) credits(?:\.?$|, including )/,
    );
    if (Number(rule?.[5] ?? (balance ? balance[1] : null)) !== total) continue;
    const other = rows.filter((r) => r !== row && !r.advisory && !r.checkOnly && !coverageOnly(r.req));
    if (other.some((r) => r.credits === null)) continue;
    const credits = total - other.reduce((sum, r) => sum + r.credits!, 0);
    if (credits <= 0) continue;
    row.credits = credits;
    if (!rule) continue;
    row.req = {
      kind: "chooseCredits", credits, from: [
        { kind: "pool", credits: null, subjects: [rule[2]!, rule[3]!], levels: rule[1]!.split("/").map(Number),
          ...(rule[4] && { halfCoursesOnly: true }), description: row.text.split(" to a total")[0]! },
        course(rule[6] ?? rule[7]!),
      ],
    };
  }
}

/** Permission, placement and distribution still need confirmation. The
 * amount printed alongside them can be credited once the row is checked. */
function confirmedAmounts(rows: ProgramClause[], parser: Parser): void {
  for (const row of rows) {
    if (row.advisory || row.credits !== null) continue;
    const science = row.text.match(/^\w+\s*; plus ([\d.]+) first year (?:Social )?Science credits\b/);
    if (science && row.req?.kind === "allOf" && row.req.items[0]?.kind === "course") {
      const weight = parser.creditsForReq(row.req.items[0]);
      if (weight) row.credits = weight + Number(science[1]);
    }
    if (row.req?.kind !== "text") continue;
    const fixed = row.text.match(/^(?:An additional )?([\d.]+) (?:additional [A-Z]{3} )?credits? (.*)$/);
    if (!fixed) continue;
    const detail = fixed[2]!;
    if (/^from: any of the above from Year \d Req\. .* not previously counted/.test(detail) ||
        /^in (?:a language relevant to |language courses from Group .*progression in one language)/.test(detail) ||
        /^in courses from the .* concentration below$/.test(detail) ||
        /^from [\w, ]+ courses \(Group [A-Z]\)$/.test(detail) ||
        /^can be taken from any 3rd or 4th year elective listed above/.test(detail) ||
        /^[\d.]+ additional [A-Z]{3} credits Students with previous knowledge/.test(row.text)) {
      row.credits = Number(fixed[1]);
    }
  }
}

export function resolveSpecialistAlternatives(
  sections: ProgramReqSection[], text: string, total: number | null, parser: Parser,
): void {
  const rows = sections.flatMap((section) => section.clauses);
  if (text.includes("program electives requirement list")) projectChoices(rows, parser);
  if (text.includes("The choices from") || text.includes("If a student has not completed")) linkedChoices(sections, rows, parser);
  if (text.includes("disciplinary focus")) disciplinaryFocuses(rows, parser);
  if (text.includes("Recommended Course Combinations")) recommendedPlans(rows, text, parser);
  if (text.includes("Society-Culture")) societyCourses(rows, total, parser);
  if (text.includes("instead substitute") || text.includes("count in lieu of")) substitutions(rows, parser);
  // Shorter programs can share this wording with different rules about
  // which core courses count toward the total. Keep their existing checks.
  if (total !== null && total >= 10) {
    confirmedAmounts(rows, parser);
    if (text.includes("a total of")) additionalCourses(rows, total);
  }
  for (const row of rows) {
    const breadth = row.text.match(/or a ([\d.]+) credit from Breadth Category \d; and at least ([\d.]+) credits from Groups /);
    if (breadth && row.req?.kind === "allOf" && row.credits === Number(breadth[2])) row.credits += Number(breadth[1]);
    const first = row.text.match(/^([\d.]+) credit from [A-Z0-9 /]+\*\s*([\d.]+) credits from [A-Z /]+, at any level, of which no more than/);
    if (first && row.req?.kind === "text") row.credits = Number(first[1]) + Number(first[2]);
  }
}
