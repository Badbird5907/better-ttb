import type { RequisiteKind } from "./ast";
import { CODE, CODE_LIST } from "./codes";
import { matchGradePrefix, PERMISSION, protectProse, startsRule } from "./patterns";
import { htmlToLines, LIST_END } from "./text";

/**
 * Splits a requirement into statements and says what each one does, so advice,
 * exceptions and rules for one group of students are not read as courses that
 * everyone needs.
 */

export type Statement =
  /** The text says there is no requirement. */
  | { kind: "none" }
  /** A rule everyone needs. `text` still has to be parsed. */
  | { kind: "rule"; text: string }
  /** A complete rule for the students named in `label`. */
  | { kind: "branch"; label: string; text: string }
  /** A complete rule for everyone else, after the one for a named group. */
  | { kind: "otherwise"; text: string }
  /** An extra rule that only applies to `audience`. */
  | { kind: "onlyFor"; audience: string; text: string }
  /** A course that may be taken alongside instead of beforehand. */
  | { kind: "alongside"; code: string; text: string }
  /** A course that triggers an additional concurrent enrolment requirement. */
  | { kind: "concurrent"; code: string; text: string }
  /** A replacement for one course, available only to the named students. */
  | { kind: "substitute"; code: string; text: string; audience: string; minimum: string }
  /** Minimum grades for courses the rule already names. */
  | { kind: "grades"; text: string }
  /** Something everyone needs that the app cannot check. */
  | { kind: "condition"; text: string }
  /** Another way in that the app cannot check. */
  | { kind: "alternative"; text: string; courses?: string }
  /** `code` is not needed after any of `after`, or not accepted at all. */
  | { kind: "dropped"; code: string; after: string[]; text: string }
  | { kind: "note"; text: string };

const COURSES = new RegExp(CODE, "g");
const HAS_COURSE = new RegExp(CODE);

export const NO_REQUIREMENT =
  /^(?:none|n\/?a|no (?:pre|co)-?requisites?|this course has no (?:pre|co)-?requisites|open to all students)\s*(?:[.;,]\s*|$)/i;
const HEADING = /^\W*(?:additional )?(?:pre-?requisites?|co-?requisites?)\s*:\s*/i;
const NOTE = /^\W*notes?\b(?:\s*:|\s+that\b)/i;
export const NOTE_TO_END = /(^|\W)(notes?\s*:.*)$/i;

// "Prerequisite for Faculty of Applied Science and Engineering students:",
// "For Specialist:", "RC students:", "For FASE students,", "For Physics
// Internships (", "If enrolled in an Italian program:"
const AUDIENCE_LABEL = new RegExp(
  "^((?:(?:pre-?requisites?|co-?requisites?)\\s+)?for\\s+(?:students\\s+in\\s+[^:;.()]{3,80}(?=:)|" +
    "[^:;.()]{0,60}?\\b(?:students|majors?|specialists?|internships?)(?:/(?:majors?|specialists?))*)" +
    "|if\\s+enrolled\\s+in\\s+[^:;.()]{3,60}(?=:)" +
    "|(?:[A-Z&]{2,5}|(?:Faculty of )?(?:Applied Science (?:and|&) )?Engineering|Arts (?:and|&) Science)\\s+students(?=:))" +
    `\\s*(?::\\s*|,\\s*(?=${CODE}|recommended)|\\s(?=${CODE})|(?=[(\\[]))`,
  "i",
);
// "Rotman Commerce: RSM332H1; Actuarial Science: ACT349H1". A name on its own
// could be any heading, so this only counts when there are two.
const NAMED_LABEL = new RegExp(`^([A-Z][a-z]+(?:\\s+[A-Z][a-z]+)+):\\s*(?=${CODE}|[(\\[])`);

