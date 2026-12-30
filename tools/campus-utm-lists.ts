import {
  courseCreditWeight,
  courseLevel,
  parseCompletionRequirements,
  type ProgramClause,
  type ProgramCompletion,
  type ProgramReq,
} from "../packages/shared/src/programs";

export function row(text: string, req: ProgramReq | null = null, credits: number | null = null): ProgramClause {
  const courses = [...new Set(text.match(/\b[A-Z]{3,4}\d{2,3}[HY]\d\b/g) ?? [])];
  return { text, req, credits, courses, index: null, advisory: !req };
}

export function manual(text: string) {
  return row(text, { kind: "text", text });
}

function yearHeadings(html: string): string {
  return html.replace(/<p\b[^>]*>[\s\S]*?<\/p>/gi, paragraph => {
    const text = paragraph.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const year = text.match(/^((?:First|Second|Third|Fourth|Higher|Upper)\b[^:()]{0,35}?Years?)\s*:?\s*(?:\(?\s*(\d+(?:\.\d+)?) credits?(?: required)?\s*\)?)?\s*:?$/i);
    if (!year) return paragraph;
    const credits = year[2] ? ` (${year[2]} credits)` : "";
    return `<p>${year[1]}${credits}:</p>`;
  });
}

// At the start of a program or year, bullets are separate requirements.
// Elsewhere they can be the alternatives of the preceding sentence.
function independentLists(html: string): string {
  return html.replace(/(^|<p>[^<>]{1,80}Years?(?: \([\d.]+ credits\))?:<\/p>)\s*<ul>([\s\S]*?)<\/ul>/gi,
    (original, heading: string, items: string) =>
      /<ul\b/i.test(items) ? original : `${heading}<ol>${items}</ol>`);
}

// Nested lists headed by subtotals describe the courses under each
// heading. Only flatten layouts where each child is itself required.
function nestedRequirements(html: string): string {
  if (!/^\s*<ul>/.test(html) ||
      !/(?:credits?: Core requirements?|credits in Italian Language Practice|credits distributed among the following groups)/i.test(html)) return html;
  return html.replace(/<\/?ul\b[^>]*>/gi, "")
    .replace(/<li>\s*([\d.]+ credits?(?:: (?:Core requirements?|Upper-year courses|Electives)| in Italian Language Practice:| distributed among the following groups, as follows:))\s*(?:<\/li>\s*)?(?=<li>)/gi, "")
    .replace(/<li>\s*(?:First|Second)-year courses:\s*/gi, "<li>")
    .replace(/<\/?li>/gi, tag => tag === "<li>" ? "<p>" : "</p>");
}

export function choice(credits: number, codes: string[]): Extract<ProgramReq, { kind: "chooseCredits" }> {
  return { kind: "chooseCredits", credits, from: [...new Set(codes)].map(code => ({ kind: "course", code })) };
}

type Choice = Extract<ProgramReq, { kind: "chooseCredits" }>;

// One listed option may have several course numbers. Preserve the same
// group in every part of a choice that draws on this list.
function groupOption(pick: Choice, codes: string[]) {
  const items = pick.from.filter(item => item.kind === "course" && codes.includes(item.code));
  if (items.length < 2 || items.length !== codes.length) return false;
  pick.from = pick.from.filter(item => !items.includes(item));
  pick.from.push({ kind: "oneOf", items });
  return true;
}

function bracketedOptions(text: string, pick: Choice) {
  for (const [group] of text.matchAll(/(?:[,;]|\bor)\s*\(\s*[A-Z]{3}\d{3}H\d(?: or [A-Z]{3}\d{3}H\d)+\s*\)/g)) {
    groupOption(pick, row(group).courses);
  }
  return pick;
}

