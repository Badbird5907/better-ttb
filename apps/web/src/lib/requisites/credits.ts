import { courseCreditWeight, courseLevel, courseSubject } from "@better-ttb/shared";

import { collectCourseCodes, type CreditsNode, type ReqNode } from "./ast";
import { CODE, CODE_LIST } from "./codes";

/**
 * Reads amounts of credit as the calendar writes them: "1.0 HIS/ PHL credit at
 * the 200+ level", "Any 4.0 credits", "2.5 credits at the B-level or higher in
 * CSC courses". Wording it does not know leaves the amount incomplete, so the
 * rule can fail on its number but is never reported as met.
 */

/** Published credit values. Codes without one count by their H or Y. */
export interface CreditWeights {
  get(code: string): number | undefined;
  /** Absent for a transcript without the timetable. */
  matchesCategory?(code: string, categories: readonly string[]): boolean | "half" | undefined;
}

/** The courses an amount can come from. No limits means any course. */
export interface CreditPool {
  subjects?: string[];
  levels?: number[];
  minLevel?: number;
  /** The first and last code of a printed range, "FREB01H3-FREB84H3". */
  between?: [string, string];
  excludes?: string[];
}

export interface CreditAmount {
  credits: number;
  /** Minimum for each course used to reach the amount. */
  minGrade?: number;
  minAverage?: number;
  /** Average over all matching courses, with no printed credit threshold. */
  overallAverage?: boolean;
  /** "With a B+ grade" does not say whether every course needs the mark. */
  gradeOrAverage?: boolean;
  /** Count courses individually, regardless of their credit weight. */
  countCourses?: boolean;
  /** Arts & Science breadth or UTM distribution, as published for a course. */
  categories?: string[];
  sciences?: boolean;
  /** UTSC uses letter levels, even for pools with no subject. */
  letterLevel?: boolean;
  /** A field such as Engineering has no single subject prefix. */
  openSubjects?: boolean;
  fields?: { names: string[]; codes: string[] };
  /** An open-ended list can prove a match but cannot rule out other courses. */
  examples?: string[];
  exampleEnding?: { subject: string; digit: string };
  /** Set for "no more than 9.0 credits". */
  max?: number;
  pool: CreditPool;
  /** "3.0 additional credits" come on top of what stands beside them. */
  additional: boolean;
  /** False when some of the wording cannot be checked. */
  complete: boolean;
  /** Where the word "credits" ends. */
  unitEnd: number;
  /** How much of the text was read. */
  length: number;
}

const AMOUNT = "\\d{1,2}(?:\\.\\d+)?(?![\\d.%])";
const MAXIMUM =
  "(?:(?:students\\s+)?(?:cannot|must\\s+not)\\s+have\\s+completed\\s+more\\s+than" +
  "|(?:no|not)\\s+more\\s+than|(?:a\\s+)?maximum(?:\\s+of)?|at\\s+most)";
const HEAD = new RegExp(
  "^((?:(?:(?:at\\s+)?least|(?:a\\s+)?(?:combined\\s+)?(?:minimum|total)(?:\\s+of)?|one(?=\\s+\\d\\.)|any|an?|the|another|additional|other|further)\\s+)*)" +
    `(?:(${MAXIMUM})\\s+)?(${AMOUNT})` +
    // "4.0 and not more than 9.0 credits", "15.0-18.0 credits"
    `(?:(?:(?:\\s*credits?)?\\s+and\\s+${MAXIMUM}\\s+|\\s*[-\u2013]\\s*)(${AMOUNT}))?`,
  "i",
);
// "7.5 courses (in any field)" counts full courses. "1.0 at the 300-level" and
// "1.0 in FAH/VCC" leave the unit out.
const UNIT =
  /^\s*(?:(?:credits?(?:\s+equivalents?)?|FCEs?)\b|courses(?=\s+(?:completed|\(in\s+any\s+field\)))|full courses?\b|(?=at\s+the\s+[1-4]00\b|in\s+[a-z]{3}\/[a-z]{3}\b))/i;
/** After "including", "0.5 at the 200-level" and "0.5 of which" need no unit. */
const NESTED_UNIT = /^\s*(?:(?:credits?|FCEs?)\b|of\s+which\b|(?=(?:in|at)\s))/i;

const ADDITIONAL = /\b(?:additional|another|other|further|more)\b/i;
const ADDITIONAL_WORD = /^\s*(?:additional|other|further|more)\b/i;
const PLAIN_WORD = /^\s*(?:full|overall|total)\b/i;
// "5.0 Science credits", "3.0 BR= 1/ 2 credits"
const UNKNOWN_WORD =
  /^\s*(?:BR\s?=?\s?\d(?:\s*\/\s*\d)*|(?!(?:and|or|of|in|from|at|to|with|for|than|per|courses?|years?|hours?|weeks?|days?|terms?)\b)[a-z][a-z-]*(?!\S*\d))(?=\s)/i;

const LINK = new RegExp(
  "^(?:\\s*,(?=\\s*at\\s))?\\s*(?:(?:(?:must|needs?\\s+to|to)\\s+be|is|are|selected|taken|chosen" +
    "|offered\\s+under|in|of|on|from|for|at|within|the|an?|any|either|level|total|additional|other|further)\\s+)*",
);
const LEVEL_JOIN = "\\s*-?\\s*(?:[Ll]evels?\\s*)?(?:,\\s*(?:and|or)?|/|-|\u2013|and\\b|or\\b)\\s*-?\\s*";
const OR_HIGHER = "(?:\\s+or\\s+(?:higher|above|up)\\b)?";
const NUMBER_LEVELS = new RegExp(
  `^[1-9]00\\+?(?:(?:${LEVEL_JOIN}[1-9]00\\+?)*\\s*-?\\s*[Ll]evels?\\b${OR_HIGHER}|(?<=\\+)(?!\\d))`,
);
// UTSC letters: "the A- or B-level", "B-level or higher"
const LETTER_LEVELS = new RegExp(`^[A-D](?:${LEVEL_JOIN}[A-D])*\\s*-?\\s*[Ll]evels?\\b${OR_HIGHER}`);
// "VPSB-level" is B-level in VPS, and "MDS B-level/JOU B-level" is one choice
const SUBJECT_AND_LETTER = /^[A-Z]{3}\s?([A-D])-?\s*[Ll]evel\b(?:\s*\/\s*[A-Z]{3}\s?\1-?\s*[Ll]evel\b)*/;

