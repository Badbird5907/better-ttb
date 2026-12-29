import {
  completionIsFullyTyped,
  courseCreditWeight,
  parseCompletionRequirements,
  type DegreeProgram,
  type ProgramClause,
  type ProgramCompletion,
  type ProgramReq,
  type ProgramReqSection,
  type ProgramType,
} from "../packages/shared/src/programs";

export function utscName(display: string): string {
  const subject = display.trim().replace(/\s+/g, " ")
    .replace(/^(?:(?:SPECIALIST|MAJOR|MINOR) (?:\((?:JOINT|CO-OPERATIVE)\) )?PROGRAM|CERTIFICATE) IN /i, "")
    .replace(/\s*\((Arts|Science|Bachelor of Business Administration)\)$/i, "")
    .replace(/[A-Z][A-Z']*/g, (word, offset: number) => {
      if (word.length < 2 || word === "GIS") return word;
      if (offset && /^(AND|OF|IN|FOR|THE|WITHIN|TO|WITH|ON)$/.test(word)) return word.toLowerCase();
      return word[0] + word.slice(1).toLowerCase();
    });
  if (/\(CO-OPERATIVE\)/i.test(display)) return "Co-op " + subject;
  return /\(JOINT\)/i.test(display) ? subject + " (Joint)" : subject;
}

/** Ends with the type, as the other faculties' names do, so chips can tell a major from a minor. */
export function utscProgramName(display: string, type: ProgramType): string {
  const label = type[0]!.toUpperCase() + type.slice(1);
  return utscName(display).replace(/( \(Joint\))?$/, (joint) => " " + label + joint);
}

const subjectAndStream = (program: DegreeProgram) =>
  program.name.replace(/^Co-op | (?:Specialist|Major)$/g, "");

const CODE = /[A-Z]{3,4}\d{2,3}[HY]\d/g;
const COURSE_LINE = new RegExp(`^[* (\\[]*${CODE.source}`);
const GRADUATION = /completion of ([A-Z]{4}\d{2}[HY]3) is a graduation requirement/i;
const CAP = /(?:maximum of|only) ([\d.]+) credits? (?:from|of) ([A-Z]{4}\d{2}[HY]3)/i;
const EXCLUSION = /([A-Z]{4}\d{2}[HY]3) cannot be used/i;
const NUMBER = /^(\d{1,2}[a-z]?)\.(?!\d)\s*/;
const AMOUNT = /(\d+(?:\.\d+)?)(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s+(?:(?:additional|further|full|required|core|other|more) )?credits?\b/i;

function amount(text: string): number | null {
  const match = text.match(AMOUNT);
  return match ? Number(match[1]) : null;
}

function lines(html: string): string[] {
  const parts = html.replace(/((?:Program|Certificate) Requirements):?\s*(?=(?:<\/strong>)?\s*(?:Students|This program|The program))/gi, "$1<br>")
    .split(/<\/?(?:br|p|li|tr|div)\b[^>]*>/i)
    .map(line => line.replace(/<[^>]*>/g, "").replace(/&#8203;|\u200b/g, "")
      .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ").trim().replace(/^P rogram\b/i, "Program"))
    .filter(Boolean);
  const result: string[] = [];
  for (const part of parts) {
    const previous = result.at(-1);
    if (previous && /\[[^\]]*$/.test(previous) && /\]$/.test(part) &&
        (/^or /i.test(part) || !part.match(CODE))) {
      result[result.length - 1] += " " + part;
    } else result.push(part);
  }
  return result;
}

// Certificate electives appear in a two-column table. Read each row once
// and attach it only to the choices that actually reference that level.
function withElectives(html: string): string[] {
  if (!/electives in Table 1 below/i.test(html)) return lines(html);
  const byLevel = new Map<string, string[]>();
  const main = html.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, table: string) => {
    for (const row of table.split(/<\/tr>/i)) {
      const cells = lines(row).join(" ").match(/^([A-D])-level\s*(.*)/);
      if (cells) byLevel.set(cells[1]!, cells[2]!.split(/,\s*(?:or )?/i));
    }
    return "";
  });
  return lines(main).flatMap(line => {
    const levels = line.match(/([A-D])-(?: or ([A-D])-)?level,? from the list of electives in Table 1 below/i);
    return levels ? [line, ...levels.slice(1).flatMap(level => byLevel.get(level) ?? [])] : [line];
  });
}

function clause(text: string, req: ProgramReq | null, credits: number | null = null): ProgramClause {
  const index = text.match(NUMBER)?.[1] ?? null;
  return {
    index, text: text.replace(NUMBER, ""), courses: [...new Set(text.match(CODE))],
    advisory: !req, req, credits,
  };
}

function manual(text: string): ProgramClause {
  return clause(text, { kind: "text", text: text.replace(NUMBER, "") });
}

function confidence(completion: ProgramCompletion) {
  if (!completion.sections.some(s => s.clauses.some(c => c.req && c.req.kind !== "text"))) return "none";
  return completionIsFullyTyped(completion) ? "full" : "partial";
}

const REFERENCE = /complete the program requirements as described in the (major|specialist)(?: program)? in ([^.]+)/i;

// A partial reference does not inherit a whole program. Check the printed
// component amounts against the co-op total before valuing the manual row.
function resolveComponents(completion: ProgramCompletion, programs: DegreeProgram[]) {
  const rows = completion.sections.flatMap(s => s.clauses);
  const reference = rows.find(c => c.req?.kind === "text" && /complete (components|parts) /i.test(c.text));
  const match = reference?.text.match(/complete (?:components|parts) (\d+)[–-](\d+) and (\d+) of the program requirements as described in the (major|specialist)(?: program)? in (.+?) \((Arts|Science)\)\.?$/i);
  if (!reference || !match) return;
  const candidates = programs.filter(p => p.type === match[4]!.toLowerCase() && p.degree === match[6]!.toLowerCase() &&
    !p.name.startsWith("Co-op ") && subjectAndStream(p).toLowerCase() === match[5]!.toLowerCase());
  const base = candidates.length === 1 ? candidates[0]?.completion : null;
  if (!base) return;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const last = Number(match[3]);
  if (start > end || last <= end) return;
  const parts = new Map<number, number>();
  for (const line of lines(base.rawHtml)) {
    const index = Number(line.match(NUMBER)?.[1]);
    if (index !== last && !(start <= index && index <= end)) continue;
    const value = amount(line);
    if (!value || parts.has(index)) return;
    parts.set(index, value);
  }
  if (parts.size !== end - start + 2) return;
  const credits = [...parts.values()].reduce((a, b) => a + b, 0);
  const local = rows.reduce((sum, row) => sum + (row === reference || row.advisory ? 0 : row.credits ?? 0), 0);
  if (local + credits === completion.totalCredits) reference.credits = credits;
}

/** Resolve references only after the final calendar page, when all streams are known. */
export function resolveUtscCoops(programs: DegreeProgram[]): void {
  for (const program of programs) {
    const completion = program.completion;
    if (!completion || !program.name.startsWith("Co-op ")) continue;
    const reference = completion.sections.flatMap(s => s.clauses).find(c =>
      c.req?.kind === "text" && REFERENCE.test(c.text));
    const match = reference?.text.match(REFERENCE);
    if (!reference || !match) {
      resolveComponents(completion, programs);
      continue;
    }
    const name = utscName(match[2]!).toLowerCase();
    const streams = programs.filter(p => p.type === match[1]!.toLowerCase() && !p.name.startsWith("Co-op ") &&
      subjectAndStream(p).split(" - ")[0]!.toLowerCase() === name);
    // "The Specialist in Computer Science" has five streams, and the title of
    // the co-op page says which one it is.
    const candidates = streams.length > 1
      ? streams.filter(p => subjectAndStream(p) === subjectAndStream(program))
      : streams;
    const base = candidates.length === 1 ? candidates[0]?.completion : null;
    if (!base?.sections.some(s => s.clauses.some(c => !c.advisory))) continue;
    reference.req = null;
    reference.advisory = true;
    const inherited = new Set(base.sections.flatMap(s => s.clauses.filter(c => c.req?.kind === "text").map(c => c.text)));
    for (const c of completion.sections.flatMap(s => s.clauses)) {
      if (c.req?.kind === "text" && inherited.has(c.text)) {
        c.req = null;
        c.advisory = true;
      }
    }
    completion.sections.unshift(...base.sections);
    completion.totalCredits = base.totalCredits;
    completion.confidence = confidence(completion);
    program.courseCodes = [...new Set([...program.courseCodes, ...candidates[0]!.courseCodes])].sort();
  }
}

function parsed(rule: string): ProgramClause | undefined {
  // Supply an index so the shared parser reads a standalone amount as a rule.
  return parseCompletionRequirements("<p>1. " + rule + "</p>").sections[0]?.clauses[0];
}

function group(kind: "oneOf" | "allOf", items: ProgramReq[]): ProgramReq {
  return items.length === 1 ? items[0]! : { kind, items };
}

