import {
  completionIsFullyTyped,
  courseCreditWeight,
  courseLevel,
  requirementAccepts,
  parseCompletionRequirements,
  type ProgramClause,
  type ProgramCompletion,
  type ProgramReq,
} from "../packages/shared/src/programs";
import { choice, manual, requirementLists, resolveLists, row } from "./campus-utm-lists";
import { plain, type UtmEntry } from "./campus-utm-entry";

// A level minimum in a total is a check on credits already earned. An
// unqualified "300 level" is exact, unlike "300+" and "300/400".
function levelRules(text: string): ProgramReq[] {
  const rules: ProgramReq[] = [];
  const levels = /(\d+(?:\.\d+)?)\s+(?:credits?\s+)?(?:of ([A-Z]{3}) )?(?:must be )?(?:at (?:the )?)?(300|400)(?:\s*(?:\/|-|or)\s*(400)|(\+))?[- ]level(?: (or above))?/gi;
  for (const m of text.matchAll(levels)) {
    const level = Number(m[3]);
    rules.push({
      kind: "coverage", credits: Number(m[1]), description: m[0],
      ...(m[2] && { subject: m[2] }),
      ...(m[5] || m[6] ? { minLevel: level } : { levels: m[4] ? [level, 400] : [level] }),
    });
  }
  return rules;
}

function coverage(text: string, items: ProgramReq[]) {
  return row(text, items.length === 1 ? items[0]! : { kind: "allOf", items });
}

function summaryRows(text: string, tail: string): ProgramClause[] {
  const [first = "", ...detail] = text.split(/(?<=\.)\s+(?=[A-Z])/);
  const rows: ProgramClause[] = [row(first)];
  // A named concentration is narrower than a department or level.
  if (/language teaching|literature\/linguistics|linguistics\/literature/i.test(tail)) {
    rows.push(manual(tail.replace(/^[,;] /, "")));
    return rows;
  }
  const minimums = levelRules(first);
  const subset = tail.match(/of which ([\d.]+) credit must be ([A-Z]{3})\b/);
  if (subset) minimums.push({
    kind: "coverage", credits: Number(subset[1]), subject: subset[2]!,
    levels: [300, 400], description: subset[0],
  });
  if (minimums.length) rows[0] = coverage(first, minimums);
  rows.push(...capRows(first));

  // Remaining conditions do not award another copy of the stated total.
  if (/distributed across|field days|work placement|average grade|comprised of|from each of/i.test(first)) {
    const condition = tail.split(/(?<=\.)\s+(?=[A-Z])/)[0]!.replace(/^[,;] |^and /, "");
    rows.push(manual(condition));
  }
  for (const condition of detail) {
    rows.push(/\b(?:only [\d.]+|must be taken|these must include|may not be counted|must include a minimum)\b/i.test(condition)
      ? manual(condition) : row(condition));
  }
  return rows;
}

// Read the opening paragraph before the shared parser can attach the next
// bulleted list to it. Leave ranges open, even when only one pool follows.
function programSummary(html: string) {
  const opening = html.match(/^\s*(?:<div\b[^>]*>\s*(?=<p))?(?:<p>\s*<strong>Note<\/strong>[^<]*<\/p>\s*)?<(p|div)\b[^>]*>([\s\S]*?)<\/\1>/i);
  if (!opening) return;
  const [intro, ...lines] = opening[2]!.split(/(?:<br\s*\/?>\s*){2,}/i);
  const text = plain(intro!);
  const amount = text.match(/^(?:within a BCom degree, |this program has a total of |the focus in .+? requires |a minimum of |at least )?(\d+(?:\.\d+)?)(\s*[-–]\s*\d+(?:\.\d+)?)? (?:(total|[A-Z]{3}) )?credits?\b(?: (?:in|of) ([A-Z]{3}(?:\/ [A-Z]{3})?|Psychology|Sociology)\b)?(?: (?:are|is) required)?/i);
  if (!amount) return;
  const tail = text.slice(amount[0].length).trim();
  if (tail && !/^(?:[.,;:]|including\b|distributed across|and (?:\d+ Field Days|one .*placement)|with average grade)/i.test(tail)) return;
  const total = amount[2] ? null : Number(amount[1]);
  const body = lines.map(line => `<p>${line}</p>`).join("") + html.slice(opening[0].length);
  const clauses = summaryRows(text, tail);
  const note = opening[0].match(/<p>\s*<strong>Note<\/strong>[^<]*<\/p>/i);
  if (note) clauses.unshift(row(plain(note[0])));
  // Some minors state the whole requirement in a single sentence. In
  // these programs the subject pool is the only source of earned credits.
  const subject = amount[3] ?? amount[4];
  if (!plain(body) && total && subject && /^[A-Z]{3}$/.test(subject)) {
    const description = `${amount[1]} credits in ${subject}`;
    clauses.unshift(row(description, { kind: "pool", subject, credits: total, description }, total));
  }
  return { body, total, clauses };
}

// Department headings can occur inside a year. Keep their subtotals out of
// the checklist, without breaking references between courses in that year.
function sectionRules(c: ProgramClause): ProgramClause[] {
  const { text } = c;
  if (/^[A-Za-z &]+:?\s*\([\d.]+ credits?\):?$/.test(text) ||
      /^[A-Za-z &]+:\s*[\d.]+ credits?$/i.test(text)) {
    return [row(text)];
  }
  if (/^[A-Za-z]+ [\d.]+ credits are required\.(?: Some written work .*)?$/.test(text)) return [row(text)];
  const subject = text.match(/^[\d.]+ credits in ([A-Z]{3})(?: are required)?, including /);
  if (subject) {
    const checks = levelRules(text).map(req => ({ ...req, subject: subject[1]! }));
    if (checks.length) return [coverage(text, checks), ...capRows(text)];
  }
  return [c];
}

