import type { ProgramClause, ProgramReq, ProgramReqSection } from "./programs";

type Coverage = Extract<ProgramReq, { kind: "coverage" }>;

export interface SubjectBalance {
  subject: string;
  credits: number;
  outside: number;
  equivalent: [string, string];
}

/** The commerce minimum covers the whole transcript, including electives
 * outside the specialist. An equivalent belongs on one side only. */
export function meetsSubjectBalance(
  rule: SubjectBalance,
  codes: string[],
  subjectOf: (code: string) => string | null,
  weight: (code: string) => number,
): boolean {
  const [alias, original] = rule.equivalent;
  let inside = 0;
  let outside = 0;
  for (const code of codes) {
    const subject = subjectOf(code);
    if (code === alias) {
      if (!codes.includes(original)) inside += Math.min(0.5, weight(code));
    } else if (subject === rule.subject) inside += weight(code);
    else if (subject) outside += weight(code);
  }
  return inside >= rule.credits && outside >= rule.outside;
}

function requireCheck(row: ProgramClause, req: ProgramReq = { kind: "text", text: row.text }): void {
  row.advisory = false;
  row.credits = null;
  row.req = req;
}

/** Each admission heading introduces another version of the same numbered
 * requirement. Keep the other printed row and honour its saved check. */
function admissionRoutes(section: ProgramReqSection, sectionIndex: number): void {
  if (!section.credits || !/^First year$/i.test(section.label ?? "")) return;
  const rows = section.clauses;
  const routes = rows.filter((row, i) => row.credits === section.credits && row.index &&
    /^For students (?:who were )?admitted to .+ (?:admission category for |in the )Fall\/Winter [\d-]+ session(?: or earlier)?:$/.test(rows[i - 1]?.text ?? ""));
  const [first, second] = routes;
  if (routes.length !== 2 || !first?.req || !second?.req || first.index !== second.index) return;
  first.req = { kind: "oneOf", items: [first.req, second.req] };
  first.alternativeCheckKey = sectionIndex + "." + rows.indexOf(second);
  second.advisory = true;
  second.credits = null;
  second.req = null;
}

function transcriptRules(row: ProgramClause, rows: ProgramClause[]): void {
  const balance = row.text.match(/Students must take a minimum of ([\d.]+) (?:credits|FCE) in ([A-Z]{3}) and ([\d.]+) (?:credits|FCE) in non-\2 courses(?: to complete their Specialist requirements)?\. ([A-Z]{3}\d{3}H1) is considered equivalent to (\2\d{3}H1) and counts as 0\.5 (?:credit|FCE) in \2 courses towards this requirement\./);
  if (balance) {
    requireCheck(row, { kind: "text", text: balance[0] });
    row.checkOnly = {
      subject: balance[2]!, credits: Number(balance[1]), outside: Number(balance[3]),
      equivalent: [balance[4]!, balance[5]!],
    };
    return;
  }
  // The older course-count rule depends on the student's transfer status.
  if (/Students must take a minimum of [\d.]+ ([A-Z]{3}) and [\d.]+ non-\1 courses\./.test(row.text)) {
    requireCheck(row);
    return;
  }

  // Archived calendars put both permission limits in a single checklist row.
  const limits: Coverage[] = [];
  const permission = /Students cannot take more than (?:a )?([\d.]+) (?:credits?|FCE) (?:of the program-only courses|at the (400)[- ]level) without written permission from [^.]+\./g;
  for (const [description, amount, level] of row.text.matchAll(permission)) {
    const pool = rows.find((r) => level
      ? r.req?.kind === "pool" && r.req.levels?.length === 1 && r.req.levels[0] === Number(level)
      : /"Program-Only" courses/.test(r.text))?.req;
    // A rotating list with no published range still needs confirmation.
    if (pool?.kind !== "pool" || !pool.subject || (!level && !pool.between)) {
      requireCheck(row);
      return;
    }
    limits.push({ ...pool, kind: "coverage", maximum: true, credits: Number(amount), description });
  }
  if (!limits.length) return;
  requireCheck(row, limits.length === 1 ? limits[0] : { kind: "allOf", items: limits });
  row.checkOnly = true;
}

type ExcludeCourses = (req: ProgramReq, courses: Set<string>) => void;

/** A dedicated “and no more” list consumes its entire allowance. Reserve
 * those options before allocating the broader, overlapping cluster lists. */