// "Students in the Composition option must also have completed ..."
const AUDIENCE_MUST = new RegExp(
  "^\\W*((?:[A-Z][\\w&]*\\s+)*students\\s+(?:(?:enrolled\\s+)?in|seeking)\\s+[^.;]+?|(?:[A-Z][\\w&]*\\s+)+students)" +
    "\\s+must\\s+(?:also\\s+)?(?:have\\s*:|have\\s+completed|complete|be\\s+enrolled\\s+in)\\s+(.+)$",
  "i",
);
const REQUIRED_FOR_AUDIENCE =
  /^(.+?)\s+(?:(?:is|are)\s+)?required\s+for\s+(students\b[^,;.]*)/i;
const EVERYONE_MUST =
  /^students\s+(?:are\s+(?:also\s+)?required\s+to|must(?:\s+also)?)\s+(?:complete|have\s+completed)\s+/i;

// "Approval to register for the thesis course (MIE498H1 or MIE498Y1) must be
// obtained ..." names the course it is about.
const APPROVAL_NEEDED = /^(?:approval|permission)\b.*\bmust\s+be\s+obtained\b/i;

const RETIRED = new RegExp(`^\\W*(${CODE})\\s+will\\s+no\\s+longer\\s+be\\s+accepted\\b`, "i");
const EXEMPT = new RegExp(
  `^\\W*students\\s+who\\s+have\\s+completed\\s+(.+?)\\s+do\\s+not\\s+(?:require|need)\\s+(${CODE})`,
  "i",
);

const ANOTHER_WAY_IN =
  /\bmay\s+also\s+fulfil|\bwill\s+be\s+permitted\s+to\s+enrol|\bmay\s+be\s+(?:accepted|acceptable|granted)\b|\bis\s+acceptable\s+with\b|\bconsideration\s+may\s+be\s+given\b|\bwithout\s+these\s+prerequisites\s+may\s+enrol\b|\balso\s+open\s+to\b|\bdo\s+not\s+meet\s+the\s+prerequisites?,?\s+(?:must\b|a\s+placement\b)/i;
const ADVICE =
  /\b(?:encouraged|advised|recommended|preferabl[ey]|useful|helpful|beneficial|asset|please|consult|contact|should|see|visit|priority|preference|deadlines?|typically|possible|petition|waiver|email|skills|will\s+be\s+noted|may\s+(?:be\s+required|be\s+taken|want)|(?:do(?:es)?\s+)?not\s+(?:required|apply|provide)|for\s+the\s+first\s+time)\b|^\W*(?:beginning\b.*\d{4}|in\s+some\s+years|prerequisites\s+must\s+be\s+met|students\s+who\s+have\s+(?:already\s+)?completed)\b/i;
const CONDITION =
  /\b(?:must|required?|requires|need(?:s|ed)?|permission|approval|consent|restricted|only|limited\s+to|minimum|at\s+least|application|invitation|never|commitment|mandatory|acceptance|cannot)\b/i;

// "Further prerequisites vary from year to year, consult the department.",
// "Students are required to take a diagnostic test", "Students are advised that
// they must obtain consent" and "need to email the Department as well in order
// to enrol" are more than advice.
const MORE_REQUIRED =
  /^(?:(?:further|possible\s+additional)\s+(?:[\w-]+\s+)?prerequisites|students\s+are\s+required\s+to)\b|\b(?:must|needs?\s+to)\s+(?:obtain|receive)\b|\bneeds?\s+to\b.*\bin\s+order\s+to\s+enrol\b/i;

const PROHIBITION = /\bnot permitted to (?:take|enrol|register)\b/i;
const CONDITIONAL_REQUIREMENT = /^in some years\b.*\bwill be required\b/i;

const OR_START = /^or\b\s*/i;

/** A verb after the courses means the sentence talks about them, not lists them. */
const TALKS_ABOUT = /\b(?:may|can|will|would|should|do|does|must|is|are)\b/i;

export function talksAboutCourses(text: string): boolean {
  return TALKS_ABOUT.test(text.replace(/\([^()]*\)/g, ""));
}