// These look like subjects but are not. "SSC" is the social science
// distribution at UTM, and AMP is a slip for APM.
const SUBJECT = "(?!(?:SSC|SCI|FCE|[AC]?GPA|CPGA|AMP)\\b)[A-Z]{3,4}(?![A-Za-z0-9-])";
const SUBJECT_ITEM = `(?:${SUBJECT}|\\(${SUBJECT}\\))`;
const SUBJECT_LIST = `${SUBJECT_ITEM}(?:\\s*(?:/|,\\s*(?:and/or\\b|or\\b)?|and/or\\b|or\\b)\\s*${SUBJECT_ITEM})*`;
const SUBJECTS = new RegExp(`^(?:\\(${SUBJECT_LIST}\\)|\\[${SUBJECT_LIST}\\]|${SUBJECT_LIST})`);

// A field name is positive evidence for a prefix, never an exhaustive
// definition. Some departments also accept courses outside their own codes.
const COMMON_FIELDS: Record<string, string> = {
  anthropology: "ANT", "biological sciences": "BIO", biology: "BIO", chemistry: "CHM",
  "computer science": "CSC", economics: "ECO", geography: "GGR", history: "HIS",
  linguistics: "LIN", math: "MAT", mathematics: "MAT", philosophy: "PHL", physics: "PHY",
  "political science": "POL", psychology: "PSY", sociology: "SOC", statistics: "STA",
};
const CAMPUS_FIELDS: Record<string, Record<string, string>> = {
  "1": {
    "art history": "FAH", "canadian studies": "CDN", "caribbean studies": "CAR",
    "diaspora and transnational studies": "DTS", "education and society": "EDS",
    "environmental studies": "ENV", "history and/or philosophy of science": "HPS",
    "jewish studies": "CJS", "near and middle eastern civilization": "NMC",
    "school of the environment": "ENV", "women's studies": "WGS",
  },
  "5": { "art history": "FAH", classics: "CLA", "women's studies": "WGS" },
  "3": {
    "art history": "VPH", "arts management": "VPA", "city studies": "CIT",
    "classical studies": "CLA", "economics for management studies": "MGE",
    "environmental science": "EES", "global asia studies": "GAS", "health studies": "HLT",
    "environmental studies": "EST", management: "MGA",
    "human geography": "GGR", music: "MUZ", psycholinguistics: "PLI", "studio art": "VPS",
    "women's studies": "WST",
  },
};
// A subfield or qualification can limit a pool without proving membership.
const OPEN_FIELDS = [
  "AMP", "engineering", "asian history", "creative writing",
  "physiology", "socio-cultural anthropology", "africa and asia area HIS", "performance",
  "department of arts, culture and media", "anthropology group [A-Z]: [a-z ]+, [a-z ]+, and [a-z ]+",
  "another field that [^.;)\\]]+", "other humanities and social sciences",
];
const FIELD_CODE = new RegExp(`^${SUBJECT}`);
const names = [...Object.keys(COMMON_FIELDS), ...Object.values(CAMPUS_FIELDS).flatMap(Object.keys), ...OPEN_FIELDS];
const FIELD = new RegExp(`^(?:${names.sort((a, b) => b.length - a.length).join("|")})\\b`, "i");
const FIELD_JOIN = /^\s*(?:,\s*(?:(?:and\/or|or)\s+)?|(?:and\/or|or)\s+|\/\s*)/i;
const FIELD_CODES = /^(?:[A-Z][a-z]+ )+\(([A-Z]{3}(?:(?: and | or |\s*\/\s*)[A-Z]{3})+)(?: courses)?\)/;

function fieldSubjects(name: string, campus?: string): string[] {
  if (COMMON_FIELDS[name]) return [COMMON_FIELDS[name]];
  const tables = campus ? [CAMPUS_FIELDS[campus]] : Object.values(CAMPUS_FIELDS);
  return tables.flatMap((table) => table?.[name] ?? []);
}

/** "Anthropology or Psychology or Biology", or a mix of names and codes. */
function readFields(text: string, amount: CreditAmount): number {
  if (amount.pool.subjects) return 0;
  const explicit = text.match(FIELD_CODES);
  if (explicit) {
    amount.pool.subjects = explicit[1]!.match(/[A-Z]{3}/g)!;
    return explicit[0].length;
  }

  let end = 0;
  const fields: string[] = [];
  const codes: string[] = [];
  for (let at = 0; ; ) {
    const rest = text.slice(at);
    const name = rest.match(FIELD)?.[0];
    const item = name ?? rest.match(FIELD_CODE)?.[0];
    if (!item) break;
    if (name) fields.push(name.toLowerCase());
    else codes.push(item);
    end = at + item.length;
    const join = text.slice(end).match(FIELD_JOIN);
    if (!join) break;
    at = end + join[0].length;
  }
  if (!fields.length) return 0;
  // Do not narrow a longer list to the first field we recognize.
  const rest = text.slice(end);
  if (/^,\s*(?:and\/or\s+)?[A-Z][a-z]/.test(rest)) return 0;
  if (!AMOUNT_END.test(rest) && !/^ (?:courses?|credits?|half|at|with|in the appropriate sub-field|\()/i.test(rest)) return 0;
  amount.fields = { names: fields, codes };
  amount.pool.subjects = [...codes, ...fields.flatMap((field) => fieldSubjects(field))];
  amount.openSubjects = true;
  return end;
}

const FILLER = /^(?:course(?:s|\(s\))?(?:\s+codes?)?|credits?)(?![A-Za-z])|^completed\b/;
const ANY_FIELD =
  /^\s*(?:\(\s*in\s+any\s+field\s*\)|in\s+any\s+(?:field|subject|discipline)\b|towards?\s+(?:their|the|a)\s+degree\b)/i;
const WITHOUT = "(?:excluding|except(?:\\s+for)?|other\\s+than|but\\s+not)\\s+";
const EXCLUDED = new RegExp(
  `^\\s*,?\\s*(?:[([]\\s*${WITHOUT}${CODE_LIST}\\s*[)\\]]|${WITHOUT}(?:[([]\\s*${CODE_LIST}\\s*[)\\]]|${CODE_LIST}))`,
  "i",
);

/** "4.0 credits, with 2.0 at the B-level", "with at least 1.5 in philosophy" */
const WITH_AMOUNT = "with(?=\\s+(?:(?:at\\s+least|a\\s+minimum\\s+of)\\s+)?\\d\\.\\d)";
/** Where an amount can end with nothing left unread. */
const AMOUNT_END = new RegExp(`^\\s*(?:$|[.;:,/)\\]]|(?:and|or|plus|including|which|of\\s+which|with\\s+at\\s+least)\\b|${WITH_AMOUNT})`, "i");
/** "in ENG and DRE courses" could mean either subject or some of each. */
const AND_SUBJECT = new RegExp(`^\\s*,?\\s*and\\s+${SUBJECT}`);

/** Introduces what a total has to contain. */
export const INCLUDING = new RegExp(
  "^\\s*,?\\s*(?:including\\b|(?:and\\s+)?which\\s+(?:must\\s+)?includes?\\b|of\\s+which\\b" +
    `|${WITH_AMOUNT}|(?=${AMOUNT}\\s+of\\s+which\\b))\\s*:?\\s*`,
  "i",
);

/** FRED90Y3: "One B-level course in the group FREB01H3-FREB84H3, except FREB17H3 and FREB18H3". */
const COURSE_FROM_RANGE = new RegExp(`^one\\s+(?:[A-D]-level\\s+)?course\\s+in\\s+the\\s+group\\s+(${CODE})\\s*[-\u2013\u2014]\\s*(${CODE})`, "i");

function matchCourseFromRange(text: string): CreditAmount | null {
  const range = text.match(COURSE_FROM_RANGE);
  const credits = range && courseCreditWeight(range[1]!);
  if (!range || !credits) return null;
  const excluded = text.slice(range[0].length).match(EXCLUDED)?.[0] ?? "";
  const length = range[0].length + excluded.length;
  return {
    credits,
    pool: { between: [range[1]!, range[2]!], excludes: excluded.match(new RegExp(CODE, "g")) ?? [] },
    additional: false,
    complete: AMOUNT_END.test(text.slice(length)),
    unitEnd: length,
    length,
  };
}

const WORD_COUNT = /^(?:at least )?(one|two|three|four|six|any|an?)\s+(?:prior )?/i;
const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, six: 6 };
const COURSE_UNIT = /^\s*(?:(?:half|university)[ -])?(?:courses?|credits?)\b/i;