function capRows(text: string) {
  const cap = text.match(/no more than [\d.]+ (?:[A-Z]{3} )?credits? at the 100 level/i);
  return cap ? [manual(cap[0])] : [];
}

function requiredPart(c: ProgramClause, required: string, advice: string): ProgramClause[] {
  const parsed = parseCompletionRequirements(`<p>${required}</p>`).sections[0]?.clauses[0];
  if (!parsed?.req) return [c];
  return [{ ...parsed, index: c.index }, row(advice)];
}

function trailingAdvice(c: ProgramClause) {
  const { text } = c;
  const advice = text.match(/^(.+?)\s+(It is recommended that .+|Note\s*:.+is highly recommended\.|\(\s*[A-Z]{3}\d{3}[HY]5 is recommended\)|\(should be taken in the .+ year of study\))$/i);
  if (advice) return requiredPart(c, advice[1]!, advice[2]!);
  if (/\) strongly recommended or \(/i.test(text)) {
    return requiredPart(c, text.replace(/ strongly recommended/i, ""), text);
  }
}

// Only demote a recommendation when it stands alone. A recommended option
// inside a required choice remains an option, as do the other alternatives.
function courseRules(c: ProgramClause): ProgramClause[] {
  const { text } = c;
  if (/^(?:It is (?:strongly |highly )?recommended that|The following courses are (?:highly |strongly )?recommended)\b/i.test(text)) return [row(text)];
  if (/may benefit from taking courses in one of the following .+ pathways/i.test(text)) return [row(text)];
  const average = text.match(/\. (An average grade of .+ is required\.)$/i);
  if (average && c.req?.kind === "chooseCredits") {
    const pick = choice(c.req.credits, c.courses);
    return [{ ...c, req: { kind: "allOf", items: [pick, { kind: "text", text: average[1]! }] } }];
  }
  const timing = text.match(/^(.+?)\s+Note\s*:\s*(Students seeking .+ placement must have .+|[A-Z]{3}\d{3}[HY]\d MUST be completed .+)$/);
  if (timing) {
    const core = timing[1]!.replace(/^.+? Requirement\s*:\s*/, "");
    const parsed = parseCompletionRequirements('<p>' + core + '</p>').sections[0]?.clauses[0];
    if (parsed?.req) return [{ ...parsed, index: c.index, text: timing[1]! }, manual(timing[2]!)];
  }
  const reading = text.match(/^([\d.]+) [A-Z]{3} Independent Reading course$/i);
  if (reading) return [{ ...manual(text), credits: Number(reading[1]) }];
  if (/different disciplines must be represented|must correspond in region or field|^To earn the Certificate students must/i.test(text)) return [manual(text)];
  const dated = text.match(/^(.+?)\s*\*\s*([A-Z]{3}\d{3}[HY]5 will no longer be accepted .+)$/i);
  if (dated) {
    const required = dated[1]!.replace(/ \(recommended completion [^)]+\)/i, "");
    return requiredPart(c, required, text);
  }
  const yearly = text.match(/^(?:First|Second) Year: (?:A minimum of )?([\d.]+) ([A-Z]{3}) credits? at the (\d00)[- ]level$/);
  if (yearly) return [row(text, {
    kind: "pool", credits: Number(yearly[1]), subject: yearly[2]!, levels: [Number(yearly[3])], description: text,
  }, Number(yearly[1]))];
  if (/^(?:Note\s*:\s*)?Students are required to remain enrolled/i.test(text)) return [manual(text)];
  if (/^Note\s*:\s*The credits used to satisfy .*must include/i.test(text)) return [manual(text)];
  if (c.advisory) return [c];
  const advice = trailingAdvice(c);
  if (advice) return advice;
  return courseSelection(c);
}

function courseSelection(c: ProgramClause): ProgramClause[] {
  const { text } = c;
  if (c.req?.kind === "allOf" && c.req.items.length === 2) {
    const [pick, connector] = c.req.items;
    if (pick?.kind === "chooseCredits" && pick.minimums?.length &&
        connector?.kind === "text" && connector.text === "where") return [{ ...c, req: pick }];
  }
  const exemption = text.match(/^(.+?) \(or equivalent\)\. Students exempt(?:ed)? from these courses must replace them with a higher level .+/i);
  if (exemption) {
    const core = parseCompletionRequirements(`<p>${exemption[1]}</p>`).sections[0]?.clauses[0];
    if (core?.req) return [{ ...c, credits: core.credits, req: { kind: "oneOf", items: [core.req, { kind: "text", text }] } }];
  }
  const language = text.match(/^A minimum of ([\d.]+) credits of [A-Z]{3} language from the following:/);
  if (language && c.courses.length) return [row(text, choice(Number(language[1]), c.courses), Number(language[1]))];
  const group = text.match(/^At least ([\d.]+) credits? in Group \d+[:;]/i);
  if (group && c.courses.length) return [row(text, choice(Number(group[1]), c.courses), Number(group[1]))];
  if (/^No St\. George courses may be substituted|^VCC 200 level courses do not satisfy|^0\.5 credit of .+ may be taken at St\. George/i.test(text)) return [manual(text)];
  const sameLanguage = text.match(/^Language requirement: ([\d.]+) credits? .+must involve the same language/i);
  if (sameLanguage) return [{ ...manual(text), credits: Number(sameLanguage[1]) }];
  const additional = text.match(/^([\d.]+) additional (?:Biology credits,|credits in Psychology\.) at least ([\d.]+) (?:credit )?(?:must be )?at the 300\/400 level\.?$/i);
  if (additional) {
    const subject = /Biology/i.test(text) ? "BIO" : "PSY";
    const credits = Number(additional[1]);
    return [row(text, {
      kind: "chooseCredits", credits, minimums: [{ level: 300, credits: Number(additional[2]) }],
      from: [{ kind: "pool", credits, subject, description: text }],
    }, credits)];
  }
  const entering = text.match(/^([A-Z]{3}\d{3}[HY]5) \(for students entering the program in (\d{4}-\d{2,4}) and beyond\)$/i);
  if (entering) {
    // A null amount credits the course at its actual weight, but confirming
    // an earlier entry date alone earns nothing.
    const earlier = "Entered the program before " + entering[2];
    return [{ ...c, credits: null, text: text + ". Exemption for earlier entry.", req: { kind: "oneOf", items: [
      { kind: "course", code: entering[1]! }, { kind: "text", text: earlier },
    ] } }];
  }
  const options = text.match(/^([\d.]+) credits from any 300 or 400 level ([A-Z]{3}) courses, including the options of .+?\. ([\d.]+) credit must be at the 400-level\.$/);
  if (options && c.courses.length) {
    const req = choice(Number(options[1]), c.courses);
    req.from.push({ kind: "pool", subject: options[2]!, levels: [300, 400], credits: null, description: text });
    req.minimums = [{ level: 400, credits: Number(options[3]) }];
    return [{ ...c, req, credits: req.credits }];
  }
  const biology = text.match(/^([\d.]+) credits? (?:in|from other) UTM Biology courses at the 300(?: or |\/)400 level\.?$/i);
  if (biology) {
    const credits = Number(biology[1]);
    const subject = "BIO";
    return [{ ...c, credits, req: {
      kind: "pool", credits, subject, levels: [300, 400], description: text,
      between: [`${subject}300H5`, `${subject}499H5`],
    } }];
  }
  return sectionRules(c);
}