const RECOMMENDED_BEFORE = new RegExp(
  `^it is (?:(?:highly|strongly) )?recommended that students (?:complete|take) (${CODE_LIST}) (?:prior to enrolment in|before taking) this course\\.?$`,
  "i",
);
const RECOMMENDED_PREPARATION = new RegExp(
  `^(${CODE_LIST}) (?:are|is) recommended as preparation(?: or taken concurrently)?\\.?$`,
  "i",
);

/** Advice may be the entire recommended preparation, but never a mandatory rule. */
function standaloneAdvice(line: string, kind: RequisiteKind | undefined): Statement[] | null {
  if (kind === "recprep") {
    const note: Statement = { kind: "note", text: line };
    const conditional = line.match(new RegExp(
      `^(If (?:using|students use) ${CODE} to (?:meet|satisfy) (?:the )?(?:pre|co)requisites?), (?:enrolling and )?completing (${CODE}) as well is (?:strongly )?recommended\\.?$`, "i",
    ));
    if (conditional) return [{ kind: "onlyFor", audience: conditional[1]!, text: conditional[2]! }, note];
    const course = line.match(new RegExp(`^(${CODE_LIST}) (?:- |The )[A-Z][a-zA-Z &:-]+\\.?$`)) ??
      line.match(new RegExp(`^(${CODE}) (?:is a recommended complement to|provides useful background for work in) ${CODE}\\b`)) ??
      line.match(new RegExp(`^Students are encouraged to take (${CODE_LIST}) concurrently or prior to undertaking this course\\.?$`, "i"));
    if (course) return [{ kind: "rule", text: course[1]! }, note];
    const helpful = line.match(/^(.+? credits? .+)[,;] (.+ would be (?:particularly useful|ideal))\.?$/i);
    if (helpful && startsRule(helpful[1]!)) return [{ kind: "rule", text: helpful[1]! }, note];
  }
  const advice = line.replace(/^open to all students, but the completion of /i, "The completion of ");
  const courses = advice.replace(/ \([A-Z][a-zA-Z ]+: [a-zA-Z ]+\)(?= before taking this course)/, "").match(RECOMMENDED_BEFORE)?.[1] ?? advice.match(RECOMMENDED_PREPARATION)?.[1] ??
    advice.match(/^the completion of ([^.;]+) (?:is|are) recommended but not required\.?$/i)?.[1];
  if (!courses || !HAS_COURSE.test(courses) || !startsRule(courses)) return null;
  const note: Statement = { kind: "note", text: advice };
  return kind === "prereq" || kind === "coreq" ? [note] : [{ kind: "rule", text: courses }, note];
}

/** A campus-specific exception still requires the courses printed in the note. */
function campusAlternative(sentence: string): Statement | null {
  const route = sentence.match(/^(UTM|UTSC|UTSG) students who have completed (.+) will be permitted to enroll?\b/i);
  if (!route) return null;
  const courses = route[2]!.replace(new RegExp(` \\(exclusion to ${CODE}\\)`, "gi"), "");
  if (!new RegExp(`^${CODE}(?: (?:and|&) ${CODE})+$`).test(courses)) return null;
  return { kind: "alternative", courses, text: `Only for ${route[1]} students` };
}