// The cap is one course, not half a credit. A full-year option can
// therefore supply the whole writing credit.
function writingOptions(c: ProgramClause) {
  if (c.req?.kind !== "allOf") return;
  const [heading, pick, cap] = c.req.items;
  if (heading?.kind !== "text" || pick?.kind !== "chooseCredits" || cap?.kind !== "text" || c.req.items.length !== 3) return;
  const subject = cap.text.match(/^only one ([A-Z]{3}) course from the list may be taken$/)?.[1];
  const directory = c.text.match(/any course\(s\) from ([A-Z]{3}(?: or [A-Z]{3})+)$/);
  if (!subject || !directory) return;
  const tail = pick.from.at(-1);
  if (tail?.kind !== "text" || tail.text !== "from " + directory[1]) return;
  if (!groupOption(pick, c.courses.filter(code => code.startsWith(subject)))) return;
  pick.from = pick.from.map(item => item !== tail ? item :
    { kind: "pool", credits: null, subjects: directory[1]!.split(" or "), description: directory[0] });
  c.req = pick;
}

function resolveCategories(clauses: ProgramClause[], notes: ProgramClause[]) {
  if (!notes.some(c => /^Course Categories/i.test(c.text))) return;
  const categories = notes.filter(c => c.courses.length && c.text.includes(" - "));
  const key = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");
  const used = new Set<ProgramClause>();
  for (const c of clauses) {
    const amount = c.text.match(/^(?:Additional )?([\d.]+) (?:additional )?credits? (?:in|from) (.+)$/i);
    if (!amount || c.advisory || c.courses.length) continue;
    const name = amount[2]!;
    const matches = categories.filter(category => {
      if (/any of the (?:other )?Italian course categories/i.test(name)) {
        return !/other/i.test(name) || !used.has(category);
      }
      const title = category.text.split(" - ")[0]!;
      if (/^Italian Language; Linguistics/i.test(name)) return /^Italian (?:Language Practice|Linguistics)/i.test(title);
      return name.split(" or ").some(part => key(part) === key(title));
    });
    if (!matches.length) continue;
    matches.forEach(m => used.add(m));
    c.credits = Number(amount[1]);
    c.courses = [...new Set(matches.flatMap(m => m.courses))];
    c.req = choice(c.credits, c.courses);
  }
}

// The department lists qualifying courses in a program note. Other
// offerings announced separately still need the student's confirmation.
function relatedCourses(clauses: ProgramClause[], notes: ProgramClause[]) {
  for (const note of notes) {
    const list = note.text.match(/^The following ([A-Z]{3}) courses count as ([A-Z]{3})-related:/);
    if (!list || !note.courses.length) continue;
    for (const c of clauses) {
      const related = c.text.match(/^([\d.]+) additional credits? of ([A-Z]{3}) courses or (.+-related courses in .+) \(([A-Z]{3})\)$/);
      if (!related || related[2] !== list[2] || related[4] !== list[1]) continue;
      const req = choice(Number(related[1]), note.courses);
      req.from.push({ kind: "pool", credits: null, subject: list[2]!, description: list[2] + " courses" });
      req.from.push({ kind: "text", text: "Other " + related[3] });
      c.req = req;
      c.credits = req.credits;
      c.courses = [...note.courses];
    }
  }
}

// A single subject pool can implement a first-year cap by reserving the
// balance for 200+ courses. Prefer courses meeting the senior minimum too.
function constrainSinglePool(clauses: ProgramClause[], notes: ProgramClause[], total: number | null) {
  const only = clauses.filter(c => c.credits !== null);
  const pool = only[0]?.req;
  if (only.length !== 1 || pool?.kind !== "pool" || !pool.subject || !pool.credits || pool.credits !== total) return;
  const cap = [...clauses, ...notes].find(c => c.req?.kind === "text" &&
    /(?:cannot use more than|no more than|Only) [\d.]+ (?:[A-Z]{3} )?(?:credits?|course) (?:from 100-level|at the 100 level)/i.test(c.text));
  if (!cap || (cap.text.includes("from 100-level") && !cap.text.includes(pool.subject))) return;
  const max = Number(cap.text.match(/\d+(?:\.\d+)?/)?.[0]);
  if (!(max > 0 && max < pool.credits)) return;
  const minimums = [{ level: 200, credits: pool.credits - max }];
  for (const { req } of clauses) {
    if (req?.kind === "coverage" && req.levels?.join() === "300,400") minimums.push({ level: 300, credits: req.credits });
  }
  only[0]!.req = { kind: "chooseCredits", credits: pool.credits, from: [pool], minimums };
  cap.advisory = true;
  cap.req = null;
}