// A course described by content cannot be identified by a code prefix.
// Examples printed after the description are sufficient, never mandatory.
const DESCRIBED_COURSE = new RegExp(
  `^(?:undergraduate [a-z]+ course|course with [a-z ]+ content including ${CODE_LIST}` +
    `|any (\\d00)-level or higher [a-z ]+ course or [a-z ]+ course \\(e\\.g\\.,? ${CODE_LIST}\\))`,
  "i",
);

// A level or count can rule a transcript out even when the group, subject
// matter or list of electives must still be checked by the department.
function describedMinimum(text: string): CreditAmount | null {
  const electives = text.match(/^(?:students taking capstone must have successfully completed )?(\d+) (?:additional )?technical elective courses?\b/i);
  if (electives) {
    const length = electives[0].length;
    return {
      credits: Number(electives[1]), countCourses: true, pool: {}, complete: false,
      additional: ADDITIONAL.test(electives[0]), length, unitEnd: length,
    };
  }

  const group = text.match(/^(?:an additional )?(\d+\.\d+) [a-z ]+ core group (?=\d00)/i);
  const lead = group ?? text.match(/^(?:a |any |other |the required )?(?=\d00)/i);
  if (!lead) return null;
  const pool: CreditPool = {};
  let length = readPool(text.slice(lead[0].length), pool, lead[0].length);
  if (!length) return null;
  const unit = text.slice(length).match(/^ (?:[a-z]+ ){0,2}(?:courses?|coursework)\b/i);
  if (!unit) return null;
  length += unit[0].length;
  const grade = text.slice(length).match(/^ with a minimum grade of A-(?= |[.,;]|$)/i);
  if (grade) length += grade[0].length;
  return {
    credits: group ? Number(group[1]) : 1, countCourses: !group, pool, complete: false,
    additional: !!group && ADDITIONAL.test(group[0]), length, unitEnd: length,
    ...(grade ? { minGrade: 80 } : {}),
  };
}

/** "Two HPS courses", "one other B-level course in Mathematics", "one half course". */
function matchCourseCount(text: string): CreditAmount | null {
  const qualified = text.match(/^the completion of a (\d00)-level quantitative and basic scientific credit\b/i);
  if (qualified) {
    // The level is required, but it cannot establish the content of the credit.
    const length = qualified[0].length;
    return {
      credits: 1, countCourses: true, additional: false, complete: false,
      pool: { levels: [Number(qualified[1])] }, length, unitEnd: length,
    };
  }
  const described = text.match(DESCRIBED_COURSE);
  if (described && AMOUNT_END.test(text.slice(described[0].length))) {
    const length = described[0].length;
    return {
      credits: 1, countCourses: true, additional: false, complete: true, openSubjects: true,
      examples: described[0].match(new RegExp(CODE, "g")) ?? [],
      pool: { subjects: [], ...(described[1] ? { minLevel: Number(described[1]) } : {}) }, length, unitEnd: length,
    };
  }
  const decade = text.match(/^([A-Z]{3}) (\d)0-series ([A-D])-level courses\b/);
  if (decade) {
    const prefix = decade[1]! + decade[3]! + decade[2]!;
    const length = decade[0].length;
    return {
      credits: 1, countCourses: true, additional: false, complete: true,
      pool: { between: [prefix + "0H3", prefix + "9H3"] }, length, unitEnd: length,
    };
  }
  const subfield = text.match(/^(?:[Aa]ny|[Oo]ne) (\d00)\+ ([A-Z]{3}) [A-Z][a-z]+(?:\/[A-Z][a-zA-Z ]+)+ course\b/);
  if (subfield) {
    const length = subfield[0].length;
    return {
      credits: 1, countCourses: true, additional: false, complete: false,
      pool: { subjects: [subfield[2]!], minLevel: Number(subfield[1]) }, length, unitEnd: length,
    };
  }
  const series = text.match(/^([A-Z]{3})([1-4]00)-series\b/);
  if (series) {
    const length = series[0].length;
    return {
      credits: 1,
      countCourses: true,
      additional: false,
      complete: AMOUNT_END.test(text.slice(length)),
      pool: { subjects: [series[1]!], levels: [Number(series[2])] },
      length,
      unitEnd: length,
    };
  }

  const head = text.match(WORD_COUNT);
  if (!head) return null;
  const amount: CreditAmount = {
    credits: WORDS[head[1]!.toLowerCase()] ?? 1,
    additional: false,
    complete: true,
    pool: {},
    length: head[0].length,
    unitEnd: 0,
  };

  if (!readUnit(text, amount, COURSE_UNIT)) return null;
  const prefix = text.slice(0, amount.length);
  // "lecture" limits a course by format. A matching code cannot prove it.
  if (!amount.complete && !/\blecture course\b/i.test(prefix)) return null;
  if (/half[ -]courses?$/i.test(prefix)) amount.credits *= 0.5;
  else if (/courses?$/i.test(prefix) && !/\bfull\b/i.test(prefix)) amount.countCourses = true;
  finishAmount(text, amount);
  const limited = amount.categories || amount.pool.subjects || amount.pool.levels || amount.pool.minLevel;
  return limited && AMOUNT_END.test(text.slice(amount.length)) ? amount : null;
}