export function readStatements(lines: readonly string[], source?: RequisiteKind): Statement[] {
  const advice = lines.length === 1 && standaloneAdvice(lines[0]!, source);
  if (advice) return advice;

  const kind = source ?? "prereq";
  const statements: Statement[] = [];

  for (const line of joinContinuedLines(lines)) {
    const { text, remarks } = liftRemarks(line, kind);
    const note = text.match(NOTE_TO_END);
    const rules = note ? text.slice(0, note.index! + note[1]!.length) : text;

    // "Of these 1.5 credits" narrows the preceding pool, not the whole transcript.
    const nested = rules.replace(/(\b(\d+\.\d+) credits from courses that count towards? [a-z ,()]+ programs of study)\. Of these \2 credits, (?=at least )/i,
      "$1, including ");
    for (const sentence of splitSentences(nested)) {
      for (const part of splitAudiences(sentence)) {
        statements.push(...classify(part, kind, statements.length === 0));
      }
    }

    if (!text) statements.push(...NOTHING_REQUIRED);
    for (const remark of remarks) {
      statements.push({ kind: "note", text: remark });
      statements.push(...noteRules(remark, kind));
    }
    if (note) {
      statements.push({ kind: "note", text: note[2]!.replace(/\.\s*$/, "") });
      for (const sentence of splitSentences(note[2]!)) {
        statements.push(...noteRules(sentence, kind));
      }
    }
  }

  const branches = statements.filter((statement) => statement.kind === "branch");
  return branches.length === 1 && !AUDIENCE_LABEL.test(`${branches[0]!.label}:`)
    ? statements.map((statement) =>
        statement.kind === "branch" ? { kind: "rule", text: `${statement.label}: ${statement.text}` } : statement,
      )
    : statements;
}

/** Keep the original remark as well as any rule it states. */
function noteRules(raw: string, kind: RequisiteKind): Statement[] {
  const text = raw.replace(NOTE, "").trim();
  const campus = campusAlternative(text);
  if (campus) return [campus];
  const changes = courseNotes(text);
  if (changes.length) return changes;
  if (ANOTHER_WAY_IN.test(text)) return [{ kind: "alternative", text }];
  if (matchGradePrefix(text)) return [{ kind: "grades", text }];
  if (
    AUDIENCE_LABEL.test(text) || EVERYONE_MUST.test(text) || OR_START.test(text) ||
    REQUIRED_LIST.test(text) || HEADING.test(text) || (/^(?:successful )?completion of /i.test(text) && startsRule(text))
  ) {
    return classify(text, kind, false);
  }
  if (mandatory(text)) return [{ kind: "condition", text }];
  return [];
}

const REQUIRED_LIST = new RegExp(`^(${CODE_LIST}) (?:is|are) (?:also )?required\\.?$`, "i");
const ACADEMIC_STATUS = /\b(?:[ac]?gpa|grade point average|standing|(?:final|fourth|third|second|[2-4](?:nd|rd|th))[- ]year)\b/i;

function mandatory(text: string): boolean {
  if (/\b(?:recommended|encouraged|not (?:required|needed)|may (?:apply|submit)|waiver request|petition)\b/i.test(text)) return false;
  return PERMISSION.test(text) || ACADEMIC_STATUS.test(text) ||
    /^(?:enroll?ment in|registration in|admission to|completion of|a portfolio|an application|an audition)\b/i.test(text) ||
    /\b(?:must (?:(?:also|first) )?(?:obtain|have|be|submit|complete|pass|enroll?|register|provide)|(?:is|are) (?:also )?required|restricted to|mandatory|minimum (?:grade|mark))\b/i.test(text);
}

/** A corequisite paragraph can explicitly waive another faculty's prerequisites. */
export function prerequisiteExemptions(corequisites: string): Extract<Statement, { kind: "alternative" }>[] {
  return htmlToLines(corequisites)
    .flatMap(splitSentences)
    .filter((text) => /\bpre-?requisite(?:s| requirements) do not apply to\b/i.test(text))
    .map((text) => ({ kind: "alternative", text }));
}

const REQUIRED_WITHOUT = new RegExp(
  `^students (?:that|who) (?:did not take|have not completed) (${CODE}(?: (?:&|and) ${CODE})*) (?:would be required to|must) (.+)$`,
  "i",
);
const ALONGSIDE = new RegExp(
  `^(${CODE}) (?:\\s*\\(or equivalent\\) )?(?:(?:can|may) be )?taken (?:concurrently(?: or previously)?|as a co-?requisite)\\.?$`,
  "i",
);
const MAY_TAKE = new RegExp(`^students may take (${CODE}) alongside this course\\b`, "i");
const CONCURRENT = new RegExp(
  `^students who have completed (${CODE}) must enroll? in (.+?) concurrently with (?:${CODE}|this course)(?:,? if they have not already completed\\b|\\.?$)`,
  "i",
);
const SUBSTITUTIONS = /^(students enrolled in [\w -]+) who have completed (at least [\d.]+ credits?) may substitute (.+)$/i;
const REPLACEMENT = new RegExp(`^(.+?) for (${CODE})(?: and |\\.?$)`, "i");