function weight(req: ProgramReq): number {
  switch (req.kind) {
    case "course": return courseCreditWeight(req.code) ?? 0;
    case "oneOf": return Math.min(...req.items.map(weight));
    case "allOf": return req.items.reduce((sum, item) => sum + weight(item), 0);
    case "pool": return req.credits ?? 0;
    case "chooseCredits": return req.credits;
    default: return 0;
  }
}

// A complete pair can replace one half-course. A credit choice checks
// the entire branch before capping what it contributes to the core.
function weightedAlternative(req: ProgramReq): ProgramReq {
  if (req.kind !== "oneOf") return req;
  const credits = weight(req);
  return credits > 0 && req.items.some(item => item.kind === "allOf" && weight(item) > credits)
    ? { kind: "chooseCredits", credits, from: [req] }
    : req;
}

// Keep the connectives next to the next code, never an "and" in a title.
// Parenthesized codes are former names. Square brackets group whole options.
function courseExpression(line: string): string {
  const matches = [...line.matchAll(CODE)];
  let result = "";
  let last = 0;
  for (const match of matches) {
    const gap = line.slice(last, match.index).replace(/[()*]/g, "").trim();
    const join = gap.match(/(\]*\s*(?:\bor|\band|\/|,)?\s*\[*)$/i)?.[1] ?? "";
    if (result) result += /or|and|\/|,/i.test(join) ? " " + join + " " : ", ";
    else result += join;
    result += match[0];
    last = match.index! + match[0].length;
  }
  // "A and B [or C or D and E]" gives three full alternatives.
  if (/\[or /i.test(line)) {
    return line.replace(/\[or /i, "or ").replace(/[()\]]/g, "").split(/ or (?=[A-Z]{3,4}\d{2,3}[HY]\d)/i)
      .map(branch => "[" + courseExpression(branch) + "]").join(" or ");
  }
  return result + (line.slice(last).match(/\]/g) ?? []).join("");
}

function courseItems(rows: string[]): ProgramReq[] {
  const expressions: string[] = [];
  let alternative = false;
  for (const row of rows) {
    if (/^or[:.]?$/i.test(row)) {
      alternative = true;
      continue;
    }
    const expr = courseExpression(row);
    if (!expr) continue;
    if (alternative && expressions.length) expressions[expressions.length - 1] += " or " + expr;
    else expressions.push(expr);
    alternative = /\bor\s*$/i.test(row);
  }
  return expressions.flatMap<ProgramReq>(expr => {
    const codes = expr.match(CODE)!;
    const courses: ProgramReq[] = codes.map(code => ({ kind: "course", code }));
    if (codes.length === 1) return courses;
    if (!/\band\b|,/i.test(expr)) return [group("oneOf", courses)];
    const req = parsed(expr)?.req;
    if (!req) return [{ kind: "text", text: expr }];
    return req.kind === "allOf" && expr.includes(",") ? req.items : [weightedAlternative(req)];
  });
}