function normalizeRules(completion: ProgramCompletion, html: string) {
  let suggested = /The following program structure is highly recommended:/i.test(plain(html.split("</p>")[0]!));
  let elsewhere = false;
  const grouped = /credits distributed among the following groups, as follows:/i.test(html);
  for (const section of completion.sections) {
    section.clauses = section.clauses.flatMap(c => {
      if (/^Notes?\s*:/i.test(c.text)) suggested = false;
      if (/^(?:The following program structure is highly recommended|Recommended Structure of Program Requirements)/i.test(c.text)) suggested = true;
      if (suggested) return [row(c.text)];
      if (/^Students are not permitted to take any of the following courses elsewhere/i.test(c.text)) {
        elsewhere = true;
        return [manual(c.text)];
      }
      if (elsewhere && !c.index) elsewhere = false;
      if (elsewhere) return [row(c.text)];
      if (grouped && /^[A-Z]{3}\d{3}[HY]5 (?:and [A-Z]{3}\d{3}[HY]5 , )?[A-Z][a-z]/.test(c.text)) {
        const core = parseCompletionRequirements(`<p>${c.courses.join(" and ")}</p>`).sections[0]?.clauses[0];
        if (core?.req) return [{ ...core, text: c.text }];
      }
      const list = c.text.match(/^Completion of the .+ Program must include\s*:\s*(.+)/i)?.[1];
      if (list) {
        const [core, rest] = list.split(/\. Of the total/i);
        const rules = parseCompletionRequirements(`<p>${core}</p>`).sections[0]?.clauses ?? [];
        if (rules.length && rules[0]!.req) return rest ? [...rules, manual("Of the total" + rest)] : rules;
        return [manual(c.text)];
      }
      return courseRules(c);
    });
  }
}

// Notes include course directories, application equivalents and advice as
// well as binding rules. Never pass a reference table through the checklist
// parser. Keep its rows together and the original markup in the source view.
function noteRows(html: string): ProgramClause[] {
  return html.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, line => plain(line) + "</p>")
    .split(/<\/(?:li|p)>|(?:<br\s*\/?>\s*){2,}/i)
    .map(plain).filter(Boolean).map(text => {
      if (/^Students must have a minimum of/i.test(text)) {
        const minimums = levelRules(text);
        if (minimums.length) return coverage(text, minimums);
      }
      const split = text.match(/^Students must complete ([\d.]+) credits? of ([A-Z]{3}) courses and ([\d.]+) credits? of ([A-Z]{3}) courses as part of/);
      if (split) return coverage(text, [1, 3].map(i => ({
        kind: "coverage", credits: Number(split[i]), subject: split[i + 1]!, description: text,
      })));
      if (/^(?:Additional courses may|Alternate courses may|It is (?:strongly )?recommended|Recommended |All [23]00-level courses)/i.test(text)) return row(text);
      // Caps involving ROP, course topics, transfer credit or another
      // program cannot be inferred from course codes alone.
      const limiting = /\b(?:no more than|cannot|only use|at most|maximum of|may not|are excluded|not permitted|must|permission is required|at least \d+% mark|no substitute)\b/i;
      return limiting.test(text) ? manual(text) : row(text);
    });
}

// When a named maximum applies to both an upper-year pool and a free
// pool of the same subject, one choice must own the cap. Two independent
// limits would allow twice as much research credit.
function projectLimit(clauses: ProgramClause[], note: ProgramClause, credits: number) {
  const matches = clauses.filter(c => c !== note && c.req && note.courses.some(code => requirementAccepts(c.req!, code)));
  const limit = { credits, courses: note.courses };
  const first = matches[0];
  if (matches.length === 1 && first?.req?.kind === "chooseCredits" && !first.req.limit) {
    first.req.limit = limit;
    return;
  }
  const upper = matches.find(c => c.req?.kind === "pool" && c.req.levels?.join() === "300,400");
  const open = matches.find(c => c.req?.kind === "pool" && !c.req.levels && !c.req.minLevel);
  if (matches.length === 2 && upper?.req?.kind === "pool" && open?.req?.kind === "pool" &&
      upper.req.subject && upper.req.subject === open.req.subject && upper.credits && open.credits) {
    const req = choice(upper.credits + open.credits, []);
    req.from.push({ ...open.req, credits: null });
    req.minimums = [{ credits: upper.credits, level: 300 }];
    req.limit = limit;
    Object.assign(upper, row(upper.text + " and " + open.text, req, req.credits));
    Object.assign(open, row(open.text));
    return;
  }
  Object.assign(note, manual(note.text));
}