/** Read conditions that modify a named course while leaving the original note visible. */
function courseNotes(sentence: string): Statement[] {
  const without = sentence.match(REQUIRED_WITHOUT);
  if (without) {
    // The named courses waive this condition, not the preparation itself.
    return [{ kind: "rule", text: `(${without[1]}) or ${protectProse(without[2]!)}` }];
  }

  const alongside = sentence.match(ALONGSIDE) ?? sentence.match(MAY_TAKE);
  if (alongside) return [{ kind: "alongside", code: alongside[1]!, text: sentence }];

  const concurrent = sentence.match(CONCURRENT);
  if (concurrent && isPlainList(concurrent[2]!)) {
    return [{ kind: "concurrent", code: concurrent[1]!, text: concurrent[2]! }];
  }

  const substitutions = sentence.match(SUBSTITUTIONS);
  if (!substitutions) return [];
  const result: Statement[] = [];
  for (let rest = substitutions[3]!; rest; ) {
    const match = rest.match(REPLACEMENT);
    if (!match || !isPlainList(match[1]!)) return [];
    result.push({
      kind: "substitute",
      code: match[2]!,
      text: match[1]!,
      audience: substitutions[1]!,
      minimum: substitutions[2]!,
    });
    rest = rest.slice(match[0].length);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Splitting
// ---------------------------------------------------------------------------

/**
 * Puts a list back with the line that introduces it. A line starting with "or"
 * also belongs to the one before, unless that is only for a group of students.
 */
function joinContinuedLines(lines: readonly string[]): string[] {
  const joined: string[] = [];
  let inList = false;

  for (const line of lines) {
    if (line === LIST_END) {
      inList = false;
      continue;
    }
    const previous = joined.at(-1);
    const introduced = previous !== undefined && /(?::|\bfrom)$/i.test(previous);
    const continues = previous !== undefined && OR_START.test(line) && !AUDIENCE_LABEL.test(previous);

    if (introduced || continues) {
      joined[joined.length - 1] = `${previous} ${line}`;
    } else if (inList && !AUDIENCE_LABEL.test(line)) {
      joined[joined.length - 1] = `${previous}; ${line}`;
    } else {
      joined.push(line);
    }
    inList = introduced || (inList && !AUDIENCE_LABEL.test(line));
  }

  return joined;
}

const ABBREVIATION = /\b(?:e\.g|i\.e|dr|prof|vs|no|st|incl|approx|min|etc|u\.s)$/i;
const NEXT_SENTENCE = /^\.\s+(?:[A-Z*([]|\d+\.\d credits?\b)/;

/** Sentences outside brackets. Only a capital or bracket starts a new one. */
export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth -= 1;
    else if (
      ch === "." &&
      depth === 0 &&
      NEXT_SENTENCE.test(text.slice(i, i + 16)) &&
      !ABBREVIATION.test(text.slice(0, i))
    ) {
      sentences.push(text.slice(start, i + 1).trim());
      start = i + 1;
    }
  }

  sentences.push(text.slice(start).trim());
  return sentences.filter((sentence) => /[a-z0-9]/i.test(sentence));
}

/** Starts a new part where the text turns to another group of students. */
function splitAudiences(sentence: string): string[] {
  const parts: string[] = [];
  let start = 0;

  for (const gap of sentence.matchAll(/([;,)\]\w])\s+(?:and\s+)?(?=[A-Zf]|students\b)/g)) {
    const before = sentence.slice(start, gap.index + 1);
    // An audience name can itself end in a shorter heading ("Engineering students").
    if (before.length < (sentence.slice(start).match(AUDIENCE_LABEL)?.[0].length ?? 0)) continue;
    const rest = sentence.slice(gap.index + gap[0].length);
    const mark = gap[1]!;
    const turns =
      (AUDIENCE_LABEL.test(rest) && !/(?:\bfor|requisites?)$/i.test(before)) ||
      (mark === ";" && NAMED_LABEL.test(rest) && NAMED_LABEL.test(sentence)) ||
      (/[;,]/.test(mark) && AUDIENCE_MUST.test(rest));
    if (!turns) continue;
    parts.push(before.replace(/[;,]$/, "").trim());
    start = gap.index + gap[0].length;
  }

  parts.push(sentence.slice(start).trim());
  return parts;
}