const SHORT_CODE = /^[A-Z]{3}\d{3}[HY]\b/;
const APPROVAL = /\b(?:approval|approved|permission|topic must)\b/i;
const BRACKET_CHOICE = /^\[\w+ of the following:/i;

function listOptions(rows: string[]): ProgramReq[] {
  // Never discard a condition along with the course title. A text option
  // allows confirmation without requiring it for the other alternatives.
  const options: ProgramReq[] = [];
  const ordinary: string[] = [];
  for (const row of rows) {
    if (SHORT_CODE.test(row) || APPROVAL.test(row)) {
      options.push({ kind: "text", text: row });
      continue;
    }
    const open = row.match(/or any other ([A-Z]{3}) ([A-D])- or ([A-D])-level course/i);
    if (open) {
      options.push(group("oneOf", [...courseItems([row]), {
        kind: "pool", subject: open[1]!, credits: 0.5, utscLevel: true,
        levels: open.slice(2).map(level => (level.charCodeAt(0) - 64) * 100), description: row,
      }]));
    } else if (BRACKET_CHOICE.test(row)) {
      const codes = row.match(CODE);
      const option = codes ? group("oneOf", codes.map(code => ({ kind: "course", code })))
        : parsed("0.5 credit from " + row.slice(row.indexOf(":") + 1, -1))?.req;
      options.push(option ?? { kind: "text", text: row });
    } else if (!/^or any /i.test(row)) ordinary.push(row);
  }
  return [...courseItems(ordinary), ...options];
}

type Choice = Extract<ProgramReq, { kind: "chooseCredits" }>;

function listMinimums(req: Choice, heading: string) {
  const pattern = /(additional )?(\d+(?:\.\d+)?)(?: credits?)?(?: of which)?(?: must be)? at the ([CD])(?:-? (?:and\/or|or) D)?-level/gi;
  for (const match of heading.matchAll(pattern)) {
    if (!/\b(?:of which|of these|including|at least|a further|minimum of)\b/i.test(heading.slice(0, match.index))) continue;
    const level = match[3] === "D" ? 400 : 300;
    const credits = Number(match[2]);
    const exact = !/ or D|and\/or D/i.test(match[0]);
    // An "additional" D is outside the preceding C/D minimum.
    const broader = req.minimums?.find(m => !m.exact && m.level < level);
    if (broader && match[1]) broader.credits += credits;
    (req.minimums ??= []).push({ level, credits, exact, utscLevel: true });
  }
}

function listClause(heading: string, rows: string[], notes: string[], included?: ProgramClause): ProgramClause {
  const text = [heading, ...rows, included?.text].filter(Boolean).join(" ");
  if (rows.some(row => BRACKET_CHOICE.test(row) && !/^\[one /i.test(row))) return manual(text);
  const items = listOptions(rows);
  const extra = rows.map(row => row.match(/\bor (any .+?-level .+ courses?(?: \([A-Z]{3}\))?)$/i)?.[1]).find(Boolean);
  if (!extra && rows.some(row => /^or any /i.test(row))) return manual(text);
  if (extra) {
    const normalized = extra.replace(/(-level) .+ courses? \(([A-Z]{3})\)$/, "$1 $2 courses");
    const pool = parsed("0.5 credit from " + normalized)?.req;
    if (pool?.kind !== "pool" || !(pool.subject || pool.subjects)) return manual(text);
    items.push({ ...pool, credits: null });
  }
  if (!items.length) return manual(text);
  if (/\b(?:from Group [A-Z]|may not|cannot|excluding|at most|minimum grade)\b/i.test(heading)) return manual(text);
  const all = group("allOf", items);
  const available = weight(all);
  // A named list can be only part of a broader subject requirement.
  const including = heading.match(/([A-D])-level(?: or \d00-level)? ([A-Z]{3}) courses?,? including (?:one of|[\d.–-]+ credit)/);
  if (!including && /[A-D]-level(?: or \d00-level)? [A-Z]{3} courses?,? including \w+ of the following/i.test(heading)) return manual(text);
  if (including && amount(heading)) {
    const credits = amount(heading)!;
    const description = heading.split(/,? including/)[0]!;
    const pool: ProgramReq = { kind: "pool", credits, subject: including[2]!,
      levels: [(including[1]!.charCodeAt(0) - 64) * 100], description };
    // A half or a full project can satisfy the same requirement.
    const lower = amount(heading.slice(heading.indexOf("including"))) ?? 0;
    if (items.some(item => weight(item) < lower || weight(item) + (included?.credits ?? 0) > credits)) return manual(text);
    const paths = items.map(item => {
      const parts = [item];
      if (included?.req) parts.push(included.req);
      const balance = credits - weight(item) - (included?.credits ?? 0);
      if (balance > 0) parts.push({ ...pool, credits: balance });
      return group("allOf", parts);
    });
    return clause(text, group("oneOf", paths), credits);
  }
  const subset = heading.match(/(?:([A-Z]{3})([A-D])-level|([A-D])-level in ([A-Z]{3}) courses).+?(\d+\.\d+) credits? (?:of which )?(?:should be |must be )?from the following/);
  if (subset && (amount(heading) ?? 0) > Number(subset[5])) {
    const subject = (subset[1] ?? subset[4])!;
    const level = (subset[2] ?? subset[3])!;
    const credits = amount(heading)!;
    const minimum = Number(subset[5]);
    return clause(text, group("allOf", [
      { kind: "chooseCredits", credits: minimum, from: items },
      { kind: "pool", subject, levels: [(level.charCodeAt(0) - 64) * 100],
        credits: credits - minimum, description: heading },
    ]), credits);
  }
  if (/^and (?:any )?one of the following/i.test(heading)) {
    const choice = group("oneOf", items);
    return clause(text, choice, weight(choice));
  }
  if (/^and two of the following/i.test(heading)) {
    if (items.length < 2 || items.some(item => weight(item) !== 0.5)) return manual(text);
    return clause(text, { kind: "chooseCredits", credits: 1, from: items }, 1);
  }
  const credits = amount(heading) ?? (Number(heading.match(/^(\d\.\d) from/i)?.[1]) || null);
  // When every line is needed, two sides of an alternative cannot replace
  // a different compulsory course, even when the heading says "choose".
  if (credits === null) return clause(text, all, available);
  const req: Choice = { kind: "chooseCredits", credits, from: items };
  listMinimums(req, heading);
  const moreOptions = extra || /where not already taken|unused courses|and\/or from the courses listed|other courses with the approval/i.test(heading) ||
    notes.some(note => /may also be counted/i.test(note)) || items.some(item => item.kind === "text");
  if (!moreOptions && credits >= available) {
    if (req.minimums && credits === available && items.every(item => item.kind === "course")) return clause(text, req, credits);
    return clause(text, all, available);
  }
  if (/other courses with the approval/i.test(heading)) req.from.push({ kind: "text", text: heading });
  const broad = heading.match(/from ([A-Z]{3}) courses and\/or from the courses listed/i);
  if (broad) req.from.push({ kind: "pool", subject: broad[1]!, credits: null, description: heading });
  const marked = rows.filter(row => /\(\*?research-based course\)/i.test(row));
  if (/including at least one \*?research-based course/i.test(heading)) {
    if (!marked.length) return manual(text);
    req.limit = { courses: rows.filter(row => !marked.includes(row)).flatMap(row => row.match(CODE) ?? []),
      credits: credits - 0.5 };
  }
  for (const note of notes) {
    const balance = note.match(/the other ([\d.]+) credits?.+?and (.+) may also be counted/i);
    if (balance) {
      const codes = balance[2]!.match(CODE) ?? [];
      req.from.push(...codes.map(code => ({ kind: "course" as const, code })));
      req.limit = { courses: codes, credits: Number(balance[1]) };
    }
  }
  return clause(text, req, credits);
}

const OVERVIEW = /^(?:(?:this|the) (?:.*? )?(?:program|stream)\b|students? (?:must|should|are required to) complete|completion of|total requirements|to complete the program,|\d+(?:\.\d+)? credits? in .+? (?:are|is) required)/i;

function programTotal(line: string): number | null {
  if (!OVERVIEW.test(line) || /work term|eligible|^students must complete the program requirements/i.test(line)) return null;
  if (/common to all streams|comprise a core/i.test(line) && !/^this stream requires/i.test(line)) {
    const total = line.match(/for a total of (.+)|\(([\d.]+ credits?) total/i);
    return amount(total?.[1] ?? total?.[2] ?? "");
  }
  return amount(line);
}

function overview(line: string, total: number, onlyRule: boolean): ProgramClause[] {
  const result: ProgramClause[] = [];
  if (onlyRule) {
    const subject = line.match(/credits? in ([A-Za-z ]+?)(?:,| of which| including|\.)/i)?.[1];
    const prefix = SUBJECTS[subject ?? ""] ?? line.match(/\(([A-Z]{3})\) courses/)?.[1];
    if (!prefix) return [manual(line)];
    const levels = !subject && /C- or D-level/i.test(line) ? { levels: [300, 400] } : {};
    const required = line.match(/including (.+?),? and (?:at least )?\d/i)?.[1];
    const alternatives = required ? courseItems([required]) : [];
    const remaining = total - alternatives.reduce((sum, item) => sum + weight(item), 0);
    if (alternatives.length) result.push(clause(required!, group("allOf", alternatives), total - remaining));
    const pool: ProgramReq = { kind: "pool", credits: remaining, subject: prefix, description: line, ...levels };
    const exception = line.match(/([A-Z]{4}\d{2}[HY]3) can be used as a/i)?.[1];
    result.push(clause(line, exception ? { kind: "chooseCredits", credits: remaining,
      from: [{ kind: "course", code: exception }, { ...pool, credits: null }] } : pool, remaining));
  }
  const first = line.match(AMOUNT)!;
  const rest = line.slice(first.index! + first[0].length).split(/Students are encouraged/i)[0]!;
  const minima: ProgramReq[] = [];
  for (const match of rest.matchAll(/(\d+(?:\.\d+)?)\s*(?:credits? )?(?:of which )?(?:must be )?(?:at )?(?:the )?([CD])(?:-?\s*(?:and\/or|or|and)\s*(D))?[- ]*levels?( or higher)?/gi)) {
    const levels = match[2] === "D" ? [400] : match[3] || match[4] ? [300, 400] : [300];
    minima.push({ kind: "coverage", credits: Number(match[1]), levels, description: match[0] });
  }
  if (minima.length) result.push(clause(line, group("allOf", minima)));
  if (/complete (?:components|parts) .+ as described in/i.test(line)) result.push(manual(line.slice(line.indexOf("Students must complete"))));
  if (/\. (?:A maximum|No more than)/i.test(rest)) result.push(manual(rest.slice(rest.indexOf(". ") + 2)));
  if (!minima.length && !onlyRule) result.push(/\b[CD]-\s*level|\b[A-Z]{4}\d{2}[HY]3\b/.test(rest) ? manual(line) : clause(line, null));
  return result;
}

const YEAR = /^(?:first|second|third|fourth)(?:\s*(?:\/|and|or|&)\s*(?:first|second|third|fourth|later))* years?\b/i;
const SECTION = /^(?:(?:fall|winter) session\b|core(?:\s*\(|:?$)|[\w /-]+ stream(?:\s*\([\d.]+ credits?\))?[:.]?$|(?:academic )?(?:program|certificate) requirements:?$|(?:[A-Z]\. )?required courses(?: and suggested course sequence)?:?$)/i;
const ADVICE_BLOCK = /^(?:planning your co-op|in fulfilling this component|eligibility requirements|additional work term|based on courses selected|students who are considering combining|courses in the first two years|recommended course sequence|recommended writing course|writing recommendation|.*courses \(optional\)|the following courses may be used as a program requirement if)/i;
const NOTE = /^(?:\(\*\)|\[students will be eligible|majors are encouraged|students must complete the following:|to complete the program,|in addition to the formal curricular|\*|notes?\b|\(?students (?:wishing|are (?:strongly )?(?:advised|encouraged|urged)|should|may|interested|with|will be eligible)|for (?:students|information)|please |writing recommendation|recommended |the first-year requirements|courses for year|\(computer science)/i;
const INCLUDED_TOTAL = /^\d+\. (?:Pass|Complete) [\d.]+ credits? in .+including:/i;
const ENROLMENT_LIMIT = /\(please note that you can enroll in a maximum of ([\d.]+) credits? [^()]+\)/i;
const RESTRICTION = /\b(?:maximum|minimum of .+clusters|no more than|may count only|may not count|cannot be used|must (?:obtain|maintain|earn|take|choose either)|is required(?=[.!]|$| if| to pass)|will need to be taken in addition|minimum of [\d.]+ distinct credits|only [\d.]+ credit|minimum grade of|grade of \d|must be (?:taken|completed) at|must include|must complete)\b/i;

// UTSC Management departments, including Economics for Management Studies.
const MANAGEMENT = ["MGA", "MGE", "MGF", "MGH", "MGI", "MGM", "MGO", "MGS", "MGT"];

const SUBJECTS: Record<string, string> = {
  English: "ENG", Psychology: "PSY", History: "HIS", Philosophy: "PHL", Biology: "BIO", French: "FRE", Sociology: "SOC",
  Anthropology: "ANT", "City Studies": "CIT", Geography: "GGR",
  "International Development Studies": "IDS", "Political Science": "POL",
  "Economics for Management Studies": "MGE",
};

// Only the amount introducing a course requirement earns credit. A heading
// can name the whole block while the next line names just its first part.
function manualCourseCredits(label: string, line: string): number | null {
  for (const part of [label, line]) {
    const text = part.replace(NUMBER, "");
    if (/^breadth in .+?\([\d.]+ credits?\)/i.test(text)) return amount(text);
    if (/^(?:and )?\[?\d+(?:\.\d+)? (?:additional )?credits? (?:in |of |from (?!each\b)|at the [A-D]-level or above)/i.test(text)) {
      return amount(text);
    }
  }
  return null;
}

function prose(heading: string, line: string): ProgramClause {
  const text = [heading, line].filter(Boolean).join(" ");
  const value = amount(heading);
  let rule = line.replace(NUMBER, "").replace(/^(?:\*+\s*|and |choose from:\s*)/i, "").replace(/\*/g, "");
  const management = rule.match(/^([\d.]+) credits? (?:at the|of(?: any)?) (C-? or )?D-level (?:in )?(?:either )?Management(?: or|,) Economic(?:s)?(?: for Management Studies| or ([A-Z]{3}))? courses?\.?$/i);
  if (management) {
    const credits = Number(management[1]);
    const subjects = management[3] ? [...MANAGEMENT, management[3]] : MANAGEMENT;
    return clause(text, { kind: "pool", credits, subjects, levels: management[2] ? [300, 400] : [400],
      utscLevel: true, description: rule }, credits);
  }
  const breadth = rule.match(/^Breadth in (\w+) at the ([A-D])-level \(([\d.]+) credits?\)\.?$/);
  if (breadth && SUBJECTS[breadth[1]!]) {
    const credits = Number(breadth[3]);
    return clause(text, { kind: "pool", credits, subject: SUBJECTS[breadth[1]!]!,
      levels: [(breadth[2]!.charCodeAt(0) - 64) * 100], utscLevel: true, description: rule }, credits);
  }
  if (value && !AMOUNT.test(rule)) rule = value + " credits from " + rule;
  rule = rule.replace(/^In addition, ([\d.]+ credits?) must be chosen from any /i, "$1 from any ")
    .replace(ENROLMENT_LIMIT, "")
    .replace(/(credits?),? (at the [A-D, -]+or [A-D]-level),? in [^()]+\(([A-Z]{3})\) courses offered by the Department of Management.*/i, "$1 $2 in $3 courses")
    .replace(/(?:Music|Theatre and Performance) \(([A-Z]{3})\)/g, "$1")
    .replace(/Finance courses \(([A-Z]{3})\)/, "$1 courses")
    .replace(/courses? offered by the (?:[\w ]+ )?department\..*/i, "courses")
    .replace(/(at the [A-D]- or [A-D]-level) from /gi, "$1 in ")
    .replace(/ not already taken\.?$/i, "")
    .replace(/\b(History|Philosophy|Biology|French|Sociology|Anthropology|City Studies|Geography|International Development Studies|Political Science|Economics for Management Studies)\b/g,
      name => SUBJECTS[name] ?? name)
    .replace(/^Additional (\d+(?:\.\d+)?) credits?/i, "$1 additional credits")
    .replace(/\bfurther credits/i, "additional credits");
  if (/^additional credits in psychology/i.test(text.replace(NUMBER, "")) && /supervised study/i.test(rule)) {
    if (APPROVAL.test(rule) || /cannot|may not|must (?!be at the C-level)/i.test(rule)) return manual(text);
    const credits = amount(text)!;
    const cap = rule.match(/maximum of ([\d.]+) credit/i);
    const minimum = rule.match(/at least ([\d.]+) credit must be at the C-level/i);
    const pool: ProgramReq = { kind: "pool", credits: null, subject: "PSY", levels: [200, 300, 400], description: heading };
    if (cap && rule.match(CODE)) return clause(text, {
      kind: "chooseCredits", credits, from: [pool],
      limit: { courses: rule.match(CODE) ?? [], credits: Number(cap[1]) },
      ...(minimum ? { minimums: [{ level: 300, exact: true, credits: Number(minimum[1]) }] } : {}),
    }, credits);
    return manual(text);
  }
  const distribution = rule.match(/^(any .+), ([\d.]+) credit must be (?:in )?([A-Z]{3}) courses\./i);
  if (distribution && value) {
    const pool = parsed("1.0 credit from " + distribution[1])?.req;
    const minimum = Number(distribution[2]);
    if (pool?.kind === "pool" && pool.subjects?.includes(distribution[3]!) && minimum < value) {
      return clause(text, group("allOf", [
        { ...pool, subject: distribution[3]!, credits: minimum },
        { ...pool, credits: value - minimum },
      ]), value);
    }
  }
  if (/\b(?:approval|approved|permission|designated|grade|cgpa|must meet|must fulfill|must satisfy|must be chosen|from requirement|from each|laboratory component)\b/i.test(rule)) return manual(text);
  const either = rule.match(/^\[(.+?)\] or \[(.+?)\]$/i);
  if (either) {
    const options = either.slice(1).map(part => {
      const shortened = part.replace(/([A-Z]{4}\d{2}[HY]3) .*/, "$1")
        .replace(/a course in (\w+) or (\w+) at the C-, D-, 300-, or 400-level/, "C- or D-level $1 or $2 courses");
      return parsed(shortened)?.req ?? { kind: "text" as const, text: part };
    });
    return clause(text, group("oneOf", options), amount(rule));
  }
  if (/\b(?:may count only|may be counted|from the courses listed in requirement|must ensure|identified as "Science credit)/i.test(rule)) return manual(text);
  // The section numbers refer to the printed list, not to the student's
  // choices. Resolve them against the finished sections below.
  const result = parsed(rule.replace(/ not listed in sections [\d–-]+\.?$/i, ""));
  if (!result?.req) return manual(text);
  return clause(text, result.req, result.credits);
}

/** Alternate distributions over two explicitly named course groups. */
function distributedChoice(heading: string, rows: string[]): ProgramClause | null {
  const minima = heading.match(/at least ([\d.]+) credits? from Group A and at least ([\d.]+) credits? from Group B/i);
  if (minima) {
    const text = [heading, ...rows].join(" ");
    const split = rows.findIndex(row => /^Group B\b/i.test(row));
    const a = Number(minima[1]);
    const b = Number(minima[2]);
    const total = amount(heading)!;
    if (split <= 0 || split === rows.length - 1 || total < a + b) return manual(text);
    const left = courseItems(rows.slice(0, split));
    const right = courseItems(rows.slice(split + 1));
    const parts: ProgramReq[] = [
      { kind: "chooseCredits", credits: a, from: left },
      { kind: "chooseCredits", credits: b, from: right },
    ];
    if (total > a + b) parts.push({ kind: "chooseCredits", credits: total - a - b, from: [...left, ...right] });
    return clause(text, group("allOf", parts), total);
  }
  const match = heading.match(/([\d.]+) credits? from one group and ([\d.]+) credits? from the other/i);
  const split = rows.findIndex(line => /grouping:?$/i.test(line));
  if (!match || split <= 0 || split === rows.length - 1) return null;
  const left = courseItems(rows.slice(0, split));
  const right = courseItems(rows.slice(split + 1));
  const a = Number(match[1]);
  const b = Number(match[2]);
  const pair = (x: number, y: number) => group("allOf", [
    { kind: "chooseCredits", credits: x, from: left },
    { kind: "chooseCredits", credits: y, from: right },
  ]);
  return clause([heading, ...rows].join(" "), group("oneOf", [pair(a, b), pair(b, a)]), a + b);
}

type Pool = Extract<ProgramReq, { kind: "pool" }>;

function asChoice(row: ProgramClause): Choice | null {
  if (row.req?.kind === "chooseCredits") return row.req;
  if (row.req?.kind !== "pool" || !row.req.credits) return null;
  return { kind: "chooseCredits", credits: row.req.credits, from: [{ ...row.req, credits: null }] };
}

function extend(row: ProgramClause, options: ProgramReq[], note?: string): boolean {
  const choice = asChoice(row);
  if (!choice || !options.length) return false;
  choice.from.push(...options);
  row.req = choice;
  if (note) row.text += " " + note;
  return true;
}

function pools(req: ProgramReq | null): Pool[] {
  if (req?.kind === "pool") return [req];
  if (req?.kind === "chooseCredits") return req.from.flatMap(pools);
  return req && "items" in req ? req.items.flatMap(pools) : [];
}

function resolveLists(rows: ProgramClause[]) {
  const previous: ProgramClause[] = [];
  let subject: string | undefined;
  for (const row of rows) {
    const intro = row.text.match(/^Students must complete (?:at least )?[\d.]+ credits in ([\w ]+)[.,]/i);
    if (intro) subject = SUBJECTS[intro[1]!];
    const level = row.text.match(/^[\d.]+ credits? at the ([CD])(- or D)?-level$/i);
    if (subject && level && row.req?.kind === "pool" && !row.req.subject && !row.req.subjects) {
      row.req.subject = subject;
      row.req.levels = level[2] ? [300, 400] : [level[1] === "D" ? 400 : 300];
      row.req.utscLevel = true;
    }
    if (row.req?.kind === "pool" && !row.req.subject && !row.req.subjects && /of which/i.test(row.text)) {
      row.req = { kind: "text", text: row.text };
    }
    if (!row.req || row.req.kind === "coverage" || row.req.kind === "text" || !row.credits) continue;
    // An excluded elective must not be replaced by moving a compulsory
    // course out of the preceding core and into its nested minimum.
    const core = previous.at(-1)?.req;
    if (core?.kind === "allOf" && row.req.kind === "chooseCredits" && row.req.minimums && /\[excluding/i.test(row.text)) {
      const required = core.items.flatMap(item => item.kind === "course" ? [item.code] : []);
      exclude([row], required);
    }
    const range = row.text.match(/not listed in sections (\d+)[–-](\d+)/i);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      const cited = previous.filter(c => c.index && Number(c.index) >= start && Number(c.index) <= end);
      if (new Set(cited.map(c => c.index)).size === end - start + 1 && row.req.kind === "pool") {
        row.req.excludes = [...new Set(cited.flatMap(c => c.courses))];
      } else row.req = { kind: "text", text: row.text };
    }
    const component = row.text.match(/unused courses from the list above in component (\d+)/i);
    const areas = row.text.match(/credits? in (.+?) \(where not already taken\) or from the list/i);
    if (component || areas) {
      const names = areas?.[1]!.split(/, | or /).map(s => s.split(" ").at(-1)!.toLowerCase());
      const lists = previous.filter((c, index) => component
        ? Number(c.index ?? index + 1) === Number(component[1])
        : names?.some(name => c.text.split(":")[0]!.toLowerCase().includes(name)));
      const options = lists.flatMap(c => c.req?.kind === "chooseCredits"
        ? c.req.from.filter(option => option.kind !== "pool") : []);
      if (!extend(row, options)) row.req = { kind: "text", text: row.text };
    }
    previous.push(row);
  }
}

// The regular route stays automatic. Limit the alternative to the part of
// the balance it can replace, and keep prerequisites on that option alone.
function cappedSubstitution(row: ProgramClause, note: string): boolean {
  const statistics = note.match(/may count (.+?) or a statistics course that is B-level or higher as a ([\d.]+) credit B-level/i);
  const max = Number(statistics?.[2] ?? note.match(/may (?:use|substitute) up to ([\d.]+)/i)?.[1]);
  if (!max || !row.req) return false;
  const parts = row.req.kind === "allOf" ? row.req.items : [row.req];
  const last = parts.at(-1)!;
  if ((last.kind !== "pool" && last.kind !== "chooseCredits") || !last.credits || last.credits <= max) return false;
  const minimum = last.credits - max;
  if (last.kind === "chooseCredits" && last.minimums?.some(m => m.credits > minimum)) return false;
  const balance: ProgramReq = { kind: "chooseCredits", credits: max,
    from: last.kind === "pool" ? [{ ...last, credits: null }] : last.from.filter(item => item.kind !== "text") };
  // Only recognize subjects directly named by the department. Other
  // departments and courses with prerequisites require confirmation.
  const departments = [...note.matchAll(/Department of (\w+)(?=,| to be counted)/g)]
    .map(match => SUBJECTS[match[1]!]).filter((prefix): prefix is string => !!prefix);
  if (departments.length && /to be counted at the A or B-level/i.test(note)) {
    balance.from.push({ kind: "pool", credits: null, subjects: departments, utscLevel: true, description: note });
  }
  if (statistics) {
    balance.from.push(...courseItems(statistics[1]!.match(CODE) ?? []),
      { kind: "pool", credits: null, subject: "STA", levels: [200, 300, 400], utscLevel: true, description: note });
  }
  balance.from.push({ kind: "text", text: note });
  const core = { ...last, credits: minimum };
  if (core.kind === "chooseCredits") core.from = core.from.filter(item => item.kind !== "text");
  row.req = group("allOf", [...parts.slice(0, -1), core, balance]);
  if (!row.text.includes(note)) row.text += " " + note;
  return true;
}

const CONDITION = /\b(?:cannot|may not|not count|maximum|at most|only [^.;]+? may (?:be counted|count|be used)|excluding|approval|permission|minimum grade|will not be accepted)\b/i;
const AVAILABILITY = /^Students must be available for work terms (?:during|in each of) the Fall, Winter, and Summer semesters,? and (?:must|are required to) complete at least one of their (?:required )?work terms in either (?:a|the) Fall or Winter semester\.(?: (?:As a result, students must also take|This requires that students take) courses during (?:the|at least one) Summer semesters?\.)?$/i;

function exclude(rows: ProgramClause[], codes: string[]) {
  let applied = false;
  for (const pool of rows.flatMap(row => pools(row.req))) {
    const relevant = codes.filter(code => pool.subject === code.slice(0, 3) || pool.subjects?.includes(code.slice(0, 3)));
    if (!relevant.length) continue;
    pool.excludes = [...new Set([...(pool.excludes ?? []), ...relevant])];
    applied = true;
  }
  return applied;
}

function noteOption(row: ProgramClause, note: string): boolean {
  if (!row.req) return false;
  const option: ProgramReq = { kind: "text", text: note };
  if (extend(row, [option], note)) return true;
  row.req = group("oneOf", [row.req, option]);
  row.text += " " + note;
  return true;
}

// A supplementary course is a condition, not part of the credit choice.
// Counting it in a pair would award credit even for the supplement alone.
function conditionalOption(row: ProgramClause, note: string): boolean {
  const match = note.match(/^\**\s*If (.+?) is selected,.+ is required\b/i);
  const choice = row.req;
  if (!match || choice?.kind !== "chooseCredits" || choice.minimums || choice.limit || choice.minCourses ||
      choice.from.some(item => weight(item) !== choice.credits)) return false;
  const triggers = match[1]!.split(/ or /i);
  const named = choice.from.filter(item => item.kind === "course" && triggers.includes(item.code));
  if (named.length !== triggers.length) return false;
  row.req = group("oneOf", [
    ...choice.from.filter(item => !named.includes(item)),
    group("allOf", [group("oneOf", named), { kind: "text", text: note }]),
  ]);
  row.text += " " + note;
  row.courses = [...new Set(row.text.match(CODE))];
  return true;
}

// The student confirms a clause at a time. Give an optional substitution
// its own share of the elective list so it cannot waive the other credits.
function optionalCredit(previous: ProgramClause[], note: ProgramClause): boolean {
  const row = previous.at(-1)!;
  const credits = amount(note.text);
  const choice = row.req;
  if (!credits || choice?.kind !== "chooseCredits" || choice.credits <= credits ||
      choice.minimums || choice.limit || choice.minCourses || row.credits !== choice.credits) return false;
  // Reserve a cross-listed pair for the narrower list when every option
  // there can also be spent here. Otherwise the current and former codes
  // could supply two different half-credits.
  const pairs = choice.from.filter(item => item.kind === "oneOf" && !previous.some(other =>
    other !== row && other.credits === credits && other.req?.kind === "chooseCredits" &&
    other.courses.every(code => row.courses.includes(code)) &&
    item.items.every(part => part.kind === "course" && other.courses.includes(part.code))));
  if (pairs.length > 1 || (pairs[0] && weight(pairs[0]) > choice.credits - credits)) return false;
  const singles = choice.from.filter(item => item.kind === "course");
  if (!singles.length || choice.from.some(item => item.kind !== "course" && item.kind !== "oneOf")) return false;
  note.credits = credits;
  note.index = row.index;
  note.req = group("oneOf", [
    { kind: "chooseCredits", credits, from: singles },
    { kind: "text", text: note.text },
  ]);
  note.courses = singles.map(item => item.code);
  note.text = "From the same list, or confirm the substitution. " + note.text;
  note.advisory = false;
  choice.from = [...pairs, ...singles];
  choice.credits -= credits;
  row.credits = choice.credits;
  row.text = row.text.replace(AMOUNT, choice.credits + (choice.credits <= 1 ? " credit" : " credits"));
  return true;
}

function permissionOptions(previous: ProgramClause[], note: ProgramClause): boolean {
  const remaining = new Set(note.courses);
  for (const rule of previous) {
    const choice = rule.req?.kind === "oneOf" ? rule.req.items[0] : rule.req;
    if (choice?.kind !== "chooseCredits") continue;
    let warning = "";
    const ordinary = choice.from.filter(item => {
      if (item.kind !== "course") return true;
      const code = item.code;
      // A transposed subject in the permission note needs review. Neither
      // spelling is evidence that the other course has been approved.
      const cited = note.courses.find(c => c === code ||
        (!rule.courses.includes(c) && c === code.replace(/^(.)(.)(.)/, "$1$3$2")));
      if (!cited) return true;
      remaining.delete(cited);
      if (cited !== code) warning += "Check the course code (" + code + " or " + cited + "). ";
      return false;
    });
    if (ordinary.length === choice.from.length) continue;
    const text = warning + note.text;
    choice.from = [...ordinary, { kind: "text", text }];
    rule.text += " " + text;
    rule.courses = [...new Set([...rule.courses, ...note.courses])];
  }
  return note.courses.length > 0 && remaining.size === 0;
}

function substitute(previous: ProgramClause[], note: string): boolean {
  const last = previous.at(-1);
  if (!last) return false;
  const unused = note.match(/not used to satisfy this requirement (?:can|may) be used to fulfill the '([^']+)'/i);
  if (unused && last.req?.kind === "chooseCredits") {
    const title = unused[1]!.replace(/\.$/, "").toLowerCase();
    const targets = previous.filter(c => c !== last && c.text.toLowerCase().startsWith(title));
    return targets.length === 1 && extend(targets[0]!, last.req.from, note);
  }
  const applications = note.match(/^In meeting the (.+?) requirements, students can apply to count up to/i);
  if (applications) {
    const labels = applications[1]!.toLowerCase().split(" and ");
    const targets = previous.filter(c => labels.some(label => c.text.toLowerCase().startsWith(label + " in ")));
    if (targets.length !== labels.length) return false;
    for (const target of targets) noteOption(target, note);
    return true;
  }
  const pair = note.match(/permitted to substitute (.+?) for \[(.+?)\]/i);
  if (pair) {
    const originals: string[] = pair[2]!.match(CODE) ?? [];
    const replacements = pair[1]!.match(CODE) ?? [];
    const core = previous.find(c => originals.every(code => c.courses.includes(code)));
    if (!core || core.req?.kind !== "allOf" || !originals.length || originals.length !== replacements.length) return false;
    const keep = core.req.items.filter(item => item.kind !== "course" || !originals.includes(item.code));
    if (keep.length + originals.length !== core.req.items.length) return false;
    const courses = (codes: string[]) => codes.map(code => ({ kind: "course" as const, code }));
    core.req.items = [...keep, group("oneOf", [
      group("allOf", courses(originals)),
      group("allOf", [...courses(replacements), { kind: "text", text: note }]),
    ])];
    core.courses.push(...replacements);
    core.text += " " + note;
    return true;
  }
  if (/may (?:use|substitute) up to/i.test(note)) return cappedSubstitution(last, note);
  if (/can be counted for the purpose of fulfilling|may be used towards? fulfilling this requirement/i.test(note) &&
      !CONDITION.test(note)) {
    return extend(last, (note.match(CODE) ?? []).map(code => ({ kind: "course", code })), note);
  }
  if (/may (?:be substituted for|substitute)|substitution of other|substitutions can be made|can be counted .+ with permission|approved .+case-by-case/i.test(note)) {
    const target = note.match(/(?:substituted )?for ([A-Z]{4}\d{2}[HY]3)/i)?.[1];
    const reference = note.match(/in requirement (\d+)/i)?.[1];
    const row = reference ? previous.find(c => c.index === reference) : last;
    if (!row) return false;
    if (target && row.req?.kind === "allOf") {
      const index = row.req.items.findIndex(item => item.kind === "course" && item.code === target);
      if (index < 0) return false;
      row.req.items[index] = group("oneOf", [row.req.items[index]!, { kind: "text", text: note }]);
      row.text += " " + note;
      return true;
    }
    return noteOption(row, note);
  }
  return false;
}

// Notes can be several paragraphs after their target, even after the only
// rule in an overview. A restriction stays manual unless it was applied.
function resolveNotes(rows: ProgramClause[]) {
  const previous: ProgramClause[] = [];
  let availability = false;
  for (const row of rows) {
    const { text, req } = row;
    if (req && req.kind !== "text") {
      if (/may substitute up to/i.test(text)) cappedSubstitution(row, text.slice(text.indexOf("Students may")));
      if (row.credits) previous.push(row);
      continue;
    }
    if (ENROLMENT_LIMIT.test(text) && !req) continue;
    const last = previous.at(-1);
    const exclusion = text.match(EXCLUSION);
    const cap = text.match(CAP);
    const only = text.match(/at the A-level, only (.+?) may be counted/i);
    let applied = false;
    if (last && conditionalOption(last, text)) applied = true;
    else if (last && /^[\d.]+ credits? can be earned by taking /i.test(text)) {
      if (optionalCredit(previous, row)) {
        previous.push(row);
        continue;
      }
    } else if (exclusion) applied = exclude(previous, [exclusion[1]!]);
    else if (cap) {
      const target = [...previous].reverse().find(c => c.courses.includes(cap[2]!));
      if (target?.req?.kind === "chooseCredits" && !target.req.limit) {
        target.req.limit = { credits: Number(cap[1]), courses: [cap[2]!] };
        applied = true;
      }
    } else if (only) {
      const allowed: string[] = only[1]!.match(CODE) ?? [];
      const subject = allowed[0]?.slice(0, 3);
      if (subject && previous.length && allowed.every(code => code.startsWith(subject + "A"))) {
        for (const rule of previous) {
          if (rule.req?.kind === "pool" && rule.req.subject === subject && !rule.req.levels) {
            rule.req.levels = [200, 300, 400];
            rule.req.utscLevel = true;
            extend(rule, allowed.map(code => ({ kind: "course", code })));
          }
        }
        applied = previous.every(c =>
          c.courses.every(code => !code.startsWith(subject + "A") || allowed.includes(code)) &&
          pools(c.req).every(pool => !(pool.subject === subject || pool.subjects?.includes(subject)) ||
            (pool.levels && !pool.levels.includes(100))));
      }
    } else if (/neither .* may not be used/i.test(text) && last) {
      // Do not award an ambiguous double negative automatically.
      exclude([last], row.courses);
    } else if (/do not count towards any/i.test(text)) {
      const short = text.match(/[A-Z]{3}\d{3}[HY]\b/g) ?? [];
      exclude(previous, short.flatMap(code => ["1", "3", "5"].map(site => code + site)));
    } else if (/^permission to count/i.test(text)) {
      applied = permissionOptions(previous, row);
    } else if (last && /not (?:already )?listed below, may be approved .+case-by-case/i.test(text)) {
      applied = noteOption(last, text);
    } else if (/may count .+ as a [\d.]+ credit B-level/i.test(text) && last) {
      // The separate maximum on exclusion courses still needs a check.
      cappedSubstitution(last, text);
    } else if ((!req || /may substitute|can apply to count/i.test(text)) && substitute(previous, text)) applied = true;
    else if (!req && /following courses may be used .+ if the content/i.test(text) && last) {
      const start = rows.indexOf(row) + 1;
      const courses: string[] = [];
      for (const next of rows.slice(start)) {
        if (!next.advisory || !COURSE_LINE.test(next.text)) break;
        courses.push(next.text);
      }
      if (courses.length) noteOption(last, [text, ...courses].join(" "));
    }

    const repeatsAvailability = AVAILABILITY.test(text) && availability;
    if (applied || repeatsAvailability) {
      row.advisory = true;
      row.req = null;
    } else if (req || CONDITION.test(text) || /approved partner|are required to complete .+ outside of Canada/i.test(text)) {
      // A lack of guaranteed space and a separate professional designation
      // do not impose degree conditions.
      if (!req && (/cannot guarantee space|designation's specified minimum grade/i.test(text) ||
          rows.some(other => other.req?.kind === "text" && text.endsWith(other.text)))) continue;
      row.advisory = false;
      row.req = { kind: "text", text };
      if (AVAILABILITY.test(text)) availability = true;
    }
  }
}

function coopCourses(rows: string[], add: (c: ProgramClause) => void) {
  const first = rows[0]!;
  if (/^co-op advancing/i.test(first)) {
    const req = parsed(first.slice(first.indexOf(":") + 1))?.req;
    add(req ? clause(first, req, 0) : manual(first));
    return;
  }
  const options = rows.filter(l => COURSE_LINE.test(l));
  if (/at least one of the following/i.test(first)) {
    add(options.length ? clause(rows.join(" "), group("oneOf", courseItems(options)), 0) : manual(first));
    return;
  }
  if (/at least two of the following/i.test(first)) {
    const required = first.match(CODE)?.[0];
    if (required) add(clause(first, { kind: "course", code: required }, 0));
    // Work terms are zero-credit courses. A credit choice cannot count them.
    const items = courseItems(options);
    const pairs = items.flatMap((a, i) => items.slice(i + 1).map(b => group("allOf", [a, b])));
    add(pairs.length ? clause(rows.join(" "), group("oneOf", pairs), 0) : manual(rows.join(" ")));
    return;
  }
  if (options.length) add(listClause("", options, []));
  else add(manual(rows.join(" ")));
}

/** UTSC uses line breaks, bullet lists and paragraph breaks interchangeably.
 * Keep the printed lines for display and parse a separate course expression. */
export function utscRequirements(rawHtml: string, body = ""): ProgramCompletion {
  const sections: ProgramReqSection[] = [];
  const completion: ProgramCompletion = { rawHtml, totalCredits: null, sections, confidence: "none" };
  const source = withElectives(rawHtml);
  const graduation = new Set(source.flatMap(line => line.match(GRADUATION)?.[1] ?? []));
  let section: ProgramReqSection = { label: null, credits: null, clauses: [] };
  function add(c: ProgramClause) {
    if (sections.at(-1) !== section) sections.push(section);
    section.clauses.push(c);
    const limit = c.text.match(ENROLMENT_LIMIT);
    if (limit && c.credits) {
      // A matching cap is already the most the row can count.
      section.clauses.push(Number(limit[1]) === c.credits ? clause(limit[0], null) : manual(limit[0]));
    }
  }
  let heading = "";
  let label = "";
  let rows: string[] = [];
  let notes: string[] = [];
  let mode: "academic" | "advice" | "coop" = "academic";
  let inNotes = false;

  function flush() {
    const start = section.clauses.length;
    if (rows.length) {
      if (mode === "coop") coopCourses(rows, add);
      else {
        const title = /including$/i.test(label) ? label + " " + heading : heading;
        if (title !== heading) label = "";
        const list = distributedChoice(title, rows) ?? listClause(title, rows, notes);
        add(list);
        if (INCLUDED_TOTAL.test(title)) {
          const balance = amount(title)! - (list.credits ?? 0);
          if (balance > 0 && /Economics for Management Studies courses and Management courses/i.test(title)) {
            add(clause(title, { kind: "pool", subjects: MANAGEMENT, credits: balance, utscLevel: true, description: title }, balance));
          } else if (balance > 0) add(manual(title));
        }
        if (/\b(?:from each bin|including (?:[\d.]+|a half) credit from [A-Z]{4}\d{2}[HY]3|must (?:be|come) from (?:[A-Z]{3} or|outside))\b/.test(heading)) {
          add(manual(heading));
        }
      }
    } else if (heading) {
      if (/supervised study/i.test(heading) && label) {
        add(prose(label, heading));
        label = "";
      } else {
        const rule = prose("", heading);
        const parent = label || heading;
        // "Within the above credits" introduces distribution checks that
        // can span several unnumbered lines (e.g. Canadian History).
        const numbered = NUMBER.test(parent) ? parent.replace(NUMBER, "")
          : section.clauses.slice().reverse().find(c => c.index)?.text ?? "";
        if (rule.req?.kind === "text" && rule.credits === null && !/^within\b/i.test(numbered)) {
          rule.credits = manualCourseCredits(label, heading);
        }
        add(rule);
      }
    }
    if (label && section.clauses[start]) {
      const first = section.clauses[start]!;
      first.index = label.match(NUMBER)?.[1] ?? first.index;
      first.text = label.replace(NUMBER, "") + " " + first.text;
      if (first.req?.kind === "text") first.req.text = first.text;
    }
    label = "";
    for (const note of notes) {
      const required = note.match(GRADUATION);
      if (required) add(clause(note, { kind: "course", code: required[1]! }, 0));
      else if (/students in the .+ co-op program must/i.test(note) && !/co-op (?:work term|course) requirements/i.test(rawHtml)) add(clause(note, null));
      else if (RESTRICTION.test(note) && !CAP.test(note) && !EXCLUSION.test(note)) add(manual(note));
      else add(clause(note, null));
    }
    heading = "";
    rows = [];
    notes = [];
  }

  // A few layouts consume an entire run of lines. Keep the cursor on the
  // last consumed line so that the next heading always gets its own turn.
  let i = 0;
  function readSpecial(line: string): boolean {
    if (/^students who (?:choose to )?combine .+:$/i.test(line) && /^(?:must complete|may apply)\b/i.test(source[i + 1] ?? "")) {
      flush();
      while (/^(?:must complete|may apply)\b/i.test(source[i + 1] ?? "")) {
        add(manual(line + " " + source[++i]!));
      }
      return true;
    }
    if (/^students must also complete /i.test(line) && line.match(CODE)) {
      flush();
      const expr = line.replace(/^students must also complete /i, "");
      const req = parsed(expr)?.req;
      // A later alternative to a course already in the core replaces
      // that leaf. Requiring it twice would make both paths compulsory.
      if (req?.kind === "oneOf") {
        for (const core of section.clauses) {
          if (core.req?.kind !== "allOf") continue;
          const index = core.req.items.findIndex(item => item.kind === "course" &&
            req.items.some(option => option.kind === "course" && item.code === option.code));
          if (index < 0) continue;
          core.req.items[index] = weightedAlternative(req);
          core.courses = [...new Set([...core.courses, ...(line.match(CODE) ?? [])])];
          core.text += " " + line;
          return true;
        }
      }
      add(req ? clause(line, req, weight(req)) : manual(line));
      return true;
    }
    if (/^note: students may count no more than \w+ of the following/i.test(line)) {
      flush();
      const list = [line];
      while (COURSE_LINE.test(source[i + 1] ?? "")) list.push(source[++i]!);
      add(manual(list.join(" ")));
      return true;
    }
    if (/^(?:all )?[A-Z]{3} D-level courses are considered/i.test(line) && amount(heading)) {
      const credits = amount(heading)!;
      const subject = line.match(/([A-Z]{3}) D-level/i)![1]!.toUpperCase();
      const excludes = line.match(CODE) ?? [];
      const list: string[] = [];
      while (COURSE_LINE.test(source[i + 1] ?? "")) list.push(source[++i]!);
      const part = line.match(/of which ([\d.]+) credit must come from/i);
      const minimum = list.length && part ? Number(part[1]) : 0;
      const pool: ProgramReq = { kind: "pool", credits: credits - minimum, subject, levels: [400], excludes, description: line };
      const req = minimum ? group("allOf", [{ kind: "chooseCredits", credits: minimum, from: courseItems(list) }, pool]) : pool;
      add(clause([heading, line, ...list].join(" "), req, credits));
      if (/from each grouping/i.test(line)) add(manual(line));
      heading = "";
      return true;
    }
    const track = /^students pursuing .+ certificate\** must complete:/i;
    if (track.test(line)) {
      const options: ProgramReq[] = [];
      const choices: string[] = [];
      while (track.test(source[i] ?? "")) {
        const branch = [source[i++]!];
        while (COURSE_LINE.test(source[i] ?? "")) branch.push(source[i++]!);
        choices.push(...branch);
        const items = courseItems(branch);
        const valid = items.length && weight(group("allOf", items)) === amount(heading) &&
          !branch.some(part => APPROVAL.test(part) || CONDITION.test(part));
        options.push(valid ? group("allOf", items) : { kind: "text", text: branch.join(" ") });
      }
      i--;
      const text = [heading, ...choices].join(" ");
      add(options.length > 1 ? clause(text, group("oneOf", options), amount(heading)) : manual(text));
      heading = "";
      return true;
    }
    const content = line.replace(NUMBER, "");
    if (/including:$/i.test(heading) && !rows.length && /^at least [\d.]+ credits? at the [A-D]-level or (?:higher|above) \[excluding/i.test(content)) {
      const pool = parsed(heading.replace(NUMBER, "").replace(/,? including:$/i, ""))?.req;
      if (pool?.kind === "pool" && pool.credits) {
        const credits = pool.credits;
        const level = content.match(/([A-D])-level/)![1]!;
        add(clause(heading + " " + content, {
          kind: "chooseCredits", credits,
          from: [{ ...pool, credits: null, excludes: line.match(CODE) ?? [] }],
          minimums: [{ credits: amount(content)!, level: (level.charCodeAt(0) - 64) * 100 }],
        }, credits));
        heading = "";
        return true;
      }
    }
    return false;
  }

  function readSection(line: string, content: string, next: string): boolean {
    if (ADVICE_BLOCK.test(line)) {
      flush();
      mode = "advice";
      if (/^recommended course sequence/i.test(line)) section = { label: line, credits: null, clauses: [] };
    }
    const resume = (YEAR.test(content) || SECTION.test(content)) && !/^recommended course sequence/i.test(section.label ?? "");
    if (/^(?:academic )?program requirements:?$/i.test(line) ||
        (mode === "advice" && (resume || (NUMBER.test(line) && !/^(?:students|for )/i.test(content))))) {
      mode = "academic";
    }
    if (/^co-op (?:course|work term) requirements/i.test(line)) {
      flush();
      mode = "coop";
    }
    // An unnumbered obligation can end an optional or recommended block.
    if (mode === "advice" && /^(?:students (?:must (?:also )?(?:complete|take)|are (?:also )?required to complete)|(?:an? )?(?:additional )?[\d.]+ credits? (?:must|are required))\b/i.test(line)) {
      mode = "academic";
    }
    if (mode === "advice") {
      const standing = /minimum grade|grade of \d|must maintain a cumulative GPA/i.test(line);
      add(standing && /^recommended course sequence/i.test(section.label ?? "") ? manual(line) : clause(line, null));
      return true;
    }
    if (mode === "coop") {
      if (/^(?:co-op (?:preparation|work term courses:|course requirements|work term requirements)|work term search|required work term)/i.test(line)) {
        flush();
        section = { label: line, credits: null, clauses: [] };
      } else if (COURSE_LINE.test(line)) rows.push(line);
      else if (/^(?:co-op advancing|(?:in addition, )?students must complete .*at least (?:one|two) of)/i.test(line)) {
        flush();
        rows.push(line);
      } else {
        flush();
        add(/^(?:students must (?:successfully complete|be available)|the co-op work terms|during placement|in addition to the academic course)/i.test(line)
          ? manual(line) : clause(line, null));
      }
      return true;
    }
    if (/^(?:students must complete the following|in addition, students must complete|work term placements):?$/i.test(content) ||
        (/students must complete [\d.]+ credits? from the following:$/i.test(line) && amount(line) === amount(next))) {
      flush();
      add(clause(line, null));
      return true;
    }
    if (REFERENCE.test(line)) {
      flush();
      const [academic, eligibility] = line.split(/(?<=\.) (?=To be eligible)/i);
      add(manual(academic!));
      if (eligibility) add(clause(eligibility, null));
      return true;
    }
    if (YEAR.test(content) || SECTION.test(content)) {
      flush();
      inNotes = false;
      const separate = /^\d+(?:\.\d+)? credits?[:.]?$/i.test(next);
      if (separate) i++;
      const [title, note] = content.split(/ (?=Note that students)/i);
      const parent = /^(fall|winter) session/i.test(content) ? section.label?.split(" — ")[0] : null;
      const label = parent ? parent + " — " + title : separate ? title + " " + next : title!;
      section = { label, credits: amount(parent ? content : label), clauses: [] };
      if (note) add(manual(note));
      return true;
    }
    const total = programTotal(line);
    if (INCLUDED_TOTAL.test(line)) {
      completion.totalCredits = amount(line);
    }
    if (total !== null && (completion.totalCredits === null || /^this stream requires/i.test(line))) {
      flush();
      completion.totalCredits = total;
      const onlyRule = !sections.some(s => s.clauses.some(c => !c.advisory)) &&
        !source.slice(i + 1).some(s => NUMBER.test(s) || COURSE_LINE.test(s) || AMOUNT.test(s) && !NOTE.test(s));
      for (const c of overview(line, total, onlyRule)) add(c);
      return true;
    }
    return false;
  }

  for (; i < source.length; i++) {
    const line = source[i]!;
    const content = line.replace(NUMBER, "");
    const next = source[i + 1] ?? "";
    if (readSection(line, content, next)) continue;
    const course = (COURSE_LINE.test(content) || /^In Year \d of studies:/i.test(content)) &&
      !/\b(?:will not|cannot|may be|is (?:a |the )?pre-?requisite|are prerequisites|must be taken|can be counted)\b/i.test(content);
    if (/^notes?:?$/i.test(line)) inNotes = true;
    if (readSpecial(line)) continue;
    if (!course && !/^\*\s*\d+\.\d+ credits?/i.test(line) &&
        (NOTE.test(content) || (inNotes && !AMOUNT.test(line) && !/choose from/i.test(line)))) {
      notes.push(line);
      continue;
    }
    inNotes = false;
    if (NUMBER.test(line)) flush();
    if (/^for the remaining .+two (?:options|alternatives):/i.test(content)) {
      const options: string[] = [];
      while (source[i + 1] && !NUMBER.test(source[i + 1]!) && !NOTE.test(source[i + 1]!) &&
          !YEAR.test(source[i + 1]!) && !SECTION.test(source[i + 1]!)) options.push(source[++i]!);
      const text = [line, ...options].join(" ");
      const total = amount(content);
      if (options.length !== 3 || !/^or$/i.test(options[1]!) || !total) add(manual(text));
      else {
        const branches = [options[0]!, options[2]!].map(part => prose("", part).req!);
        add(branches.some(branch => weight(branch) !== total) ? manual(text) : clause(text, group("oneOf", branches), total));
      }
      continue;
    }
    if (/^and (?:any )?(?:one|two) of the following/i.test(content)) {
      flush();
      heading = line;
      continue;
    }
    if (/grouping:?$/i.test(line) && /from one group/i.test(heading) && rows.length) {
      rows.push(line);
      continue;
    }
    if (rows.length && (SHORT_CODE.test(line) || /^or any /i.test(line) ||
        (/^Group [A-Z]\b/i.test(line) && /from Group [A-Z]\b/i.test(heading)))) {
      rows.push(line);
      continue;
    }
    if (BRACKET_CHOICE.test(line) && heading) {
      // The bracket contains one option, even when several courses are named.
      rows.push(line);
      continue;
    }
    if (COURSE_LINE.test(content) && /\(must be taken prior to/i.test(line)) {
      flush();
      const code = content.match(CODE)![0]!;
      add(clause(line, { kind: "course", code }, courseCreditWeight(code)));
      add(manual(line.slice(line.indexOf("("))));
      continue;
    }
    if (course) {
      if (NUMBER.test(line)) heading = line.match(NUMBER)![0].trim();
      if (!graduation.has(content.match(CODE)?.[0] ?? "")) rows.push(content);
      continue;
    }
    if (/^or[:.]?$/i.test(content) && rows.length) {
      rows.push(content);
      continue;
    }
    if (/^and[:.]?$/i.test(content)) {
      // Both lists introduced by "including" spend the parent amount.
      if (/D-level [A-Z]{3} courses including$/i.test(label) && rows.length &&
          /^[\d.]+ credits? from the following/i.test(next) && COURSE_LINE.test(source[i + 2] ?? "")) {
        const other: string[] = [];
        i++;
        while (COURSE_LINE.test(source[i + 1] ?? "")) other.push(source[++i]!);
        add(listClause(label + " " + heading, rows, notes, listClause(next, other, [])));
        label = heading = "";
        rows = [];
      }
      if (!COURSE_LINE.test(next) || /from the following|\band:$/i.test(heading) || content.endsWith(":")) flush();
      continue;
    }
    if (/^choose from\s*:?$/i.test(content)) {
      if (rows.length && !/\bBin \d/i.test(heading)) flush();
      heading = (heading + " " + line).trim();
      continue;
    }
    if (/^\(maximum|^a minimum of .+clusters below/i.test(line) && heading) {
      notes.push(line);
      continue;
    }
    if (/^including$/i.test(line) && heading) {
      heading += " " + line;
      continue;
    }
    if (/^supervised study/i.test(line) && heading) {
      label = heading;
      heading = line;
      flush();
      continue;
    }
    if (/^[a-z]\. /i.test(line) && AMOUNT.test(line) && line.match(CODE)) {
      flush();
      add(clause(line, { kind: "coverage", credits: amount(line)!, courses: line.match(CODE)!, description: line }));
      continue;
    }
    if (/^\d+\. of the [\d.]+ credits required/i.test(line) && /C(?:\/300)?- (?:and\/or|or) D(?:\/400)?-levels/i.test(line)) {
      const credits = amount(line.slice(line.indexOf(",")));
      if (credits) {
        add(clause(line, { kind: "coverage", credits, levels: [300, 400], description: line }));
        continue;
      }
    }
    if ((!/^any /i.test(line) && AMOUNT.test(content)) || NUMBER.test(line) || /^\d\.\d from/i.test(content)) {
      if (rows.length) flush();
      if (heading) {
        // A title can introduce a smaller first subrequirement. Never
        // replace a second rule or an earlier heading with a later one.
        if (label || /^[-(]|^(?:within|additional|of the) /i.test(heading)) flush();
        else label = heading;
      }
      heading = line;
      if (/^\*\s*\d+\.\d+ credits? at the/i.test(line) || /^\[.+?\] or \[/i.test(line) ||
          /\b(?:must ensure|identified as "Science credit"|may count only|from the following: [A-Z]{4}\d)/i.test(line)) flush();
      continue;
    }
    if (/^(?:choose from: )?any\b/i.test(line) && !/^any courses completed/i.test(line) && heading) {
      const rule = prose(heading, line);
      if (/^and\/or$/i.test(next) && COURSE_LINE.test(source[i + 2] ?? "")) {
        rows.push(source[i + 2]!);
        i += 2;
      }
      if (rows.length && rule.req?.kind === "pool" && rule.credits) {
        rule.text += " " + rows.join(" ");
        rule.courses.push(...rows.flatMap(row => row.match(CODE) ?? []));
        rule.req = { kind: "chooseCredits", credits: rule.credits, from: [...courseItems(rows), { ...rule.req, credits: null }] };
        rows = [];
      } else if (rows.length) {
        notes.push(line);
        continue;
      }
      if (label) {
        rule.text = label.replace(NUMBER, "") + " " + rule.text;
        rule.index = label.match(NUMBER)?.[1] ?? rule.index;
      }
      add(rule);
      heading = label = "";
      continue;
    }
    if (heading && (/^new media group/i.test(line) || COURSE_LINE.test(next) || /^choose from/i.test(next)) && !line.match(CODE)) {
      if (!rows.length) heading += " " + line;
      else notes.push(line);
      continue;
    }
    flush();
    add(/\b(?:must|required|approved|only|at least)\b/i.test(line) || line.match(CODE) ? manual(line) : clause(line, null));
  }
  flush();
  for (const line of lines(body)) {
    if (CONDITION.test(line) || /approved .+case-by-case|no more than [\d.]+ credits? are used to satisfy|must be enrolled on a full-time basis|must maintain .+ to remain in the program/i.test(line)) add(manual(line));
    else if (/may be unavailable/i.test(line)) add(clause(line, null));
  }
  const clauses = sections.flatMap(s => s.clauses);
  resolveLists(clauses);
  resolveNotes(clauses);
  for (const section of sections) {
    const count = section.clauses[0]?.text.match(/(\d+) other distinct courses\b/i);
    if (!count) continue;
    const required = section.clauses.filter(c => !c.advisory);
    // Only infer slots where the stream has priced every row in halves.
    // A nested upper-level minimum is part of the enclosing elective pool.
    if (required.some(c => !c.credits) ||
        required.reduce((sum, c) => sum + c.credits!, 0) * 2 !== Number(count[1])) continue;
    for (const { req, credits } of required) {
      const parts = req?.kind === "allOf" ? req.items : [req];
      for (const part of parts) {
        if (part?.kind === "pool" && credits && part.credits === credits) part.minCourses = credits * 2;
      }
    }
  }
  completion.confidence = confidence(completion);
  return completion;
}
