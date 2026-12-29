import type { ProgramClause, ProgramReq } from "./programs";

export function listedCredits(credits: number, codes: string[]): Extract<ProgramReq, { kind: "chooseCredits" }> {
  return { kind: "chooseCredits", credits, from: [...new Set(codes)].map((code) => ({ kind: "course", code })) };
}

function setRule(row: ProgramClause, credits: number | null, req: ProgramReq = { kind: "text", text: row.text }): void {
  row.advisory = false;
  row.credits = credits;
  row.req = req;
}

/** Only plain course lists can be split up without losing conditions. */
function plainCodes(list: string): string[] {
  const code = /\b[A-Z]{3}\d{3}[HY]\d\b/g;
  return /^[\s,/]*$/.test(list.replace(code, "").replace(/\bor\b/g, "")) ? list.match(code) ?? [] : [];
}

/** For three half credits across at least two clusters, one half can always
 * come from a single cluster and the other two from the remaining clusters.
 * A course appearing in two lists can still be claimed only once. */
function clusterChoice(row: ProgramClause): void {
  const parts = row.text.split(/ Cluster ([1-4]) [-–] [^:]+: /);
  const labels = parts.filter((_, i) => i % 2 === 1);
  const groups = parts.filter((_, i) => i > 0 && i % 2 === 0).map(plainCodes);
  if (groups.length < 2 || new Set(labels).size !== groups.length || groups.some((codes) => !codes.length)) {
    setRule(row, 1.5);
    return;
  }
  const items = groups.map((group, i): ProgramReq => ({
    kind: "allOf",
    items: [listedCredits(0.5, group), listedCredits(1, groups.filter((_, j) => j !== i).flat())],
  }));
  setRule(row, 1.5, { kind: "oneOf", items });
}

/** The archive can join two headings without a paragraph break. Keep the
 * original row, with a separate choice for each methods list. */
function coreAndMethods(row: ProgramClause): void {
  const parts = row.text.match(/^Core Courses: Any 2 courses \(1\.0 credit\) from (.+?) Methods Courses: One \(0\.5 credit\) of (.+?) and one \(0\.5 credit\) of (.+)$/);
  if (!parts) return;
  const [core, first, second] = parts.slice(1).map(plainCodes);
  if (!core?.length || !first?.length || !second?.length) return;
  setRule(row, 2, {
    kind: "allOf",
    items: [{ ...listedCredits(1, core), minCourses: 2 }, listedCredits(0.5, first), listedCredits(0.5, second)],
  });
}

/** A named internship is sufficient. Other experience and advanced placement
 * can need approval, so keep those alternatives visible for confirmation. */
function languageAndExperience(row: ProgramClause, total: number | null): void {
  const language = row.text.match(/^\(Total: ([\d.]+) credits?\) ([\d.]+) credits? in \w+ language at any level, including ([^.]+)\. /);
  const middle = row.text.match(/ ([A-Z]{3}\d{3}H\d) ‘[^’]+’\. ([\d.]+) credits? in global experience\. May take the form of an internship course, ([A-Z]{3}\d{3}H\d)\b/);
  if (!language || !middle || Number(language[1]) !== total || Number(language[2]) + 0.5 + Number(middle[2]) !== total) return;
  const courses = plainCodes(language[3]!);
  if (!courses.length) return;
  const study = listedCredits(Number(language[2]), courses);
  const other = row.text.slice(language[0].length, middle.index).trim();
  if (other) study.from.push({ kind: "text", text: other });
  const experience = listedCredits(Number(middle[2]), [middle[3]!]);
  const otherExperience = row.text.slice(middle.index! + middle[0].length).replace(/^ ‘[^’]+’\. */, "");
  if (otherExperience) experience.from.push({ kind: "text", text: otherExperience });
  setRule(row, total, { kind: "allOf", items: [study, { kind: "course", code: middle[1]! }, experience] });
}

/** An exchange list describes eligible equivalents, not a second requirement
 * or proof that the student took the local course abroad. */
function internationalExperience(rows: ProgramClause[], index: number, amount: number): void {
  const row = rows[index]!;
  setRule(row, amount);
  for (let i = index + 1; i < rows.length; i++) {
    const next = rows[i]!;
    if (next.index !== null) break;
    if (!/Transfer credit equivalents of the following courses earned from participation in an international exchange/i.test(next.text)) {
      if (next.advisory) continue;
      break;
    }
    const list = next.courses.length ? next : rows[i + 1];
    if (list?.index === null && list.courses.length && (list === next || list.text.startsWith(list.courses[0]!))) {
      list.advisory = true;
      list.req = null;
      list.credits = null;
    }
    break;
  }
}

function languageElectives(row: ProgramClause, previous: ProgramClause | undefined, total: number | null): void {
  const dotted = row.text.match(/^([\d.]+) F\.C\.E\. in courses with an? [A-Z]{3} designator\b/);
  if (dotted && row.req?.kind === "pool" && row.req.subject) {
    row.credits = row.req.credits = Number(dotted[1]);
  }
  const rest = row.text.match(/^The remainder of the four courses or equivalent must have an? ([A-Z]{3}) designator, but cannot be ([A-Z]{3}\d{3})\.?$/);
  if (!rest || total !== 4 || !previous?.credits || previous.credits >= total || !rest[2]!.startsWith(rest[1]!)) return;
  // The excluded number is printed without the session length.
  const credits = total - previous.credits;
  const campuses = new Set(previous.courses.map((code) => code.slice(-1)));
  if (campuses.size !== 1) return;
  const excludes = ["H", "Y"].map((length) => rest[2] + length + [...campuses][0]!);
  setRule(row, credits, { kind: "pool", credits, subject: rest[1]!, description: row.text, excludes });
}

/** Recover requirements sharing a printed row or separated from their
 * amounts. Run after the original row boundaries and text are settled. */
export function resolveCombinedRules(rows: ProgramClause[], total: number | null): void {
  for (const [i, row] of rows.entries()) {
    const text = row.text;
    if (text.includes(" designator")) languageElectives(row, rows[i - 1], total);
    if (/^No more than (?:a )?[\d.]+ (?:credits?|F\.C\.E\.) may be taken in English\.?$/i.test(text)) setRule(row, null);
    const language = text.match(/^([\d.]+) credits? of [A-Z]{3} and\/or [A-Z]{3} language courses\.?$/);
    if (language) setRule(row, Number(language[1]));
    const abroad = text.match(/^([\d.]+) credits? gained studying [a-z ]+ as part of an international experience\./i);
    if (abroad) internationalExperience(rows, i, Number(abroad[1]));
    if (text.startsWith("(Total:") && text.includes("in global experience.")) languageAndExperience(row, total);
    if (text.startsWith("1.5 credits, chosen from at least two of the four clusters below:")) clusterChoice(row);
    if (text.startsWith("Core Courses:")) coreAndMethods(row);
    const alternative = text.match(/^([A-Z]{3}\d{3}H\d) or an alternative [1-4]00-level (?:0\.5 credit|course) in [a-z ]+ \(([^()]+)\)\.?$/);
    if (alternative && plainCodes(alternative[2]!).length) setRule(row, 0.5, listedCredits(0.5, row.courses));
  }
}