// ---------------------------------------------------------------------------
// Bracketed remarks
// ---------------------------------------------------------------------------

const RECOMMENDED_WORD = /^(?:(?:strongly|highly)\s+)?recommended\b/i;
const REMARK = new RegExp(
  "^(?:notes?\\s*:|students\\s+must\\b|only\\b.*\\baccepted\\b|exceptions?\\s+for\\b" +
    `|(?:${CODE}\\s+)?(?:can|may)\\s+be\\s+taken\\b|taken\\s+concurrently\\b)`,
  "i",
);

/** Takes remarks in brackets out of the list they interrupt. */
function liftRemarks(line: string, kind: RequisiteKind): { text: string; remarks: string[] } {
  const remarks: string[] = [];
  let text = line;

  for (const { group, body } of bracketGroups(line)) {
    const isRemark = REMARK.test(body);
    const onlyRecommended = !isRemark && kind !== "recprep" && /\brecommended\b/i.test(body);
    if (!isRemark && !onlyRecommended) continue;

    // "BCH242Y1 (Note: BCH210H1 may be acceptable with permission)" names
    // another option for the course beside it.
    if (/^exceptions? for .+ may be made\b/i.test(body)) {
      text = text.replace(group, `or ${protectProse(body)}`);
      continue;
    }
    if (ANOTHER_WAY_IN.test(body)) {
      text = text.replace(group, `/ ${protectProse(body.replace(NOTE, "").trim())}`);
      continue;
    }

    const course = line.slice(0, line.indexOf(group)).match(new RegExp(`(${CODE})\\s*$`));
    const aboutCourse = RECOMMENDED_WORD.test(body) || !HAS_COURSE.test(body);
    remarks.push(course && aboutCourse ? `${course[1]} ${body}` : body);
    // "BCH370H1 (recommended)" is advice as a whole, but one recommended option
    // in a list still counts, and so does a course that is "(strongly
    // recommended in the Fall term)", which only says when to take it.
    const isAdvice = onlyRecommended && body.replace(RECOMMENDED_WORD, "") === "";
    if (isAdvice && course && text.replace(/\.$/, "").trim() === `${course[1]} ${group}`) {
      return { text: "", remarks };
    }
    text = text.replace(group, "");
  }

  return { text: text.replace(/\s+/g, " ").trim(), remarks };
}