// Reuse only lists identified by the calendar. In particular, "courses
// listed above" is narrower than all courses in those departments.
function linkLists(clauses: ProgramClause[]) {
  const numbered = new Map<string, ProgramClause>();
  for (const [index, c] of clauses.entries()) {
    const previous = clauses[index - 1];
    const additional = c.text.match(/^([\d.]+) additional credits to be selected from the following \((no more than [\d.]+ credit from any one discipline)\)/i);
    if (additional && previous?.req?.kind === "oneOf" && previous.index &&
        c.text.includes("Any course in " + previous.index + "(a) not counted previously")) {
      const req = choice(Number(additional[1]), [...previous.courses, ...c.courses]);
      for (const [description, subject] of c.text.matchAll(/\b([A-Z]{3}) - Any course(?! in)/g)) {
        req.from.push({ kind: "pool", credits: null, subject: subject!, description });
      }
      Object.assign(c, row(c.text, req, req.credits));
      clauses.push(manual(additional[2]!));
    }
    const reference = c.text.match(/^([\d.]+) credits? from the courses in requirement (\d+) or /i);
    const prior = reference && numbered.get(reference[2]!)?.courses;
    if (prior?.length) {
      c.courses = [...new Set([...prior, ...c.courses])];
      c.req = choice(Number(reference![1]), c.courses);
    }
    if (/from the list above or from the following:/i.test(c.text) &&
        previous?.req?.kind === "chooseCredits" && c.req?.kind === "chooseCredits") {
      c.req.from.push(...previous.req.from);
      c.courses = [...new Set([...c.courses, ...previous.courses])];
    }
    const references = c.text.match(/or from courses listed in (#\d+(?:(?:, | or | and )#\d+)*)(?: above|$)/i);
    if (references && c.credits && c.req) {
      // Only earlier rows can supply options. ERSPE1020 also names the
      // current row and includes a subject pool among its earlier lists.
      const lists = [...references[1]!.matchAll(/#(\d+)/g)].flatMap(m => numbered.get(m[1]!) ?? []);
      const codes = lists.flatMap(list => list.courses);
      const pools = lists.flatMap(list => list.req?.kind === "pool" ? [{ ...list.req, credits: null }] : []);
      const pool = c.req.kind === "allOf" ? c.req.items.find(item => item.kind === "pool") : c.req;
      if ((codes.length || pools.length) && (pool?.kind === "pool" || pool?.kind === "chooseCredits")) {
        const req = choice(c.credits, codes);
        req.from.push(...pools);
        req.from.push(...(pool.kind === "pool" ? [{ ...pool, credits: null }] : pool.from));
        c.req = req;
        c.courses = [...new Set([...c.courses, ...codes])];
      }
    }
    if (c.index) numbered.set(c.index, c);

    const above = c.text.match(/^([\d.]+) additional credits? from the ([A-Z]{3}) and ([A-Z]{3}) courses listed above$/);
    if (above && previous && index > 1) {
      const lists = [clauses[index - 2]!, previous];
      if (lists.every((list, i) => list.req?.kind === "chooseCredits" && list.courses.every(code => code.startsWith(above[i + 2]!)))) {
        c.courses = lists.flatMap(list => list.courses);
        c.req = choice(Number(above[1]), c.courses);
      }
    }
    if (/^Electives\s*:/i.test(c.text) && c.courses.length && previous?.req?.kind === "chooseCredits" &&
        /or from the list of electives below$/i.test(previous.text)) {
      const pool = previous.req.from.find(item => item.kind === "pool");
      if (!pool) continue;
      previous.req = choice(previous.req.credits, c.courses);
      previous.req.from.push(pool);
      previous.courses = c.courses;
      clauses[index] = row(c.text);
    }
    // The optional related courses count within the preceding UTM pool.
    const related = c.text.match(/^Up to ([\d.]+) credits? may be taken from the following .+-related courses:/i);
    const base = previous?.text.match(/^([\d.]+) additional UTM ([A-Z]{3}) or ([A-Z]{3}) credits\. At least ([\d.]+) of these credits must be at the 300 level or above, of which at least ([\d.]+) must be at the 400 level/i);
    if (previous && base && related && c.courses.length) {
      const req = choice(Number(base[1]), c.courses);
      req.limit = { credits: Number(related[1]), courses: c.courses };
      req.minimums = [{ level: 300, credits: Number(base[4]) }, { level: 400, credits: Number(base[5]) }];
      for (const subject of [base[2]!, base[3]!]) {
        req.from.push({ kind: "pool", subject, credits: null, between: [`${subject}100H5`, `${subject}499H5`], description: "UTM " + subject });
      }
      previous.req = req;
      previous.credits = req.credits;
      clauses[index] = row(c.text);
    }
  }
}

function perGroup(html: string): string {
  return html.replace(/<li>([\d.]+) credits from the following courses: ([\d.]+) credit must be taken from each group:\s*<ol\b[^>]*>([\s\S]*?)<\/ol>\s*<\/li>/gi,
    (original, total: string, each: string, contents: string) => {
      const groups = [...contents.matchAll(/<li>([^<>:]+):\s*([\s\S]*?)<\/li>/gi)];
      if (!groups.length || groups.length * Number(each) !== Number(total)) return original;
      return groups.map(([, title, list]) => `<li>${title}: ${each} credit from ${list}</li>`).join("");
    });
}

// When the calendar states a subject total and then specifies part of it,
// only the balance goes in the open pool. Do not infer a balance across
// variable-weight choices.
function subjectBalance(clauses: ProgramClause[], total: number | null) {
  if (!total) return;
  const last = clauses.at(-1);
  const rest = last?.text.match(/^Additional ([A-Z]{3}) credits to fulfill ([\d.]+) credits/);
  const grouped = clauses[0]?.text.match(/^At least [\d.]+ ([A-Z]{3}) credits,/);
  const subject = rest?.[1] ?? grouped?.[1];
  if (rest && Number(rest[2]) !== total) return;
  if (!subject || (!rest && !clauses.some(c => /^At least [\d.]+ credits? in Group/.test(c.text)))) return;
  let balance = total;
  for (const c of clauses) {
    if (rest && c === last) continue;
    if (!c.req || c.req.kind === "coverage" || c.req.kind === "text") continue;
    if (c.req.kind === "allOf" && c.req.items.every(i => i.kind === "coverage")) continue;
    if (!c.credits) return;
    balance -= c.credits;
  }
  if (balance <= 0) return;
  const text = rest ? last!.text : `${balance} additional credits in ${subject}`;
  const pool = row(text, { kind: "pool", credits: balance, subject, description: text }, balance);
  if (rest) Object.assign(last!, pool);
  else clauses.push(pool);
}

// A short list of groups can specify both a minimum from each and a
// larger total, leaving the other courses free to come from either list.
function groupBalance(clauses: ProgramClause[], total: number | null) {
  const condition = clauses.find(c => c.req?.kind === "text" && /credit from each of the following two groups/i.test(c.text));
  const groups = clauses.filter(c => /^Group \d+:/.test(c.text) && c.courses.length);
  const amount = condition?.text.match(/([\d.]+) credit from each/i);
  if (!condition || !amount || groups.length !== 2 || !total) return;
  const each = Number(amount[1]);
  const rest = total - groups.length * each;
  if (rest < 0) return;
  for (const c of groups) {
    c.req = choice(each, c.courses);
    c.credits = each;
  }
  Object.assign(condition, row(condition.text));
  if (rest) {
    const req = choice(rest, groups.flatMap(c => c.courses));
    clauses.push(row(`${rest} additional credit${rest === 1 ? "" : "s"} from either group`, req, rest));
  }
}

// A recommended schedule is only an illustration of the distribution
// specified in the opening paragraph and its list of cross-listed options.
function crossListed(clauses: ProgramClause[], options: ProgramClause[]) {
  const intro = clauses[0];
  const match = intro?.text.match(/including (.+) and ([\d.]+) additional credits from ([A-Z]{3}) and\/or cross-listed courses/);
  if (!intro || !match) return;
  const listed = options.find(c => /^Cross-listed courses:/i.test(c.text));
  const limit = options.find(c => /Cross-listed courses may count for up to/i.test(c.text));
  const cap = limit?.text.match(/up to ([\d.]+) credits/i);
  if (!listed || !cap || !limit) {
    Object.assign(intro, manual(intro.text));
    return;
  }
  const core = parseCompletionRequirements(`<p>${match[1]}</p>`).sections[0]?.clauses[0];
  if (!core?.req) {
    Object.assign(intro, manual(intro.text));
    return;
  }
  clauses.push(core);
  const credits = Number(match[2]);
  const subject = match[3]!;
  const req = choice(credits, listed.courses);
  req.from.push({ kind: "pool", subject, credits: null, description: subject });
  req.minimums = [];
  req.limit = { credits: Number(cap[1]), courses: listed.courses };
  for (const c of clauses) {
    const level = c.text.match(/^([\d.]+) (?:credits? )?must be at the (\d00)-level( or above)?/i);
    if (level) {
      req.minimums.push({ credits: Number(level[1]), level: Number(level[2]), exact: !level[3] });
      Object.assign(c, row(c.text));
    } else if (/^At least [\d.]+ credits must be [A-Z]{3} courses/.test(c.text)) {
      Object.assign(c, manual(c.text));
    }
  }
  Object.assign(limit, manual(limit.text));
  clauses.push(row(`${credits} additional credits from ${subject} and/or cross-listed courses`, req, credits));
}

// The directory distinguishes always eligible courses from special topics.
// A topic needs confirmation even when its course code is on the transcript.
function dramaCourses(clauses: ProgramClause[], notes: ProgramClause[]) {
  const directory = notes.find(c => /^Additional [A-Z]{3} courses and the following drama-related courses/.test(c.text));
  if (!directory) return;
  const subject = directory.text.split(" ")[1]!;
  const conditional = new Set([...directory.text.matchAll(/([A-Z]{3}\d{3}[HY]\d) \(when drama[- ]related\)/gi)].map(m => m[1]));
  for (const [index, c] of clauses.entries()) {
    const parts = c.text.match(/^([\d.]+) (?:300\/400 ([A-Z]{3}) credit|([A-Z]{3}) at the 300 level) and ([\d.]+) (?:further [A-Z]{3}|credits?) from the drama-related courses(?:, at least ([\d.]+) at the 300\+ level)?\./);
    if (!parts || (parts[2] ?? parts[3]) !== subject) continue;
    const credits = Number(parts[1]);
    const [core, balance] = c.text.split(" and ");
    const req = choice(Number(parts[4]), directory.courses.filter(code => !conditional.has(code)));
    req.from.push({ kind: "pool", subject, credits: null, description: subject });
    if (parts[5]) req.minimums = [{ level: 300, credits: Number(parts[5]) }];
    if (conditional.size) req.from.push({ kind: "text", text: "When drama-related: " + [...conditional].join(", ") });
    clauses.splice(index, 1, row(core!, {
      kind: "pool", subject, credits, levels: parts[2] ? [300, 400] : [300], description: core!,
    }, credits), { ...row(balance!, req, req.credits), courses: directory.courses });
  }
}

// A directory may describe alternatives within one amount, or an entire
// alternative amount per group. Keep that distinction through allocation.
function groupedChoices(c: ProgramClause): ProgramClause[] {
  writingOptions(c);
  const { text, req } = c;
  // A numbered subtotal can contain its own list beside independent pools.
  for (const part of req?.kind === "allOf" ? req.items : [req]) {
    if (part?.kind === "chooseCredits") bracketedOptions(text, part);
  }
  if (/^One of the following:/i.test(text) && req?.kind === "allOf" &&
      req.items.length > 1 && req.items.every(item => item.kind === "chooseCredits")) {
    return [{ ...row(text, { kind: "oneOf", items: req.items }), index: c.index }];
  }
  const area = text.match(/^([\d.]+) credits? to be chosen from only ONE of the following .+? groups:/i);
  if (area) {
    const items = text.slice(area[0].length).split(/\.\s+(?=[A-Z][a-z])/).map(part => {
      const pick = choice(Number(area[1]), row(part.replace(/\(formerly [^)]+\)/gi, "")).courses);
      for (const [, code, former] of part.matchAll(/(\w{8}) \(formerly (\w{8})\s*\)/g)) {
        pick.from = pick.from.map(item => item.kind === "course" && item.code === code
          ? { kind: "oneOf", items: [item, { kind: "course", code: former! }] } : item);
      }
      return pick;
    });
    if (items.length > 1 && items.every(item => item.from.length)) return [row(text, { kind: "oneOf", items }, Number(area[1]))];
    return [{ ...manual(text), credits: Number(area[1]) }];
  }
  const spread = text.match(/^([\d.]+) credits? chosen from at least 2 of the following \w+ Perspectives:/i);
  if (spread) {
    const groups = text.split(/[\w/]+ Perspective:/).slice(1).map(part => row(part).courses);
    const credits = Number(spread[1]);
    if (groups.length > 1 && credits >= 1 && groups.every(group => group.length)) {
      const pick = (amount: number, codes: string[]) => bracketedOptions(text, choice(amount, codes));
      const items: ProgramReq[] = groups.flatMap(group => [{
        kind: "allOf", items: [pick(0.5, group), pick(0.5, c.courses.filter(code => !group.includes(code))),
          ...(credits > 1 ? [pick(credits - 1, c.courses)] : [])],
      }, {
        kind: "allOf", items: [pick(credits - 0.5, group), pick(0.5, c.courses.filter(code => !group.includes(code)))],
      }]);
      return [row(text, { kind: "oneOf", items }, credits)];
    }
    return [{ ...manual(text), credits }];
  }
  const areas = text.match(/^(?:At least )?([\d.]+) credits at the (\d00)\+level (?:must be chosen )?from (?:at least )?\w+ different (?:geographical|topical) areas below:/i);
  if (areas) {
    const minLevel = Number(areas[2]);
    const pick = choice(Number(areas[1]), c.courses.filter(code => (courseLevel(code) ?? 0) >= minLevel));
    for (const [description, subject] of text.matchAll(/\ball [a-z ]+ \(([A-Z]{3})\) courses/gi)) {
      pick.from.push({ kind: "pool", subject: subject!, minLevel, credits: null, description });
    }
    return [row(text, pick, pick.credits), manual(areas[0].slice(0, -1))];
  }
  return [c];
}

function languageDirectory(clauses: ProgramClause[]) {
  for (const [index, c] of clauses.entries()) {
    const match = c.text.match(/^([\d.]+) language credits from one language discipline, with at least ([\d.]+) credit at the 300\/400 level:/i);
    const directory = clauses[index + 1];
    if (!match || !directory) continue;
    const credits = Number(match[1]);
    const items: ProgramReq[] = directory.text.split(/\b[A-Z][a-z]+:\s*/).slice(1).map(part => ({
      ...choice(credits, row(part).courses), minimums: [{ level: 300, credits: Number(match[2]) }],
    }));
    if (items.length < 2) continue;
    const note = clauses[index + 2];
    if (note && /alternate language option.+approval/i.test(note.text)) items.push({ kind: "text", text: note.text });
    Object.assign(c, row(c.text, { kind: "oneOf", items }, credits), { courses: directory.courses });
    Object.assign(directory, row(directory.text));
  }
}

// One communication course can be a half or a full credit. Each branch
// pairs it with exactly the balance from the other named lists.
function nestedBalance(clauses: ProgramClause[]) {
  const index = clauses.findIndex(c => /One course .+ from the .+ course list \(below\); and Remaining credits to total/i.test(c.text));
  const c = clauses[index];
  if (!c) return;
  const parts = c.text.match(/^(.+?) ([\d.]+) credits, as follows: One course .+? from the (.+?) course list \(below\); and Remaining credits to total .+? from (.+?) course lists \(below\)/i);
  if (!parts) return;
  const directories = clauses.slice(index + 1).filter(d => d.courses.length && d.text.includes(":"));
  const communication = directories.find(d => d.text.startsWith(parts[3]!));
  const key = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
  const others = directories.filter(d => key(parts[4]!).includes(key(d.text.split(":")[0]!)));
  if (!communication || !others.length) return;
  const core = row(parts[1]!).courses.map(code => row(code, { kind: "course", code }, courseCreditWeight(code)));
  const credits = Number(parts[2]);
  const options = others.flatMap(d => d.courses);
  const items: ProgramReq[] = [0.5, 1].flatMap(weight => {
    const courses = communication.courses.filter(code => courseCreditWeight(code) === weight);
    return courses.length ? [{
      kind: "allOf" as const, items: [choice(weight, courses), choice(credits - weight, options)],
    }] : [];
  });
  const condition = communication.text.split("**")[1]?.trim();
  const balance = row(c.text.slice(parts[1]!.length).trim(), { kind: "oneOf", items }, credits);
  balance.courses = [...new Set([...communication.courses, ...options])];
  for (const d of [communication, ...others]) Object.assign(d, row(d.text));
  clauses.splice(index, 1, ...core, balance);
  if (condition) clauses.push(manual(condition));
}

function remainingChoices(clauses: ProgramClause[], total: number | null) {
  if (!total) return;
  const remaining = clauses.find(c => /^The remaining credits can be chosen from the following list:/i.test(c.text));
  if (remaining) {
    const rest = total - clauses.reduce((sum, c) => sum + (c === remaining ? 0 : c.credits ?? 0), 0);
    if (rest > 0 && remaining.courses.length) {
      const req = choice(rest, remaining.courses);
      const other = remaining.text.match(/or other suitable .+/i);
      if (other) req.from.push({ kind: "text", text: other[0] });
      Object.assign(remaining, row(remaining.text, req, rest));
    }
  }
  const ranges = clauses.filter(c => /^0\.5 or 1\.0 (?:remaining )?credits/i.test(c.text));
  if (ranges.length === 2 && total - clauses.reduce((sum, c) => sum + (ranges.includes(c) ? 0 : c.credits ?? 0), 0) === 1) {
    for (const c of ranges) {
      if (c.req?.kind === "chooseCredits") c.credits = c.req.credits = 0.5;
    }
  }
}

export function requirementLists(html: string) {
  const flat = nestedRequirements(html);
  return perGroup(independentLists(yearHeadings(flat)));
}

export function resolveLists(completion: ProgramCompletion, notes: ProgramClause[]) {
  for (const section of completion.sections) {
    section.clauses = section.clauses.flatMap(groupedChoices);
    nestedBalance(section.clauses);
    languageDirectory(section.clauses);
    dramaCourses(section.clauses, notes);
    linkLists(section.clauses);
  }
  const opening = completion.sections[0]?.clauses;
  if (opening) {
    groupBalance(opening, completion.totalCredits);
    subjectBalance(opening, completion.totalCredits);
    crossListed(opening, completion.sections.flatMap(s => s.clauses));
  }
  const clauses = completion.sections.flatMap(s => s.clauses);
  remainingChoices(clauses, completion.totalCredits);
  resolveCategories(clauses, notes);
  relatedCourses(clauses, notes);
  constrainSinglePool(clauses, notes, completion.totalCredits);
}
