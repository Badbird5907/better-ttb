import type { ProgramClause, ProgramReq } from "./programs";

const HALF = "[A-Z]{3}\\d{3}H\\d";
const HALF_CODE = new RegExp(`^${HALF}$`);
const YEAR = "[A-Z]{3}\\d{3}Y\\d";
const course = (code: string): ProgramReq => ({ kind: "course", code });

function numbered(rows: ProgramClause[], index: string): ProgramClause | undefined {
  const matches = rows.filter((row) => !row.advisory && row.index === index);
  return matches.length === 1 ? matches[0] : undefined;
}

const ESSAY = new RegExp(
  `^(?:i\\) )?Students may also satisfy requirements \\((\\d+)\\) and \\((\\d+)\\) through completion of a senior essay \\( *(${YEAR}) *\\)\\.?$`,
);
const EXTRA = new RegExp(
  `\\(if taking (${YEAR}) *, the extra 0\\.5 credit can go to point (\\d+) below\\)\\.?$`,
);

/** A single year course can fill both slots only when the calendar links them. */
function splitYear(rows: ProgramClause[], row: ProgramClause): void {
  const essay = row.text.match(ESSAY);
  const extra = row.text.match(EXTRA);
  if (!essay && !extra) return;
  const code = essay?.[3] ?? extra![1]!;
  const first = essay ? numbered(rows, essay[1]!) : row;
  const second = essay ? numbered(rows, essay[2]!) : numbered(rows.slice(rows.indexOf(row) + 1), extra![2]!);
  if (!first?.req || !second?.req || first === second || first.credits !== 0.5 || second.credits !== 0.5) return;
  if (extra && (!first.courses.includes(code) || !second.text.match(
    new RegExp(`\\b${code} *\\(0\\.5 credit from point ${first.index} above\\)`),
  ))) return;
  for (const target of [first, second]) {
    target.sharedCourse = { code };
    if (essay) {
      // Keep an unresolved list open when the essay was not taken.
      const original = target.req!;
      const ordinary: ProgramReq = original.kind === "text"
        ? { kind: "pool", credits: null, description: original.text }
        : original;
      target.req = { kind: "oneOf", items: [course(code), ordinary] };
      target.courses = [...new Set([...target.courses, code])];
    }
  }
  if (essay) {
    row.advisory = true;
    row.req = null;
    row.credits = null;
  }
}

const ACCELERATED = new RegExp(
  `^(${HALF}) is an accelerated and enriched version of (${HALF}) plus (${HALF})\\b.*` +
  "If you take \\1 without \\2 *, there is no need to replace the missing half-credit for program completion\\b",
);

function accelerated(rows: ProgramClause[], note: string): void {
  const match = note.match(ACCELERATED);
  if (!match) return;
  const code = match[1]!;
  const targets = rows.filter((row) => !row.advisory && row.courses.includes(code));
  if (targets.length !== 2 || !targets[0]!.courses.includes(match[2]!) || !targets[1]!.courses.includes(match[3]!)) return;
  for (const target of targets) target.sharedCourse = { code, without: match[2]! };
}

/** The cap applies to both substitute subjects together. Preserve the
 * original level minimum and leave approval-based substitutions manual. */
function subjectSubstitution(rows: ProgramClause[], note: string): void {
  const match = note.match(/^Up to ([\d.]+) credits? in ([A-Z]{3}) or ([A-Z]{3}) may be substituted for the ([\d.]+) credits? in ([A-Z]{3}) courses from Requirement (\d+)\.?$/);
  if (!match) return;
  const req = numbered(rows, match[6]!)?.req;
  if (req?.kind !== "chooseCredits" || req.limit || req.credits !== Number(match[4]) || req.from.length !== 1) return;
  const pool = req.from[0];
  if (pool?.kind !== "pool" || pool.subject !== match[5]) return;
  const subjects = [match[2]!, match[3]!];
  req.from.push({ kind: "pool", subjects, credits: null, description: subjects.join(" or ") });
  req.limit = { courses: subjects, credits: Number(match[1]) };
}

const SUBSTITUTE = new RegExp(
  `^((?:${HALF} */ *)+${HALF}) *\\. A student who has completed (${YEAR}) also fulfills this program requirement\\.?$`,
);
const REPLACE = new RegExp(
  `^(?:Note: )?If you (?:do not|are unable to) complete (${HALF}) in your first year of study, this requirement must be `,
);

/** Only an individually required course can be replaced. A replacement
 * competes for its own half credit, just like the original course. */
function firstYearReplacement(rows: ProgramClause[], note: string): void {
  const lead = note.match(REPLACE);
  if (!lead) return;
  const code = lead[1]!;
  const rest = note.slice(lead[0].length);
  const pool = rest.match(/^fulfilled by completing a (300 or 400-level 0\.5 credit ([A-Z]{3}) course) to replace (\w+) *\./);
  const list = rest.match(/^met with one of the following 0\.5 credits to fulfill your [\d.]+-credit program requirements: ([^.]+)\./);
  const items: ProgramReq[] = [course(code)];
  if (pool && pool[3] === code) {
    items.push({ kind: "pool", credits: 0.5, levels: [300, 400], subject: pool[2]!,
      halfCoursesOnly: true, description: pool[1]! });
  } else if (list) {
    for (const item of list[1]!.split(/ *, */)) {
      // A restriction on the student's year cannot be inferred from a code.
      const value = item.trim();
      items.push(HALF_CODE.test(value) ? course(value) : { kind: "text", text: value });
    }
  } else return;
  const original = (item: ProgramReq) => item.kind === "course" && item.code === code;
  const targets = rows.filter(({ advisory, req }) => !advisory && req &&
    (original(req) || (req.kind === "allOf" && req.items.some(original))));
  if (targets.length !== 1) return;
  const target = targets[0]!;
  const replacement: ProgramReq = { kind: "oneOf", items };
  if (target.req?.kind === "allOf") {
    target.req.items = target.req.items.map((item) => original(item) ? replacement : item);
  } else target.req = replacement;
  target.courses = [...new Set([...target.courses, ...items.flatMap((item) => item.kind === "course" ? [item.code] : [])])];
}

export function resolveProgramAlternatives(rows: ProgramClause[]): void {
  for (const row of rows) {
    splitYear(rows, row);
    if (row.advisory) {
      accelerated(rows, row.text);
      subjectSubstitution(rows, row.text);
      firstYearReplacement(rows, row.text);
    } else if (SUBSTITUTE.test(row.text)) {
      row.req = { kind: "oneOf", items: row.courses.map(course) };
      row.credits = 0.5;
    }
  }
}

/** An explicit pair of totals can be priced when exactly one row explains
 * the difference and the other requirements account for the balance. */
export function alternativeTotal(rows: ProgramClause[], opening: string): number | null {
  const totals = opening.match(/^\(([\d.]+) or ([\d.]+) credits?[,)]/);
  if (!totals) return null;
  const required = rows.filter((row) => !row.advisory);
  const ranges = required.filter((row) => row.req?.kind === "allOf" && /^[\d.]+ to [\d.]+ credits? from /.test(row.text));
  const row = ranges[0];
  if (ranges.length !== 1 || !row || required.some((item) => item.credits === null)) return null;
  const [lower, upper] = row.text.split(" to ").map(parseFloat);
  if (!lower || !upper || upper <= lower) return null;
  const sum = required.reduce((n, item) => n + item.credits!, 0);
  if (row.credits !== lower || sum !== Number(totals[1]) || sum + upper - lower !== Number(totals[2])) return null;
  row.variableTotal = true;
  return sum;
}