function reserveList(row: ProgramClause, rows: ProgramClause[], exclude: ExcludeCourses): void {
  if (row.req?.kind !== "chooseCredits" || !row.credits ||
      !/^(?:One lab course|Two seminar courses) \([\d.]+ (?:credit|FCE)\), and no more, taken from /.test(row.text)) return;
  // An archived PDF breaks a lab code between its second and third digits.
  // Restore it in both the list and the ceiling, leaving the source text alone.
  for (const [j, item] of row.req.from.entries()) {
    if (item.kind !== "text" || !/^[A-Z]{3}\d{2} \dH1$/.test(item.text)) continue;
    const code = item.text.replace(" ", "");
    row.req.from[j] = { kind: "course", code };
    if (!row.courses.includes(code)) row.courses.push(code);
  }
  const courses = new Set(row.courses);
  for (const other of rows) {
    if (other !== row && other.req && !other.advisory) exclude(other.req, courses);
  }
}

/** Work on the final printed rows so existing section.clause checks, including
 * appended distribution rules, keep their original positions. */
export function createSpecialistRules(codeList: string, codesIn: (text: string) => string[], exclude: ExcludeCourses) {
  const projects = new RegExp(
    String.raw`\bNo more than ([\d.]+) credits from (${codeList}) can be used for program requirements\.`,
  );
  const research = new RegExp(
    String.raw`\bStudents may not use more than ([\d.]+) credits towards their program from (${codeList})\s*\.`,
  );
  const inquiry = new RegExp(
    String.raw`^The choices in (4|the program) must satisfy the requirement for an integrative, inquiry-based activity by including (?:at least )?one of the following (?:half-)?courses: (${codeList})\s*(?:\.|$)`,
  );

  return (sections: ProgramReqSection[]): void => {
    sections.forEach(admissionRoutes);
    const rows = sections.flatMap((section) => section.clauses);
    const focus = rows.find((row) => /^This Focus is part of the .+ Specialist and begins with the requirements of First Year and of lines \d+-\d+ of Higher Years/.test(row.text));
    if (focus) requireCheck(focus);

    for (const [i, section] of sections.entries()) {
      const selected = (index: string) => {
        const keys = section.clauses.flatMap((row, j) =>
          row.index === index && !row.advisory && !row.checkOnly && !row.coverageOf && row.req &&
          row.req.kind !== "coverage" ? [i + "." + j] : []);
        return keys.length === 1 ? keys : [];
      };
      for (const row of section.clauses) {
        reserveList(row, rows, exclude);
        if (!row.advisory) continue;
        if (focus && row.index && /Learning Community \(each year of focus enrolment\)$/.test(row.text)) {
          requireCheck(row);
          continue;
        }
        const shared = row.text.match(/^NOTE: No more than ([\d.]+) (?:credit|FCE) in ([A-Z]{3}) can be used towards requirements (\d+)\. and (\d+)\.$/);
        if (shared) {
          const keys = [...selected(shared[3]!), ...selected(shared[4]!)];
          if (keys.length !== 2) requireCheck(row);
          else {
            requireCheck(row, { kind: "coverage", maximum: true, credits: Number(shared[1]), subject: shared[2]!, description: row.text });
            row.coverageOf = keys;
          }
          continue;
        }
        const cap = row.text.match(research) ?? row.text.match(projects);
        if (cap) {
          const courses = codesIn(cap[2]!);
          requireCheck(row, { kind: "coverage", maximum: true, credits: Number(cap[1]), courses, description: cap[0] });
          continue;
        }
        const activity = row.text.match(inquiry);
        if (activity) {
          const minimum: Coverage = { kind: "coverage", credits: 0.5, courses: codesIn(activity[2]!), description: activity[0] };
          const alternative = row.text.slice(activity[0].length).trim().match(/^(?:Students who complete .+? will also meet this requirement|This requirement may also be met by participating in [^.]+)\./);
          requireCheck(row, alternative
            ? { kind: "oneOf", items: [minimum, { kind: "text", text: alternative[0] }] }
            : minimum);
          if (activity[1] !== "the program") {
            row.coverageOf = selected(activity[1]!);
            if (row.coverageOf.length !== 1) requireCheck(row);
          }
          continue;
        }
        transcriptRules(row, rows);
      }
    }
  };
}