const OVERALL_AVERAGE = new RegExp(
  `^(?:[Aa] )?minimum overall average of (B\\+|\\d{2,3}%) in (${SUBJECT_LIST}) courses\\b`,
);

/** Reads the amount of credit at the start of `text`. */
export function matchCredits(text: string, nested = false): CreditAmount | null {
  const fromRange = matchCourseFromRange(text);
  if (fromRange) return fromRange;

  const overall = text.match(OVERALL_AVERAGE);
  if (overall && AMOUNT_END.test(text.slice(overall[0].length))) {
    const length = overall[0].length;
    return {
      credits: 0, overallAverage: true, minAverage: overall[1] === "B+" ? 77 : Number.parseInt(overall[1]!, 10),
      pool: { subjects: overall[2]!.match(/[A-Z]{3,4}/g)! }, additional: false, complete: true, length, unitEnd: length,
    };
  }
  const prefix = text.match(/^(?:minimum |at least )?(\d{2,3})% (over|in) (?=\d+\.\d+ credits?\b|\d+\.\d+ [A-Z]{3} credits?\b)/i);
  if (prefix) {
    const amount = matchCredits(text.slice(prefix[0].length), nested);
    if (!amount) return null;
    if (prefix[2]?.toLowerCase() === "over") amount.minAverage = Number(prefix[1]);
    else if (amount.credits === 0.5) amount.minGrade = Number(prefix[1]);
    else return null;
    amount.length += prefix[0].length;
    amount.unitEnd += prefix[0].length;
    return amount;
  }
  const head = text.match(HEAD);
  if (!head) return matchCourseCount(text) ?? describedMinimum(text);

  const [, lead, maximum, first, second] = head;
  const number = Number(first);
  const max = maximum ? number : second ? Number(second) : undefined;
  const amount: CreditAmount = {
    credits: maximum ? 0 : number,
    ...(max === undefined ? {} : { max }),
    pool: {},
    additional: ADDITIONAL.test(lead!),
    complete: true,
    unitEnd: 0,
    length: head[0].length,
  };
  if (!number || !readUnit(text, amount, nested ? NESTED_UNIT : UNIT)) return describedMinimum(text);
  if (/courses$/i.test(text.slice(0, amount.length)) && /^ completed/i.test(text.slice(amount.length))) amount.countCourses = true;
  finishAmount(text, amount);
  return amount;
}

const COURSE_GRADE = /^ with (?:a )?(?:minimum )?(?:grade|mark) of (?:at least )?(\d{2,3})%(?: or higher)?( in each(?: course)?)?(?=$|[.;,)\]]| and | or )/i;

function finishAmount(text: string, amount: CreditAmount): void {
  amount.unitEnd = amount.length;

  for (let read = readQualifier(text, amount); read > 0; read = readQualifier(text, amount)) {
    amount.length += read;
  }
  if (/[A-D]\s*-?\s*[Ll]evel\b/.test(text.slice(0, amount.length))) amount.letterLevel = true;
  // A mark on a larger amount could be an average unless it says "each".
  const grade = text.slice(amount.length).match(COURSE_GRADE);
  if (grade && (grade[2] || amount.credits === 0.5)) {
    amount.minGrade = Number(grade[1]);
    amount.length += grade[0].length;
  }
  const average = text.slice(amount.length).match(/^ with (?:a combined average of at least (\d{2,3})%|(?:at least )?a B\+ (average|grade))(?=$|[.;,)\]]| and )/i);
  if (average) {
    amount.minAverage = average[1] ? Number(average[1]) : 77;
    if (average[2]?.toLowerCase() === "grade") amount.gradeOrAverage = true;
    amount.length += average[0].length;
  }
  const rest = text.slice(amount.length);
  if (AND_SUBJECT.test(rest)) {
    delete amount.pool.subjects;
    amount.complete = false;
  } else if (!AMOUNT_END.test(rest)) {
    amount.complete = false;
  }
}

const BREADTH = /^(?:combination of courses carrying a )?(?:breadth requirement(?: \(BR\))?(?: category of)? |(?:Humanities\/)?BR\s*=?\s*)[1-5](?:(?:\s*\/\s*| (?:and\/or|or) )(?:BR\s*=?\s*)?[1-5])*\b/i;
const DISTRIBUTION = /^(?:social sciences? (?:and|or) humanities|humanities (?:and|or) social sciences?)\b/i;

/** "1.0 SSc credit", "300 level (SSc)", "in BR=1/ BR=2". */
function readCategories(text: string, amount: CreditAmount): number {
  if (amount.categories) return 0;
  const science = text.match(/^sci(?:ence)?(?=\s+(?:credits?|courses?)\b)/i);
  if (science) {
    amount.categories = ["Sci"];
    return science[0].length;
  }
  const distribution = text.match(/^(?:SSc\b|\(SSc\))/i);
  if (distribution) {
    amount.categories = ["SSc"];
    return distribution[0].length;
  }
  const both = text.match(DISTRIBUTION);
  if (both) {
    amount.categories = ["Hum", "SSc"];
    return both[0].length;
  }
  const breadth = text.match(/^\((?:SOC SCI\/)?BR\s*=\s*[1-5]\)/i) ?? text.match(BREADTH);
  if (!breadth) return 0;
  amount.categories = breadth[0].match(/[1-5]/g)!.map((number) => `BR=${number}`);
  const repeated = text.slice(breadth[0].length).match(/^ or a combination of BR [1-5](?:, (?:and )?BR [1-5])+/i);
  return breadth[0].length + (repeated?.[0].length ?? 0);
}

/** Moves past the unit, reading what stands before it: "2.0 other 300-level HIS credits". */
function readUnit(text: string, amount: CreditAmount, unit: RegExp): boolean {
  for (let unknown = 0; ; ) {
    const rest = text.slice(amount.length);
    const end = rest.match(unit) ?? (unit === UNIT && amount.pool.subjects && /^\d+\.\d+ /.test(text) &&
      rest.match(/^\s+course\b/i));
    if (end) {
      amount.length += end[0].length;
      return true;
    }

    const space = rest.match(/^\s*/)![0].length;
    const category = readCategories(rest.slice(space), amount) || readFields(rest.slice(space), amount);
    if (category) {
      amount.length += space + category;
      continue;
    }
    const additional = rest.match(ADDITIONAL_WORD);
    const known =
      additional?.[0].length ?? rest.match(PLAIN_WORD)?.[0].length ?? readPool(rest.slice(space), amount.pool, space);
    if (additional) amount.additional = true;
    if (known > 0) {
      amount.length += known;
      continue;
    }

    const word = rest.match(UNKNOWN_WORD);
    if (!word || ++unknown > 2) return false;
    amount.complete = false;
    amount.length += word[0].length;
  }
}