function subjectLimit(completion: ProgramCompletion, clauses: ProgramClause[], note: ProgramClause, credits: number, subject: string) {
  for (const c of clauses) {
    const req = c.req?.kind === "allOf" ? c.req.items.find(item => item.kind === "chooseCredits") : c.req;
    if (req?.kind !== "chooseCredits" || req.from.length !== 1) continue;
    const pool = req.from[0];
    if (pool?.kind !== "pool" || pool.subjects?.length !== 2 || !pool.subjects.includes(subject)) continue;
    const other = pool.subjects.find(s => s !== subject)!;
    const section = completion.sections.findIndex(s => s.clauses.includes(c));
    if (section < 0) continue;
    // Reserve the balance for the other department, leaving the existing
    // level minimum on the whole selection.
    Object.assign(note, row(note.text, {
      kind: "coverage", credits: req.credits - credits, subject: other, ...(pool.levels && { levels: pool.levels }), description: note.text,
    }));
    note.coverageOf = [section + "." + completion.sections[section]!.clauses.indexOf(c)];
    return;
  }
  Object.assign(note, manual(note.text));
}

function recommendationLimit(clauses: ProgramClause[], c: ProgramClause, total: number, max: number) {
  const rest = total - clauses.reduce((sum, item) => sum + (item === c ? 0 : item.credits ?? 0), 0);
  const text = c.text.split(/\(\s*Recommended/i)[0]!.trim();
  if (rest > 0) {
    // The major's numbered selections leave a balance. The suggested
    // first-year list is one way of filling it, not the only way.
    const other = "Other eligible credit toward the program total";
    Object.assign(c, row(c.text, { kind: "oneOf", items: [choice(rest, c.courses), { kind: "text", text: other }] }, rest));
  } else {
    Object.assign(c, row(text + " (Recommended)"));
  }
  const cap = "Only " + max + " credits at the 100-level can be used to fulfill program requirements";
  const electives = clauses.find(item => /from the list of electives below/i.test(item.text));
  if (electives?.req?.kind === "chooseCredits") {
    electives.req.limit = { credits: max, courses: electives.courses.filter(code => courseLevel(code) === 100) };
  }
  return row(cap, { kind: "coverage", credits: total - max, minLevel: 200, description: cap });
}

function applyLimits(completion: ProgramCompletion, clauses: ProgramClause[]) {
  for (const c of clauses) {
    const cap = c.text.match(/(?:at most ([\d.]+) credits? of .+Research Project Course(?:s|\(s\))?|\bNo more than ([\d.]+) credits?) from [A-Z]{3}\d{3}/i);
    if (cap && c.courses.length && c.advisory) {
      projectLimit(clauses, c, Number(cap[1] ?? cap[2]));
      continue;
    }
    const subject = c.text.match(/^Students may take a maximum of ([\d.]+) credits of ([A-Z]{3}) courses/);
    if (subject) {
      subjectLimit(completion, clauses, c, Number(subject[1]), subject[2]!);
      continue;
    }
    const recommended = c.text.match(/\(\s*Recommended\s*[,;] only ([\d.]+) credits? at the 100-level/i);
    if (recommended && completion.totalCredits) {
      const condition = recommendationLimit(clauses, c, completion.totalCredits, Number(recommended[1]));
      completion.sections.at(-1)!.clauses.push(condition);
    }
  }
}

// Require confirmation only when the affected options are actually used.
function conditionalChecks(completion: ProgramCompletion) {
  for (const [i, section] of completion.sections.entries()) {
    for (const [j, clause] of section.clauses.entries()) {
      const { courses, text } = clause;
      if (clause.advisory && courses.length === 2 && /can fulfil only one\.$/.test(text)) {
        // ERSPE2380 lists the same pair in two different requirements.
        clause.coverageOf = section.clauses.flatMap((other, k) =>
          other.req && courses.every(code => other.courses.includes(code)) ? [i + "." + k] : []);
        clause.advisory = false;
        clause.req = { kind: "oneOf", items: [
          { kind: "coverage", courses, credits: 0.5, maximum: true, description: text },
          { kind: "text", text },
        ] };
      }
      if (clause.req?.kind !== "chooseCredits") continue;
      for (const pool of clause.req.from) {
        if (pool.kind !== "pool") continue;
        const lecture = pool.subject === "BCH" && /400 level BCH lecture course/.test(text);
        const writing = pool.subjects?.includes("HPS") && /^Writing Component/.test(text);
        if (!lecture && !writing) continue;
        const subject = lecture ? "BCH" : "HPS";
        pool.otherCampuses = { [subject]: ["1"] };
        const prompt = lecture ? "Confirm that the BCH electives are lecture courses."
          : "Confirm that the St. George HPS courses count toward the writing component.";
        const check = row(prompt, { kind: "oneOf", items: [
          { kind: "coverage", subject, campus: "1", credits: 0, maximum: true, description: prompt },
          { kind: "text", text: prompt },
        ] });
        check.coverageOf = [i + "." + j];
        section.clauses.push(check);
      }
    }
  }
}

function substitutePair(clauses: ProgramClause[], replacement: string, a: string, b: string) {
  for (const c of clauses) {
    if (c.req?.kind !== "allOf") continue;
    const items = c.req.items;
    const pair = items.filter(item => item.kind === "course" && (item.code === a || item.code === b));
    if (pair.length !== 2) continue;
    const option: ProgramReq = { kind: "oneOf", items: [{ kind: "allOf", items: pair }, { kind: "course", code: replacement }] };
    c.req.items = [option, ...items.filter(item => !pair.includes(item))];
    c.courses.push(replacement);
  }
}

function substituteLanguages(clauses: ProgramClause[], note: ProgramClause, match: RegExpMatchArray) {
  const [, max, subject, first, second] = match;
  for (const c of clauses) {
    const pool = c.req;
    if (pool?.kind !== "pool" || pool.subject !== subject || pool.minLevel !== 200 || !pool.credits) continue;
    const credits = Math.min(pool.credits, Number(max));
    const pick = choice(credits, []);
    pick.from.push({ ...pool, credits: null }, {
      kind: "pool", credits: null, subjects: [first!, second!], levels: [100, 200],
      between: [first + "100H5", first + "299H5"], description: "UTM " + first + " or " + second + " at the 100 or 200 level",
    }, { kind: "text", text: note.text });
    const required = pool.credits - credits;
    c.req = required ? { kind: "allOf", items: [{ ...pool, credits: required }, pick] } : pick;
  }
}

// Keep the unaffected core separately checkable. A student using the
// alternative confirms only that course's eligibility, never the whole year.
function conditionalCourse(completion: ProgramCompletion, note: ProgramClause, code: string, replacement: ProgramReq, credits: number) {
  for (const section of completion.sections) {
    for (const [i, c] of section.clauses.entries()) {
      if (c.req?.kind !== "allOf" || !c.credits || !c.req.items.every(item => item.kind === "course")) continue;
      const original = c.req.items.find(item => item.code === code);
      if (!original) continue;
      const others = c.req.items.filter(item => item !== original);
      const option = row(code + " — " + note.text, { kind: "oneOf", items: [
        original, { kind: "allOf", items: [replacement, { kind: "text", text: note.text }] },
      ] }, credits);
      section.clauses.splice(i, 1, row(others.map(item => item.code).join(" and "), {
        kind: "allOf", items: others,
      }, c.credits - credits), option);
      Object.assign(note, row(note.text));
      return;
    }
  }
  Object.assign(note, manual(note.text));
}

// Approval applies only to the alternate route. A student using the printed
// list should not have to confirm permission for an exception they didn't use.
function approvedAlternates(clauses: ProgramClause[], note: ProgramClause) {
  const electives = /^Alternate elective options/i.test(note.text);
  const certificate = /^Alternate courses may be (?:eligible for the certificate|considered with approval)/i.test(note.text);
  const additional = /^Additional courses.+certificate.+must receive permission/i.test(note.text);
  // Eligibility depends on content or the relevance of the language to
  // the student's work. Keep the stated shared maximum in each option.
  const subject = note.text.match(/(?:permitted to substitute|may substitute acceptable) non-([A-Z]{3}) courses/);
  if (subject) {
    for (const c of clauses) {
      if (c.req?.kind !== "pool" || c.req.subject !== subject[1]) continue;
      c.req = { kind: "oneOf", items: [c.req, { kind: "text", text: note.text }] };
    }
    return;
  }
  if (!electives && !certificate && !additional) return;
  let linked = false;
  for (const c of clauses) {
    if (!c.req || !c.credits || (electives && !/^Elective:/i.test(c.text))) continue;
    if (additional && /^Foundation:/i.test(c.text)) continue;
    linked = true;
    const other: ProgramReq = { kind: "text", text: note.text };
    c.req = { kind: "oneOf", items: [c.req, other] };
  }
  Object.assign(note, linked ? row(note.text) : manual(note.text));
}

// Check permission only against the courses this balance actually used.
// Confirming the note must not supply a missing course or relax the limit.
function allowNamedOptions(completion: ProgramCompletion, target: ProgramClause, note: ProgramClause, max: number) {
  const req = target.req;
  if (!target.credits || !note.courses.length || (req?.kind !== "chooseCredits" && req?.kind !== "pool")) return;
  const pick = choice(target.credits, note.courses);
  if (req.kind === "pool") pick.from.push({ ...req, credits: null });
  else {
    if (req.limit || req.minimums || req.minCourses) return;
    pick.from.unshift(...req.from);
  }
  pick.limit = { credits: max, courses: note.courses };
  target.req = { kind: "oneOf", items: [req, pick] };
  target.courses = [...new Set([...target.courses, ...note.courses])];
  const section = completion.sections.findIndex(s => s.clauses.includes(target));
  note.coverageOf = [section + "." + completion.sections[section]!.clauses.indexOf(target)];
  note.advisory = false;
  note.credits = null;
  note.req = { kind: "oneOf", items: [
    { kind: "coverage", courses: note.courses, credits: 0, maximum: true, description: "No substitution" },
    { kind: "text", text: note.text },
  ] };
}

function optionalCourses(completion: ProgramCompletion, clauses: ProgramClause[], note: ProgramClause) {
  if (!/may be used toward program completion.+must obtain permission/i.test(note.text)) return;
  const cap = note.text.match(/^Up to ([\d.]+) credits? from /i);
  const additional = /^As additional course options,/i.test(note.text);
  if (!cap && !additional) return;
  const choices = clauses.filter(c => c.req?.kind === "chooseCredits" &&
    (!additional || /additional credits? from the .+ courses listed above$/i.test(c.text)));
  const target = choices[0];
  if (choices.length === 1 && target?.credits) {
    allowNamedOptions(completion, target, note, cap ? Number(cap[1]) : target.credits);
  }
}

// The shared parser has already put the visiting option on the elective
// list. A foundation course can use the same allowance instead. Keep both
// choices in one rule so that only one of them can spend it.
function campusAllowance(clauses: ProgramClause[], note: ProgramClause) {
  if (!/^A maximum of [\d.]+ credits? may be taken from .+ courses at St\. George and departmental approval is required/i.test(note.text)) return;
  const selection = clauses.find(c => /credits from any remaining [A-Z]{3} courses/.test(c.text));
  if (!selection?.credits || selection.req?.kind !== "oneOf") return;
  const [local, alternate] = selection.req.items;
  const visit = alternate?.kind === "allOf" && alternate.items.find(item => item.kind === "pool" && item.campus === "1");
  if (local?.kind !== "chooseCredits" || !visit || visit.kind !== "pool" || !visit.credits) return;
  for (const c of clauses) {
    if (c.req?.kind !== "allOf" || c.req.items.length !== 2 || !c.credits) continue;
    const [core, foundation] = c.req.items;
    if (core?.kind !== "course" || foundation?.kind !== "pool" || foundation.subject !== visit.subject ||
        foundation.campus !== "5" || foundation.credits !== visit.credits) continue;
    const text = c.text.split(" and a further ")[1];
    if (!text) continue;
    selection.req = { kind: "oneOf", items: [
      { kind: "allOf", items: [foundation, selection.req] },
      { kind: "allOf", items: [{ ...foundation, campus: "1" }, local] },
    ] };
    selection.credits += visit.credits;
    selection.text = text + " " + selection.text;
    // A saved check for the old elective balance never confirmed the foundation.
    selection.checkKey = `utm:${foundation.subject}:foundation-and-electives:${selection.credits}`;
    Object.assign(c, row(core.code, core, c.credits - visit.credits));

    // Even a visiting year course contributes at most the allowance to
    // a program-wide level minimum. The balance must be earned locally.
    for (const clause of clauses) {
      const minimum = clause.req;
      if (minimum?.kind !== "coverage" || minimum.maximum || minimum.campus || clause.coverageOf ||
          !(minimum.minLevel || minimum.levels) || minimum.credits <= visit.credits) continue;
      const credits = minimum.credits - visit.credits;
      clause.req = { kind: "allOf", items: [minimum, {
        ...minimum, campus: foundation.campus, credits, description: `At least ${credits} of these credits at UTM`,
      }] };
    }
    return;
  }
}

// A cut-off can appear under the course list or in a later footnote.
function datedOption(clauses: ProgramClause[], note: ProgramClause) {
  const match = note.text.match(/\*\s*([A-Z]{3}\d{3}[HY]5) will no longer be accepted as an option to satisfy the (\w+) requirement past .+/i);
  if (!match) return;
  const target = clauses.find(c => c.req && c.text.startsWith(match[2] + " Requirement"));
  if (!target?.req || target.credits !== courseCreditWeight(match[1]!)) return;
  target.req = { kind: "oneOf", items: [target.req, { kind: "allOf", items: [
    { kind: "course", code: match[1]! }, { kind: "text", text: match[0] },
  ] }] };
  target.courses.push(match[1]!);
}

// "Included in the credit count only if" does not grant equivalence to
// the printed calculus sequence. Let the student confirm that credit,
// but still require the named companion when using the exception.
function conditionalCredit(completion: ProgramCompletion, note: ProgramClause) {
  const match = note.text.match(/^(\w{8}) is included in the credit count only if the student also completes (\w{8}) \(in which case (\w{8}) is not required\)/);
  if (!match) return;
  const [, alternate, companion, waived] = match;
  if (!alternate || !companion || !waived) return;
  const credits = courseCreditWeight(companion);
  if (!credits) return;
  const first = completion.sections.find(s => s.label === "First Year");
  const second = completion.sections.find(s => s.label === "Second Year");
  const courses = first?.clauses.filter(c => c.credits === courseCreditWeight(alternate) &&
    c.courses.length && c.courses.every(code => code.slice(0, 4) === alternate.slice(0, 4)));
  const target = courses?.[0];
  const next = second?.clauses.find(c => c.req?.kind === "oneOf" && c.courses.includes(companion) && c.courses.includes(waived));
  if (!target?.credits || !target.req || courses?.length !== 1 || !next) return;
  const confirm = "Confirm that " + alternate + " with " + companion + " satisfies this requirement.";
  target.req = { kind: "oneOf", items: [target.req, { kind: "text", text: confirm }] };
  target.text += " " + confirm;
  note.advisory = false;
  note.req = { kind: "oneOf", items: [
    { kind: "coverage", credits: target.credits, courses: target.courses, description: "Listed first-year courses" },
    { kind: "coverage", credits, courses: [companion], description: companion },
  ] };
}

function alternatives(completion: ProgramCompletion, clauses: ProgramClause[]) {
  for (const c of clauses) {
    approvedAlternates(clauses, c);
    optionalCourses(completion, clauses, c);
    campusAllowance(clauses, c);
    datedOption(clauses, c);
    conditionalCredit(completion, c);
    if (/can substitute for #.+with permission/i.test(c.text)) {
      const section = completion.sections.find(s => s.clauses.includes(c));
      const indices = [...c.text.matchAll(/#(\d+)/g)].map(m => m[1]);
      for (const target of section?.clauses ?? []) {
        if (!target.req || !target.index || !indices.includes(target.index)) continue;
        const amount = target.credits ?? (target.courses.length === 1 ? courseCreditWeight(target.courses[0]!) : null);
        if (!amount) continue;
        target.credits = amount;
        target.req = { kind: "oneOf", items: [target.req, {
          kind: "allOf", items: [choice(amount, [...target.courses, ...c.courses]), { kind: "text", text: c.text }],
        }] };
        target.courses = [...new Set([...target.courses, ...c.courses])];
      }
    }
    const pair = c.text.match(/(\w{8}) can be substituted for (\w{8}) and (\w{8})\s*, but not for/i);
    if (pair) substitutePair(clauses, pair[1]!, pair[2]!, pair[3]!);
    const equivalent = c.text.match(/([A-Z]{3}\d{3}[HY]\d) can be used as an? ([A-Z]{3}) 300\/400 course/);
    if (equivalent) {
      for (const target of clauses) {
        const pool = target.req;
        if (pool?.kind !== "pool" || pool.subject !== equivalent[2] || pool.levels?.join() !== "300,400" || !pool.credits) continue;
        const req = choice(pool.credits, [equivalent[1]!]);
        req.from.push({ ...pool, credits: null });
        target.req = req;
        target.courses.push(equivalent[1]!);
      }
    }
    const languages = c.text.match(/Up to ([\d.]+) credits? in the following areas may be substituted for ([A-Z]{3}) courses: Courses in \w+ \(([A-Z]{3})\) and \w+ \(([A-Z]{3})\), at the 100- or 200-level, offered at U of T Mississauga/);
    if (languages) substituteLanguages(clauses, c, languages);
    const exclusion = c.text.match(/cannot complete (\w{8})\s*, due to exclusion with .+?will need to take ([\d.]+) credit from any (\d00)-level or higher ([A-Z]{3}) or ([A-Z]{3}) course/);
    if (exclusion) conditionalCourse(completion, c, exclusion[1]!, {
      kind: "pool", credits: Number(exclusion[2]), minLevel: Number(exclusion[3]),
      subjects: [exclusion[4]!, exclusion[5]!], description: exclusion[0],
    }, Number(exclusion[2]));
    const unavailable = c.text.match(/^If (\w{8}) is not offered .+?additional ([\d.]+) credit from the recommended (\d00)-level courses/i);
    if (unavailable) {
      const list = clauses.find(item => /from the following list of recommended courses/i.test(item.text));
      if (list) conditionalCourse(completion, c, unavailable[1]!,
        choice(Number(unavailable[2]), list.courses.filter(code => courseLevel(code) === Number(unavailable[3]))), Number(unavailable[2]));
    }
    const permission = c.text.match(/with permission and the appropriate prerequisites, up to ([\d.]+) credit can be replaced with (.+)/i);
    if (permission && c.req?.kind === "oneOf" && c.credits) {
      const pick = choice(c.credits, c.courses);
      pick.limit = { credits: Number(permission[1]), courses: row(permission[2]!).courses };
      c.req.items = [c.req.items[0]!, { kind: "allOf", items: [pick, { kind: "text", text: permission[0] }] }];
    }
  }
}

function applyCourseNotes(completion: ProgramCompletion, notes: ProgramClause[]) {
  const excluded: string[] = [];
  const substitutes = new Map<string, string>();
  for (const c of notes) {
    if (/^[A-Z]{3}\d{3}[HY]\d (?:and [A-Z]{3}\d{3}[HY]\d are not intended for Specialists and do|does) not count towards? (?:program requirements|the .+ program)\.$/.test(c.text)) {
      excluded.push(...c.courses);
    }
    const exclusion = c.text.match(/^(?:Students (?:also )?)?cannot use ([A-Z]{3}\d{3}[HY]\d) for program completion credit|^([A-Z]{3}\d{3}[HY]\d) (?:may not be counted towards program requirements|cannot be used to fulfill the requirements|, offered .+ cannot be used for this program)/i);
    if (exclusion) {
      excluded.push(exclusion[1] ?? exclusion[2]!);
      c.req = null;
      c.advisory = true;
      c.credits = null;
    }
    const embedded = c.text.match(/([A-Z]{3}\d{3}[HY]\d) cannot be used (?:towards any program|to fulfill the requirements)/i);
    if (embedded) excluded.push(embedded[1]!);
    if (/^Note that .+Research Project courses .+may not count towards/i.test(c.text)) excluded.push(...c.courses);
    const alternate = c.text.match(/^([A-Z]{3}\d{3}[HY]\d) can be used as an alternate to ([A-Z]{3}\d{3}[HY]\d)\s*\.?$/);
    if (alternate) substitutes.set(alternate[2]!, alternate[1]!);
  }
  alternatives(completion, notes);
  applyLimits(completion, notes);
  if (!excluded.length && !substitutes.size) return;
  function update(req: ProgramReq): ProgramReq {
    switch (req.kind) {
      case "course": {
        const code = substitutes.get(req.code);
        return code ? { kind: "oneOf", items: [req, { kind: "course", code }] } : req;
      }
      case "pool":
        if (excluded.length) req.excludes = [...new Set([...(req.excludes ?? []), ...excluded])];
        break;
      case "allOf":
      case "oneOf":
        req.items = req.items.map(update);
        break;
      case "chooseCredits":
        req.from = req.from.map(update);
        break;
    }
    return req;
  }
  for (const section of completion.sections) {
    for (const c of section.clauses) {
      if (c.req) c.req = update(c.req);
    }
  }
}

// A department label such as "Foundation:" can hide the worth of an
// otherwise complete course tree. Only infer amounts for course lists,
// never for commentary, coverage, or an unresolved choice of subjects.
function courseAmount(req: ProgramReq): number | null {
  if (req.kind === "course") return courseCreditWeight(req.code);
  if (req.kind !== "oneOf" && req.kind !== "allOf") return null;
  const amounts = req.items.map(courseAmount).filter(n => n !== null);
  if (!amounts.length || amounts.length !== req.items.length) return null;
  return req.kind === "oneOf" ? Math.min(...amounts) : amounts.reduce((a, b) => a + b, 0);
}

function recoverAmounts(completion: ProgramCompletion) {
  const total = completion.totalCredits;
  if (!total) return;
  const clauses = completion.sections.flatMap(s => s.clauses);
  let remaining = total - clauses.reduce((sum, c) => sum + (c.credits ?? 0), 0);
  for (const c of clauses) {
    if (!c.req || c.credits !== null || remaining <= 0) continue;
    let req = c.req;
    if (req.kind === "allOf" && req.items[0]?.kind === "text" &&
        c.text.split(":")[0]!.trim() === req.items[0].text.trim() && c.text.includes(":")) {
      req = { kind: "allOf", items: req.items.slice(1) };
    }
    const equivalent = c.text.match(/^([A-Z]{3}\d{3}[HY]\d) \(or an approved equivalent\)$/);
    if (equivalent) {
      c.req = { kind: "oneOf", items: [{ kind: "course", code: equivalent[1]! }, { kind: "text", text: c.text }] };
      req = c.req.items[0]!;
    }
    const concentration = c.text.match(/^([\d.]+) credits to be completed in ONE area of concentration/i);
    let amount = concentration ? Number(concentration[1]) : courseAmount(req);
    if (!amount && req.kind === "oneOf" && /with permission/i.test(c.text)) {
      // Some project lists offer a shorter, approved alternative. A tick
      // confirms the full balance, while a half-course earns only its weight.
      const standard = req.items.filter(item => item.kind === "course");
      if (standard.length && standard.every(item => courseCreditWeight(item.code) === remaining)) amount = remaining;
    }
    if (amount && amount <= remaining) {
      c.credits = amount;
      remaining -= amount;
    }
  }
}

// A suggested year-by-year schedule is not a second set of requirements.
// The mandatory courses in the notes count toward the opening subtotals.
function scheduleBalance(completion: ProgramCompletion) {
  const total = completion.totalCredits;
  const clauses = completion.sections.flatMap(s => s.clauses);
  if (!total || !clauses.some(c => /^The following program structure is highly recommended/i.test(c.text))) return;
  const split = clauses.find(c => /^comprised of /i.test(c.text));
  const areas = clauses.find(c => /^distributed across \d+ areas/i.test(c.text));
  const target = completion.sections.at(-1)!.clauses;
  if (areas && clauses.some(c => /from each of the following \w+ areas are required/i.test(c.text))) {
    Object.assign(areas, row(areas.text));
    const balance = total - clauses.reduce((sum, c) => sum + (c.credits ?? 0), 0);
    if (balance > 0) {
      const text = balance + " additional eligible credit" + (balance === 1 ? "" : "s") + " toward the program total";
      target.push({ ...manual(text), credits: balance });
    }
  }
  if (!split) return;
  const core = clauses.find(c => c.req?.kind === "allOf" && c.req.items.every(item => item.kind === "course"));
  if (!core?.credits) return;
  const pools: ProgramClause[] = [];
  for (const match of split.text.matchAll(/([\d.]+) credits in ([A-Z]{3}(?: or [A-Z]{3})*)/g)) {
    const subjects = match[2]!.split(" or ");
    const counted = core.courses.filter(code => subjects.includes(code.slice(0, 3)));
    const credits = Number(match[1]) - counted.reduce((sum, code) => sum + (courseCreditWeight(code) ?? 0), 0);
    if (credits <= 0) continue;
    const description = credits + " additional credit" + (credits === 1 ? "" : "s") + " in " + match[2] + " at UTM";
    pools.push(row(description, {
      kind: "pool", credits, subjects, description,
      between: [subjects[0] + "100H5", subjects[0] + "499H5"],
    }, credits));
  }
  if (pools.reduce((sum, c) => sum + c.credits!, core.credits) !== total) return;
  Object.assign(split, row(split.text));
  for (const c of clauses) {
    if (/^(?:Students must take at least .+but no more than|At least .+must be completed in each of the following|All 300 and 400 level .+are to be enrolled)/i.test(c.text)) {
      Object.assign(c, manual(c.text));
    }
  }
  target.push(...pools);
  for (const note of clauses) {
    const exception = note.text.match(/^([\d.]+) credit of ([A-Z]{3}) at the (\d00) level may be taken at St\. George in an area not covered/);
    if (!exception || !note.courses.every(code => code.startsWith(exception[2]!) &&
        courseLevel(code) === Number(exception[3]) && code.endsWith("1"))) continue;
    const balance = pools.find(c => c.req?.kind === "pool" && c.req.subjects?.includes(exception[2]!));
    if (balance) allowNamedOptions(completion, balance, note, Number(exception[1]));
  }
}

// Inline NOTES and the separate note field have the same force. Here
// the remaining limits depend on topics, other programs or permissions
// that cannot be inferred from course codes.
function reviewConditions(clauses: ProgramClause[]) {
  for (const c of clauses) {
    if (!c.advisory) continue;
    const { text } = c;
    if (/^(?:At least \d+% mark|No St\. George courses may be substituted|0\.5 credit of .+ may be taken at St\. George|No more than .+(?:Economic History|of FAH|in FAH)|Students (?:may take no more than|cannot (?:combine|be simultaneously))|Students enrolled .+ can take no more than|A maximum of .+departmental approval)/i.test(text) ||
        /\b(?:minimum grade|written permission of the instructor|Only [\d.]+ ROP credit)\b/i.test(text)) {
      Object.assign(c, manual(text));
    }
  }
}

export function utmRequirements(raw: string, note = "", entry?: UtmEntry): ProgramCompletion {
  // ERSPE0509 misspells the first half of MAT135H5 + MAT136H5. Keep the
  // calendar's original spelling in rawHtml below.
  const html = (entry?.html ?? raw).replace(/\bMATH135H5\b/g, "MAT135H5");
  const summary = programSummary(html);
  const completion = parseCompletionRequirements(requirementLists(summary?.body ?? html));
  normalizeRules(completion, html);
  if (summary) {
    completion.totalCredits = summary.total;
    const first = completion.sections[0];
    if (first && !first.label) first.clauses.unshift(...summary.clauses);
    else completion.sections.unshift({ label: null, credits: null, clauses: summary.clauses });
  }
  const notes = noteRows(note);
  resolveLists(completion, notes);
  if (notes.length) completion.sections.push({ label: "Program notes", credits: null, clauses: notes });
  const source = entry?.source ?? raw;
  completion.rawHtml = note ? source + "\n" + note : source;
  if (entry) {
    const notice = row(`See the separate entry for “${entry.other}”.`);
    completion.sections.unshift({ label: null, credits: null, clauses: [notice] });
  }
  const clauses = completion.sections.flatMap(s => s.clauses);
  applyCourseNotes(completion, clauses);
  scheduleBalance(completion);
  recoverAmounts(completion);
  conditionalChecks(completion);
  reviewConditions(completion.sections.flatMap(s => s.clauses));
  const structured = completion.sections.some(s => s.clauses.some(c => c.req && c.req.kind !== "text"));
  if (!structured) completion.confidence = "none";
  else if (completionIsFullyTyped(completion) && completion.totalCredits !== null) completion.confidence = "full";
  else completion.confidence = "partial";
  return completion;
}