/** Innermost brackets, plus remarks. One that never closes runs to the end. */
function bracketGroups(text: string): Array<{ group: string; body: string }> {
  const groups: Array<{ group: string; body: string }> = [];

  for (const open of text.matchAll(/[([]/g)) {
    let depth = 0;
    let end = open.index;
    for (; end < text.length; end += 1) {
      if (/[([]/.test(text[end]!)) depth += 1;
      else if (/[)\]]/.test(text[end]!)) depth -= 1;
      if (depth === 0) break;
    }
    const body = text.slice(open.index + 1, end).trim();
    if (REMARK.test(body) || (end < text.length && !/[([]/.test(body))) {
      groups.push({ group: text.slice(open.index, end + 1), body });
    }
  }

  return groups;
}

// ---------------------------------------------------------------------------
// Meaning
// ---------------------------------------------------------------------------

const NOTHING_REQUIRED: Statement[] = [{ kind: "none" }];

function classify(raw: string, kind: RequisiteKind, isFirst: boolean): Statement[] {
  const heading = raw.replace(HEADING, "").trim();
  const text = kind === "recprep" ? withoutRecommendedWord(heading) : heading;

  if (/^priority enrol+ment will be given to\b/i.test(text) || /\bneed to email\b.*in order to enrol\b/i.test(text)) {
    return [{ kind: "note", text }];
  }
  const standing = text.match(/^(Available to students in their \w+ year of study) \(who have completed (.+ credits)\)/i);
  if (standing) return [{ kind: "rule", text: standing[2]! }, { kind: "condition", text: standing[1]! }];
  const purpose = text.match(/^(.+ credits? .+ level),? to be eligible for \d00-level [\w ]+\.?$/i);
  if (purpose) return [{ kind: "rule", text: purpose[1]! }, { kind: "note", text }];
  const native = text.match(new RegExp(`^(.+?), (${CODE_LIST}) for (non-native speakers of [a-z ]+); (.+)$`, "i"));
  if (native) return [
    { kind: "condition", text: native[1]! }, { kind: "onlyFor", audience: native[3]!, text: native[2]! },
    { kind: "condition", text: native[4]! },
  ];
  if (NO_REQUIREMENT.test(text)) {
    // "Open to all students, but the completion of EDS100H5 is recommended"
    const rest = text.replace(NO_REQUIREMENT, "").trim().replace(/^but\s+([a-z])/i, (_but, first: string) => first.toUpperCase());
    return [...NOTHING_REQUIRED, ...(rest ? classify(rest, kind, false) : [])];
  }
  if (NOTE.test(text)) return [{ kind: "note", text: text.replace(/^\W+/, "") }];
  const referral = text.match(/^(.+?);\s*(please refer to the [\w -]+ website for more details\.?)$/i);
  if (referral) return [...classify(referral[1]!, kind, isFirst), { kind: "note", text: referral[2]! }];
  if (PERMISSION.test(text) && / (?:is )?not required\.?$/i.test(text)) return [{ kind: "note", text }];

  const label = text.match(AUDIENCE_LABEL) ?? (RECOMMENDED_LEAD.test(text) ? null : text.match(NAMED_LABEL));
  if (label) {
    const rule = text.slice(label[0].length).trim();
    return [{ kind: "branch", label: label[1]!.trim(), text: kind === "recprep" ? withoutRecommendedWord(rule) : rule }];
  }

  const required = text.match(REQUIRED_LIST);
  if (required) return [{ kind: "rule", text: required[1]! }];
  const changes = isFirst ? [] : courseNotes(text);
  if (changes.length) return [{ kind: "note", text }, ...changes];

  const special = coursesDropped(text) ?? audienceRule(text);
  if (special) return [special];

  if (kind !== "recprep") {
    const { rest, advice } = withoutRecommendations(text);
    if (advice.length > 0) {
      return [
        ...(rest ? classify(rest, kind, isFirst) : NOTHING_REQUIRED),
        ...advice.map((note): Statement => ({ kind: "note", text: note })),
      ];
    }
  }

  // Lines that start with "or" were joined to the one before, except after a group's own rule.
  if (OR_START.test(text)) return [{ kind: "otherwise", text: text.replace(OR_START, "") }];

  // The first statement is the rule itself, unless it is one sentence of prose.
  if (APPROVAL_NEEDED.test(text) || (isFirst && isPlainSentence(text, kind))) return [{ kind: "condition", text }];
  if (isFirst) return [{ kind: "rule", text: text.replace(/(?<!\bnot)\s+(?:(?:is|are)\s+)?required\.?$/i, "") }];
  if (matchGradePrefix(text)) return [{ kind: "grades", text }];
  if (ANOTHER_WAY_IN.test(text)) return [{ kind: "alternative", text }];

  const rule = text.replace(EVERYONE_MUST, "");
  if (startsRule(rule) && !talksAboutCourses(rule)) {
    return [{ kind: "rule", text: rule }];
  }
  if (MORE_REQUIRED.test(text) || PROHIBITION.test(text) || CONDITIONAL_REQUIREMENT.test(text)) {
    return [{ kind: "condition", text }];
  }
  if (ADVICE.test(text)) return [{ kind: "note", text }];
  return [{ kind: mandatory(text) || CONDITION.test(text) ? "condition" : "note", text }];
}

/** "Students must be in the final year of the Major in Ethics, Society, and Law." */
function isPlainSentence(text: string, kind: RequisiteKind): boolean {
  if (kind === "recprep" && HAS_COURSE.test(text)) return talksAboutCourses(text);
  return TALKS_ABOUT.test(text) && !HAS_COURSE.test(text) && !/;|\d\s*(?:full )?credits?\b/i.test(text);
}

function coursesDropped(text: string): Statement | null {
  const retired = text.match(RETIRED);
  if (retired) return { kind: "dropped", code: retired[1]!, after: [], text };

  const exempt = text.match(EXEMPT);
  const after = exempt?.[1]!.match(COURSES) ?? [];
  return exempt && after.length > 0 ? { kind: "dropped", code: exempt[2]!, after: [...after], text } : null;
}

function audienceRule(text: string): Statement | null {
  const must = text.match(AUDIENCE_MUST);
  if (must && startsRule(must[2]!)) return { kind: "onlyFor", audience: must[1]!, text: must[2]! };

  const requiredFor = text.match(REQUIRED_FOR_AUDIENCE);
  return requiredFor && startsRule(requiredFor[1]!)
    ? { kind: "onlyFor", audience: requiredFor[2]!, text: requiredFor[1]! }
    : null;
}

const RECOMMENDED_LEAD =
  /^(?:(?:strongly|highly)\s+)?recommended(?:\s+(?:pre|co)-?requisites?)?\s*:|^this\s+recommended\b/i;
const RECOMMENDED_TAIL =
  /^(.*?)\s*\b(?:(?:is|are)\s+)?(?:(?:strongly|highly)\s+)?recommended\b,?(?:\s+but\b.*)?\.?$/i;

/**
 * Takes out the parts between semicolons that are only recommended. A closing
 * "recommended" after mixed prose could cover any part of it, so that stays.
 */
function withoutRecommendations(text: string): { rest: string; advice: string[] } {
  const advice: string[] = [];
  const rest = text.split(/;\s*(?![^()[\]]*[)\]])/).filter((part) => {
    const covered = part.match(RECOMMENDED_TAIL)?.[1];
    const isAdvice =
      RECOMMENDED_LEAD.test(part) ||
      (covered !== undefined && (isPlainList(covered) || !/\band\b|,/.test(covered)));
    if (isAdvice) advice.push(part);
    return !isAdvice;
  });
  return { rest: rest.join("; ").trim(), advice };
}

/** In recommended preparation the word itself says nothing more about a list. */
function withoutRecommendedWord(text: string): string {
  const adverb = "(?:(?:strongly|highly)\\s+)?";
  return text
    .replace(/^(?:Preferably|Usually) /i, "")
    .replace(new RegExp(`\\(\\s*${adverb}recommended\\s*\\)`, "gi"), "")
    .replace(
      new RegExp(`^${adverb}recommended(?:\\s+(?:courses|preparation|(?:pre|co)-?requisites?))?(?:\\s*:|\\s+(?:is|are))\\s*`, "i"),
      "",
    )
    .replace(new RegExp(`(${CODE}[\\s)\\]]*)(?:(?:is|are)\\s+)?${adverb}recommended\\s*\\.?$`, "i"), "$1")
    .trim();
}

/** Only courses, brackets and the words that join them. */
function isPlainList(text: string): boolean {
  const words = text.replace(COURSES, "").replace(/\b(?:and|or|equivalents?)\b/gi, "");
  return HAS_COURSE.test(text) && !/[a-z]/i.test(words);
}