const LAB_EXAMPLES = new RegExp(
  '^ in advanced laboratory or research courses in Psychology at the (\\d00 or \\d00) level ' +
    '\\(e\\.g\\., ([A-Z]{3}) courses ending in "(\\d)" at the \\1 level, and (' + CODE + ')\\)',
);

/** Length of the next part after the unit: a level, subjects, exceptions or filler. */
function readQualifier(text: string, amount: CreditAmount): number {
  const rest = text.slice(amount.length);
  const examples = rest.match(LAB_EXAMPLES);
  if (examples) {
    amount.pool.levels = examples[1]!.split(" or ").map(Number);
    amount.pool.subjects = [];
    amount.openSubjects = true;
    amount.exampleEnding = { subject: examples[2]!, digit: examples[3]! };
    amount.examples = [examples[4]!];
    return examples[0].length;
  }
  // A qualification can leave the field open but not erase a printed level.
  const qualification = rest.match(/^ that count towards? the [a-z ,()]+ programs of study\b/i)
    ?? rest.match(/^ in the appropriate sub-field(?: \([a-z ]+\))?/i)
    ?? rest.match(/^ (?:in advanced laboratory or research courses in Psychology|Linguistics(?:\/Literature\/Second Language Learning)?)(?= at the [1-4]00)/i);
  if (qualification) {
    amount.complete = false;
    return qualification[0].length;
  }
  if (amount.pool.subjects && /^, or other /i.test(rest)) {
    const other = rest.slice(", or other ".length).match(DISTRIBUTION);
    if (other) {
      amount.openSubjects = true;
      return ", or other ".length + other[0].length;
    }
  }
  const sciences = rest.match(/^ sciences\b/i);
  if (sciences && amount.pool.levels?.[0] === 100) {
    amount.sciences = true;
    amount.categories = ["BR=4", "BR=5"];
    return sciences[0].length;
  }
  const anyField = rest.match(ANY_FIELD) ?? rest.match(/^ \(this can include courses listed in [^()]+\)/i);
  if (anyField) return anyField[0].length;

  const excluded = rest.match(EXCLUDED);
  if (excluded) {
    amount.pool.excludes = [...(amount.pool.excludes ?? []), ...(excluded[0].match(new RegExp(CODE, "g")) ?? [])];
    return excluded[0].length;
  }

  const link = rest.match(LINK)![0];
  const next = rest.slice(link.length);
  if (amount.pool.subjects && /^\(Science, Technology, and Society courses\)/i.test(next)) {
    // The final subject is qualified. Keep its subfield for review.
    amount.pool.subjects = amount.pool.subjects.slice(0, -1);
    amount.openSubjects = true;
    return link.length + next.indexOf(")") + 1;
  }
  const intro = next.match(/^following:\s*/i)?.[0] ?? "";
  const fields = readCategories(next, amount) || readFields(next.slice(intro.length), amount);
  const read = fields ? link.length + intro.length + fields : readPool(next, amount.pool, link.length);
  const length = read || (FILLER.test(next) ? link.length + next.match(FILLER)![0].length : 0);
  if (length > 0 && ADDITIONAL.test(link)) amount.additional = true;
  return length;
}

/** Reads one level or subject limit into `pool`, and returns its end past `offset`. */
function readPool(text: string, pool: CreditPool, offset: number): number {
  const hasLevel = pool.levels !== undefined || pool.minLevel !== undefined;
  const combined = text.match(SUBJECT_AND_LETTER);
  if (combined && !hasLevel && !pool.subjects) {
    pool.subjects = combined[0].match(/[A-Z]{3}/g)!;
    pool.levels = [letterLevel(combined[1]!)];
    return offset + combined[0].length;
  }

  const year = text.match(/^first[ -]year\b/i);
  if (year && !hasLevel) {
    pool.levels = [100];
    return offset + year[0].length;
  }
  const level = text.match(NUMBER_LEVELS) ?? text.match(LETTER_LEVELS);
  if (level) {
    if (hasLevel) return 0;
    const levels = [
      ...(level[0].match(/[1-9]00/g) ?? []).map(Number),
      ...(level[0].match(/[A-D](?![a-z])/g) ?? []).map(letterLevel),
    ];
    if (/\+|higher|above|\bup\b/.test(level[0])) pool.minLevel = Math.min(...levels);
    else pool.levels = levels;
    return offset + level[0].length;
  }

  const subjects = text.match(SUBJECTS);
  if (!subjects || pool.subjects) return 0;
  // In "CSES Core Group" or "DVS program courses" the capitals name a
  // collection. Leave its membership open and still check the credit total.
  if (/^\s+(?:core\s+)?(?:group|program|major|minor|specialist)\b/i.test(text.slice(subjects[0].length))) return 0;
  pool.subjects = subjects[0].match(/[A-Z]{3,4}/g)!;
  return offset + subjects[0].length;
}

const TAKEN_BEFORE = "\\s*,?\\s*taken\\s+(?:previously|concurrently)(?:\\s+or\\s+(?:previously|concurrently))?";
const POOL_END = new RegExp(`^\\s*courses?\\b(?:${TAKEN_BEFORE})?`, "i");

/**
 * Reads every course of a subject, as exclusions name them: "Any PHY course
 * taken previously or concurrently (except PHY100H1)", "FSL 200+ level courses".
 */
export function matchCoursePool(text: string): { pool: CreditPool; length: number } | null {
  const pool: CreditPool = {};
  let length = text.match(/^(?:any|all)\s+/i)?.[0].length ?? 0;
  for (let read = 1; read > 0; length += read) {
    const space = text.slice(length).match(/^\s*/)![0].length;
    read = readPool(text.slice(length + space), pool, space);
  }

  const end = text.slice(length).match(POOL_END);
  if (!end || !pool.subjects) return null;
  length += end[0].length;
  const excluded = text.slice(length).match(EXCLUDED);
  if (!excluded) return { pool, length };
  pool.excludes = excluded[0].match(new RegExp(CODE, "g"))!;
  return { pool, length: length + excluded[0].length };
}

function letterLevel(letter: string): number {
  return (letter.charCodeAt(0) - 64) * 100;
}

// ---------------------------------------------------------------------------
// Credits from a list of courses
// ---------------------------------------------------------------------------

