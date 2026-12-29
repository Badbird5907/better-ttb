import type { ProgramClause, ProgramReq } from "./programs";

type Choice = Extract<ProgramReq, { kind: "chooseCredits" }>;
type Parse = (text: string) => ProgramReq | null;

/** These notes describe enrolment in the listed course. Their codes are
 * still in the printed clause, but are not options for program credit. */
export function withoutEnrolmentNotes(text: string): string {
  if (!text.includes("*") && !text.includes("(")) return text;
  return text
    .replace(/\s*\(concurrent with research issues course [A-Z]{3}\d{3}[HY]\d\s*\)/gi, "")
    .replace(/\s*\(note that both require [A-Z]{3}\d{3}[HY]\d and [A-Z\d /]+\)$/i, "")
    .replace(/\s*\*\s*\*\s*(?:Note that )?([A-Z]{3}\d{3}[HY]\d) (?:requires one of .+ as a prerequisite\.?|is for students who have previously taken [A-Z\d /]+)$/,
      (note, code: string, at: number, source: string) => source.slice(0, at).includes(code) ? "" : note);
}

/** A condition on the half-course route belongs to that alternative alone. */
export function conditionalAlternative(text: string, parse: Parse): ProgramReq | null {
  const route = text.match(/^([A-Z]{3}\d{3}Y\d) or ([A-Z]{3}\d{3}H\d)\s*\. If \2 is taken, students must take an additional (0\.5 credit (?:in [A-Z]{3}|from the following: [A-Z\d ()/]+(?: Upper Years:)?))$/);
  if (!route) return null;
  const extra = parse(route[3]!.replace(/ Upper Years:$/, ""));
  if (extra?.kind !== "chooseCredits" && extra?.kind !== "pool") return { kind: "text", text };
  return {
    kind: "oneOf",
    items: [
      { kind: "course", code: route[1]! },
      { kind: "allOf", items: [{ kind: "course", code: route[2]! }, extra] },
    ],
  };
}

/** A comma after a slash list starts a separate pair-or-year requirement.
 * Require the same subject on both sides of the final alternative. */
export function trailingAlternative(text: string, parse: Parse): ProgramReq | null {
  if (!text.includes("selected from")) return null;
  const parts = text.match(/^(.+?,\s*[\d.]+ credits? selected from [A-Z]{3}\d{3}[HY]\d(?:\s*\/\s*[A-Z]{3}\d{3}[HY]\d)+)\s*,\s*(\(\s*([A-Z]{3})\d{3}H\d\s*,\s*\3\d{3}H\d\s*\)\s*\/\s*\3\d{3}Y\d)\s*\.?$/);
  if (!parts) return null;
  const selection = parse(parts[1]!);
  const route = parse(parts[2]!);
  if (selection?.kind !== "allOf" || route?.kind !== "oneOf") return null;
  return { kind: "allOf", items: [...selection.items, route] };
}

/** Keep the subject minimum local to this list. Earlier selections may
 * require courses that also appear in it. */
function limitOtherSubjects(choice: Choice, text: string): void {
  const rule = text.match(/([\d.]+) credits? of any of the following \(at least a ([\d.]+) credit must be from ([A-Z]{3})\):/);
  if (!rule || choice.limit || choice.credits !== Number(rule[1]) || Number(rule[2]) > choice.credits) return;
  if (!choice.from.every((item) => item.kind === "course" || item.kind === "text")) return;
  const courses = choice.from.flatMap((item) =>
    item.kind === "course" && !item.code.startsWith(rule[3]!) ? [item.code] : []);
  choice.limit = { courses, credits: choice.credits - Number(rule[2]) };
}

/** In "A / one of B or C / D", only the middle two are exclusive. */
function groupAlternatives(choice: Choice, text: string): void {
  const pair = text.match(/^[\d.]+ credits? from .+?\/\s*one of ([A-Z]{3}\d{3}[HY]\d) or ([A-Z]{3}\d{3}[HY]\d)\s*\//)
    ?? text.match(/Students may count either ([A-Z]{3}\d{3}[HY]\d) or ([A-Z]{3}\d{3}[HY]\d) towards .+ requirements\.$/);
  if (!pair) return;
  const index = choice.from.findIndex((item) => item.kind === "course" && item.code === pair[1]);
  const first = choice.from[index];
  const second = choice.from[index + 1];
  if (!first || second?.kind !== "course" || second.code !== pair[2]) return;
  choice.from.splice(index, 2, { kind: "oneOf", items: [first, second] });
}

/** A note can limit the credit earned by one alternative, even when
 * the rest of the year is in the same row. */
function capContribution(req: ProgramReq, code: string, credits: number): ProgramReq {
  if (req.kind === "course" && req.code === code) return { kind: "chooseCredits", credits, from: [req] };
  if (req.kind === "allOf" || req.kind === "oneOf") {
    return { ...req, items: req.items.map((item) => capContribution(item, code, credits)) };
  }
  return req;
}

export function refineChoices(rows: ProgramClause[], worth: (req: ProgramReq) => number | null): void {
  for (const [index, row] of rows.entries()) {
    const req = row.req;
    if (!req) continue;
    const last = req.kind === "allOf" ? req.items.at(-1) : req;
    if (last?.kind === "chooseCredits") {
      limitOtherSubjects(last, row.text);
      groupAlternatives(last, row.text);
    }
    const note = rows[index + 1];
    const cap = note?.advisory && note.text.match(/^Note: If students complete ([A-Z]{3}\d{3}Y\d)\s*, ([\d.]+) credit from the course contributes to the \w+ Year requirements?\.$/);
    if (cap && row.courses.includes(cap[1]!)) {
      row.req = capContribution(req, cap[1]!, Number(cap[2]));
      row.credits = worth(row.req);
    }
  }
}

/** A subject minimum alongside the level requirements covers the same
 * courses. Outside credit still needs approval if the student uses it. */
export function streamMinimums(text: string, levels: ProgramReq[]): ProgramReq | null {
  const summary = text.match(/^\(([\d.]+) credits including at least [^)]+\) (At least ([\d.]+) credits must be ([A-Z]{3}) and\/or ([A-Z]{3}) courses\.)\s*(.*)$/);
  if (!summary) return null;
  const [, total, description, amount, first, second, note] = summary;
  if (note && !/^[\d.]+ credits? may be taken from courses offered by other departments, pending approval by /.test(note)) return null;
  const subjects = [first!, second!];
  const minimum: ProgramReq = { kind: "coverage", credits: Number(amount), subjects, description: description! };
  const items = [...levels, minimum];
  if (note) {
    items.push({ kind: "oneOf", items: [
      { ...minimum, credits: Number(total), description: total + " credits in " + subjects.join(" or ") },
      { kind: "text", text: note },
    ] });
  }
  return { kind: "allOf", items };
}

/** Apply both sides of a credit transfer without mutating the stored
 * requirements. Retain the original course nodes for display assignments. */
export function applyCreditRoute(row: ProgramClause, completedYear: (code: string) => boolean): ProgramClause {
  const { creditRoute, req } = row;
  if (!creditRoute || req?.kind !== "chooseCredits" || !creditRoute.courses.some(completedYear)) return row;
  const { courses, credits } = creditRoute;
  const from = credits > req.credits
    ? req.from.filter((item) => item.kind === "course" && courses.includes(item.code))
    : req.from;
  return { ...row, credits, req: { ...req, credits, from } };
}