export interface CreditList {
  credits: number;
  /** The entries of the list. "A/B, C, D" gives a choice between A and B. */
  entries: ReqNode[];
  length: number;
}

// "from any of the following courses:", "in", or prose that ends in a colon
const LIST_INTRO = new RegExp(
  "^\\s+(?:(?:of|taken|selected|chosen)\\s+)?(?:from|in|of)(?=[\\s:])" +
    "(?:(?:\\s+(?:any|one|either|of|the|following|courses?))*\\s*:?" +
    `|(?![^:]*(?:\\b(?:such|like|e\\.g|includ|exclud|except)|${CODE}))[^:;,()[\\]]{0,80}:)\\s*(?=[([]?\\s*${CODE})`,
);
const LIST_ITEM = `(?:${CODE}|\\(\\s*${CODE}\\s*\\))(?:\\s*\\(\\s*\\d{1,3}\\s*%\\s*\\))?`;
const OPTION = `(?:${LIST_ITEM}|\\(\\s*${LIST_ITEM}(?:\\s*/\\s*${LIST_ITEM})+\\s*\\))`;
// An option can itself be a choice with a pair: "[A or [(B) and (C)] or (D)]".
const BUNDLE = `(?:${LIST_ITEM}|\\[\\s*${LIST_ITEM}(?:\\s+and\\s+${LIST_ITEM})+\\s*\\])`;
const LIST_OPTION = new RegExp(`^(?:${OPTION}|\\[\\s*${BUNDLE}(?:\\s+or\\s+${BUNDLE})+\\s*\\])`);
// "from A; B, C; or D"
const CLOSED_BY_OR = new RegExp(`^(?:${OPTION}\\s*[;,/]\\s*)+or\\s+${OPTION}`);
const LIST_JOIN = /^\s*(?:\/|[;,]?\s*(?:(?:and\/or|or|and)\b)?)\s*/;
const LIST_END = /^\s*(?:$|[.;)\]]|,(?!\s*(?:or\s+)?[([])|(?:and|or|plus)\b(?!\s*[([]))/;
// "1.0 credit from A/ B completed before MUN368H1 is taken"
const COMPLETED = new RegExp(`^\\s+completed(?:\\s+before\\s+${CODE}\\s+is\\s+taken)?(?=\\s*(?:$|[.;,)\\]]))`, "i");
const GRADED_COURSE = new RegExp(`(${CODE})\\s*\\)?(?:\\s*\\(\\s*(\\d+)\\s*%)?`, "g");
const BRACKETED_LIST_END = /^\s*(?:$|[.;,/)\]]|(?:and|or|plus)\b)/;

/** Reads "1.0 credit from A, B or C". A list that mixes in other rules is left alone. */
export function matchCreditList(text: string, amount: CreditAmount, afterSlash = false): CreditList | null {
  const intro = text.slice(amount.unitEnd).match(LIST_INTRO);
  if (!intro || amount.countCourses || amount.max !== undefined) return null;

  const { credits } = amount;
  const start = amount.unitEnd + intro[0].length;
  const open = text.slice(start).match(/^[([]\s*/)?.[0].length;
  // In "from (A/B)/ C" the brackets only enclose the first choice.
  const first = open && text.slice(start).match(LIST_OPTION)?.[0];
  const rest = first && text.slice(start + first.length).match(/^\s*[,/]\s*(.*)/)?.[1];
  if (open && !(rest && LIST_OPTION.test(rest))) {
    const enclosed = readList(text, start + open, credits, "bracketed");
    if (enclosed) return enclosed;
  }
  return readList(text, start, credits, afterSlash ? "alternative" : "plain");
}

/** The most credit a single choice can supply, counting a pair together. */
function optionWeight(node: ReqNode): number {
  if (node.type === "course") return courseCreditWeight(node.code) ?? 0;
  if (node.type === "or") return Math.max(...node.children.map(optionWeight));
  return creditsFor(collectCourseCodes(node));
}

function listedOption(option: string): ReqNode {
  const children = option.split(/\s+or\s+|\s*\/\s*/).map((part): ReqNode => {
    const courses = [...part.matchAll(GRADED_COURSE)].map(([, code, grade]): ReqNode => ({
      type: "course",
      code: code!,
      ...(grade ? { minGrade: Number(grade) } : {}),
    }));
    return courses.length === 1 ? courses[0]! : { type: "and", children: courses };
  });
  return children.length === 1 ? children[0]! : { type: "or", children };
}

function readList(
  text: string,
  start: number,
  credits: number,
  context: "bracketed" | "alternative" | "plain",
): CreditList | null {
  const bracketed = context === "bracketed";
  const entries: ReqNode[] = [];
  const separate: ReqNode[] = [];
  const seen = new Set<string>();
  const joins: string[] = [];
  const closedByOr = CLOSED_BY_OR.test(text.slice(start));
  let end = start;
  let outerSlash = false;

  for (let at = start; ; ) {
    const option = text.slice(at).match(LIST_OPTION)?.[0];
    if (!option) break;
    const entry = listedOption(option);
    const codes = collectCourseCodes(entry);
    if (codes.some((code) => seen.has(code))) {
      // A repeated course in a plain list counts once. Overlapping groups need review.
      if (entry.type !== "course") return null;
    } else {
      for (const code of codes) seen.add(code);
      separate.push(entry);
      if (joins.at(-1)?.trim() === "/") {
        const previous = entries.pop()!;
        entries.push({ type: "or", children: [previous, entry] });
      } else entries.push(entry);
    }
    end = at + option.length;

    const join = text.slice(end).match(LIST_JOIN)![0];
    if (!join.trim()) break;
    // "A / 1.0 credit from B, C or D / E": the final "or" closes the
    // comma list before the enclosing slash alternatives resume.
    if (
      context === "alternative" &&
      join.trim() === "/" &&
      /\bor\s*$/.test(joins.at(-1) ?? "") &&
      joins.some((other) => other.includes(",")) &&
      creditsFor(seen) >= credits
    ) {
      outerSlash = true;
      break;
    }
    // In "from A/B and C" the C stands alone. In "from A, B and C" it does not.
    if (/and\s*$/.test(join) && joins.length > 0 && !joins.some((other) => /,|and/.test(other))) break;
    // In "from A, B, C; D" the D stands alone if there is enough before it.
    // In "from A; B, C; D" the list needs more than A, so it takes all four.
    if (join.includes(";") && !closedByOr && !joins.some((other) => other.includes(";"))) {
      if (creditsFor(seen) >= credits) break;
    }
    joins.push(join);
    at = end + join.length;
  }

  const close = bracketed ? text.slice(end).match(/^\s*[)\]]/) : null;
  // A missing last bracket is harmless only at the very end of a course list.
  if (creditsFor(seen) < credits || (bracketed && !close && !/^\s*\.?\s*$/.test(text.slice(end)))) return null;
  end += close?.[0].length ?? 0;
  end += text.slice(end).match(COMPLETED)?.[0].length ?? 0;
  if (!outerSlash && !(bracketed ? BRACKETED_LIST_END : LIST_END).test(text.slice(end))) return null;

  // Slashes alone can separate a list. Keep explicit brackets intact even
  // when every top-level entry is needed to reach the minimum.
  const plain =
    joins.every((join) => join.trim() === "/") || entries.reduce((sum, entry) => sum + optionWeight(entry), 0) < credits;
  return { credits, entries: plain ? separate : entries, length: end };
}

// ---------------------------------------------------------------------------
// Checking completed courses
// ---------------------------------------------------------------------------

interface CreditRule {
  /** Each amount after an "including" counts only courses the ones before it accept. */
  amounts: CreditAmount[];
  complete: boolean;
}

const rules = new Map<string, CreditRule | null>();

function creditRule(raw: string): CreditRule | null {
  const cached = rules.get(raw);
  if (cached !== undefined) return cached;
  const rule = readRule(raw.trim());
  rules.set(raw, rule);
  return rule;
}

function readRule(raw: string): CreditRule | null {
  const amounts: CreditAmount[] = [];
  let complete = true;

  for (let rest = raw; ; ) {
    const amount = matchCredits(rest, amounts.length > 0);
    if (!amount) return amounts.length > 0 ? { amounts, complete: false } : null;
    amounts.push(amount);
    rest = rest.slice(amount.length);

    let next = 0;
    while (next < rest.length && !INCLUDING.test(rest.slice(next))) next += 1;
    if (!amount.complete || /[^\s.]/.test(rest.slice(0, next))) complete = false;
    if (next === rest.length) return { amounts, complete };
    rest = rest.slice(next).replace(INCLUDING, "");
  }
}

/** An additional course can still contribute to the overall total above a nested minimum. */
export function hasIncludedMinimum(node: CreditsNode): boolean {
  return (creditRule(node.raw)?.amounts.length ?? 0) > 1;
}

export function canEvaluateCredits(node: CreditsNode): boolean {
  const rule = creditRule(node.raw);
  if (!rule?.complete || rule.amounts.some((amount) => amount.openSubjects || amount.categories)) return false;
  return !rule.amounts[0]!.additional || node.besides !== undefined;
}

export function isAdditional(node: CreditsNode): boolean {
  return creditRule(node.raw)?.amounts[0]!.additional ?? false;
}

/** Adds the subjects of `total` to an amount inside it that names none, and so can only mean those. */
export function withSubjectsOf(total: string, raw: string): string {
  const subjects = creditRule(total)?.amounts.flatMap(({ pool }) => (pool.subjects ? [pool.subjects] : [])).at(-1);
  const inside = creditRule(raw);
  const namesNone = inside?.complete && inside.amounts.length === 1 && !inside.amounts[0]!.pool.subjects;
  return subjects && namesNone ? `${raw} in ${subjects.join("/")}` : raw;
}

/**
 * The rules beside a credit amount that use up courses it could also count:
 * LIN101H1 in "LIN101H1, and 1.0 credit in LIN". A plain total counts every
 * course, and so does "1.0 credit in GGR, including GGR223H1".
 */
export function rulesUsingCredits(node: CreditsNode, siblings: readonly ReqNode[]): ReqNode[] {
  const amounts = creditRule(node.raw)?.amounts;
  if (!amounts || node.includes || amounts[0]?.overallAverage) return [];
  if (amounts[0]!.additional) return rulesBeside(siblings);

  const limited = amounts.filter((amount) => !countsEveryCourse(amount));
  return siblings.filter((sibling) =>
    collectCourseCodes(sibling).some((code) => limited.some(({ pool }) => accepts(pool, code))),
  );
}

/** The rules an "additional" amount can come on top of. */
export function rulesBeside(siblings: readonly ReqNode[]): ReqNode[] {
  const named = siblings.filter((sibling) => collectCourseCodes(sibling).length > 0);
  return [...named, ...siblings.filter((sibling) => sibling.type === "credits" && !sibling.includes)];
}

/** A plain total, which also counts the courses that other rules use. */
function countsEveryCourse({ pool, additional }: CreditAmount): boolean {
  return !additional && !pool.subjects && !pool.levels && pool.minLevel === undefined && !pool.between;
}

/** Prefer to set aside a course which does not contribute to this minimum. */
export function creditsTowards(node: CreditsNode, codes: readonly string[], weights?: CreditWeights): number {
  const amounts = creditRule(node.raw)?.amounts ?? [];
  const checks = amounts.map((amount) => eligibility(amount, node, weights));
  return creditsFor(codes.filter((code) => checks.every((match) => match(code))), weights);
}

/** Whether there are enough credits for both rules without counting a course twice. */
export function coversBoth(
  first: CreditsNode,
  second: CreditsNode,
  completed: Grades,
  weights?: CreditWeights,
  used?: ReadonlySet<string>,
): CreditProgress["status"] {
  const amounts = [first, second].map((node) => creditRule(node.raw)?.amounts[0]);
  // A number of courses cannot be added to a number of credits.
  if (amounts.some((amount) => amount?.countCourses)) return "unknown";
  const needed = amounts.reduce((sum, amount) => sum + (amount?.credits ?? 0), 0);
  const checks = amounts.flatMap((amount, i) =>
    amount ? [eligibility(amount, i === 0 ? first : second, weights, completed)] : [],
  );
  // Separate distribution pools must leave the named courses aside. A
  // general credit total, by contrast, can include those courses.
  const reserve = amounts.every((amount) => amount?.categories);
  const codes = Object.keys(completed).filter((code) => !reserve || !used?.has(code));
  if (creditsFor(codes.filter((code) => checks.some((match) => match(code) === true)), weights) >= needed) return "met";
  const possible = codes.filter((code) => checks.some((match) => match(code) !== false));
  return creditsFor(possible, weights) >= needed ? "unknown" : "unmet";
}

export function accepts({ subjects, levels, minLevel, between, excludes }: CreditPool, code: string): boolean {
  const level = courseLevel(code) ?? 0;
  return (
    (!subjects || subjects.includes(courseSubject(code) ?? "")) &&
    (!levels || levels.includes(level)) &&
    (minLevel === undefined || level >= minLevel) &&
    (!between || isBetween(code, between)) &&
    !excludes?.includes(code)
  );
}

/** Codes of one subject, length and campus sort by their number. */
function isBetween(code: string, [first, last]: [string, string]): boolean {
  const isAlike = courseSubject(code) === courseSubject(first) && code.length === first.length && code.slice(-2) === first.slice(-2);
  return isAlike && code >= first && code <= last;
}

export function creditsFor(codes: Iterable<string>, weights?: CreditWeights): number {
  let credits = 0;
  for (const code of codes) credits += weights?.get(code) ?? courseCreditWeight(code) ?? 0;
  // Weights such as 0.15 do not add up exactly.
  return Math.round(credits * 1000) / 1000;
}

export interface CreditProgress {
  /** "unknown" when the credits are there but the rest cannot be checked. */
  status: "met" | "unmet" | "unknown";
  /** Null for a total with nested minimums, where one tally would mislead. */
  earned: number | null;
}

type Grades = Readonly<Record<string, number | null>>;

/** True counts towards both bounds. Undefined only counts towards the upper bound. */
function eligibility(amount: CreditAmount, node: CreditsNode, weights?: CreditWeights, grades?: Grades) {
  const { fields, pool, categories, minGrade } = amount;
  const { subjects, ...limits } = pool;
  const campus = amount.letterLevel ? "3" : (subjects || categories) && node.campus;
  const direct = fields ? {
    ...pool, subjects: [...fields.codes, ...fields.names.flatMap((field) => fieldSubjects(field, campus))],
  } : pool;

  return (code: string): boolean | "half" | undefined => {
    const listed = amount.examples?.includes(code) || (fields && node.includedCodes?.includes(code));
    const ending = amount.exampleEnding;
    const numbered = ending && campus && courseSubject(code) === ending.subject && code.at(-3) === ending.digit;
    const matches = accepts(direct, code) || ((listed || numbered) && accepts(limits, code));
    if (!matches && !(amount.openSubjects && accepts(limits, code))) return false;
    const mark = grades?.[code];
    if (minGrade !== undefined && mark != null && mark < minGrade) return false;
    // A transfer may count, but neither a matching prefix nor the other
    // campus's distribution can establish an equivalence.
    if (!listed && campus && !code.endsWith(campus)) return undefined;
    const category = categories ? inCategory(code, amount, categories, weights) : true;
    if (category === false) return false;
    return matches && (minGrade === undefined || mark != null) ? category : undefined;
  };
}

function inCategory(code: string, amount: CreditAmount, categories: string[], weights?: CreditWeights) {
  if (amount.sciences && /^(BIO|CHM|MAT|PHY)/.test(code)) return true;
  if (categories.includes("Hum")) {
    if (code.endsWith("3")) return undefined;
    if (code.endsWith("1")) return weights?.matchesCategory?.(code, ["BR=1", "BR=2", "BR=3"]);
  }
  return weights?.matchesCategory?.(code, categories);
}

/** Can a student reach a weighted average over the required amount? */
function averageStatus(
  amount: CreditAmount,
  minimum: number,
  certain: string[],
  possible: string[],
  grades: Grades,
  weights?: CreditWeights,
): CreditProgress["status"] {
  if (amount.overallAverage && (possible.length !== certain.length || !certain.length)) return "unknown";
  const credits = amount.overallAverage ? creditsFor(certain, weights) : amount.credits;
  if (!credits) return "unknown";
  // Allow a fraction of the last course to bound every possible selection
  // without assuming which credits the department will use.
  function points(selection: "highest" | "lowest") {
    const highest = selection === "highest";
    const mark = (code: string) => grades[code] ?? (highest ? 100 : 0);
    const sorted = possible.slice().sort((a, b) => highest ? mark(b) - mark(a) : mark(a) - mark(b));
    let remaining = credits;
    let total = 0;
    for (const code of sorted) {
      const weight = Math.min(remaining, creditsFor([code], weights));
      total += weight * mark(code);
      remaining -= weight;
      if (remaining <= 0) break;
    }
    return total;
  }
  if (points("highest") < minimum * credits) return "unmet";
  // "A B+ grade" might require the mark in every course.
  if (amount.gradeOrAverage) {
    const enough = certain.filter((code) => (grades[code] ?? -1) >= minimum);
    return creditsFor(enough, weights) >= credits ? "met" : "unknown";
  }
  return points("lowest") >= minimum * credits ? "met" : "unknown";
}

/** Courses in `used` only count towards plain totals. */
export function creditProgress(
  source: string | CreditsNode,
  completed: Iterable<string>,
  weights?: CreditWeights,
  used: ReadonlySet<string> = new Set(),
  grades: Grades = {},
): CreditProgress | null {
  const node: CreditsNode = typeof source === "string" ? { type: "credits", raw: source } : source;
  const rule = creditRule(node.raw);
  if (!rule) return null;

  // Each included minimum inherits the constraints of the pool above it.
  let certain = [...completed];
  let possible = certain;
  const split = new Set<string>();
  let met = rule.complete;
  let earned = 0;
  for (const amount of rule.amounts) {
    const { credits, max = Infinity, minAverage } = amount;
    const matches = eligibility(amount, node, weights, grades);
    possible = possible.filter((code) => matches(code) !== false);
    certain = certain.filter((code) => {
      const match = matches(code);
      if (match === "half") split.add(code);
      return match === true || match === "half";
    });
    const available = (codes: string[]) => countsEveryCourse(amount) ? codes : codes.filter((code) => !used.has(code));
    const tally = (codes: string[]) => amount.countCourses ? codes.length : creditsFor(codes, weights);
    // A split full credit guarantees half towards this minimum. Keep the
    // whole course in the upper bound when the wording allows discretion.
    const counted = available(certain);
    const whole = split.size ? counted.filter((code) => !split.has(code)) : counted;
    earned = tally(whole) + (amount.countCourses ? 0 : (counted.length - whole.length) * 0.5);
    const potential = tally(available(possible));
    if (potential < credits || earned > max) return { status: "unmet", earned: displayedCredits(rule, earned) };
    if (earned < credits || potential > max) met = false;
    if (minAverage !== undefined) {
      const status = averageStatus(amount, minAverage, whole, available(possible), grades, weights);
      if (status === "unmet") return { status, earned: null };
      if (status === "unknown") met = false;
    }
  }
  return { status: met ? "met" : "unknown", earned: displayedCredits(rule, earned) };
}

/** A single credit tally would misrepresent a count, a grade test or nested minimums. */
function displayedCredits(rule: CreditRule, earned: number): number | null {
  const first = rule.amounts[0]!;
  return rule.amounts.length === 1 && !first.countCourses && !first.minGrade && !first.minAverage ? earned : null;
}
