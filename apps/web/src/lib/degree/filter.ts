import { courseSubject, type DegreeProgram, type ProgramType } from "@better-ttb/shared";

import { focusCodes, programKey } from "./calendar";

/**
 * Client-side search over the selected calendar.
 *
 * The whole catalogue is in memory, so this is a plain scored scan rather than
 * an index — it runs per keystroke, so the scoring is deliberately cheap (a
 * handful of `startsWith`/`includes` over pre-lowercased strings).
 */

export const PROGRAM_TYPES = [
  "specialist",
  "major",
  "minor",
  "focus",
  "certificate",
] as const satisfies readonly ProgramType[];

export type ProgramTypeFilter = ProgramType | "all";

export interface ProgramSearchEntry {
  program: DegreeProgram;
  /** Lowercased display name, without a leading "Co-op". */
  name: string;
  /** Lowercased codes without spaces: its own, or one per parent for a shared focus. */
  codes: string[];
  /** Lowercased name words and the program type, for word-prefix matching. */
  words: string[];
  /** First letter of each name word, e.g. "Computer Science Major" -> "csm". */
  initials: string;
  /** The initials before the program type, e.g. "cs". */
  subjectInitials: string;
  /** Familiar abbreviations that the name doesn't spell out. */
  aliases: string[];
  /** Lowercased subject areas, joined. */
  sections: string;
  /** Lowercased words of the official title, which states the degree. */
  title: string[];
}

const PROGRAM_ALIASES: Readonly<Record<string, string[]>> = {
  chrm: ["chrm", "aschrm"],
  AEELEBASC: ["ece"],
  AECPEBASC: ["ece", "compeng"],
  AEESCBASE: ["engsci"],
  AEENGBASC: ["trackone"],
};

const WORD_SPLIT = /[^a-z0-9]+/;

const splitText = (text: string): string[] =>
  text.toLowerCase().split(WORD_SPLIT).filter((word) => word.length > 0);

/** Lowercased words, with every spelling of co-op, such as "co-operative", as "coop". */
const splitWords = (text: string): string[] => splitText(text.replace(/\bco[- ]?op[a-z]*/gi, "coop"));

/** Most official titles say "Program in", so neither word tells programs apart. */
const tellingWords = (words: readonly string[]): string[] =>
  words.filter((word) => word !== "program" && word !== "in");

export function admissionsSuspended(program: DegreeProgram): boolean {
  return /administratively\s+suspended/i.test(program.enrolmentRawHtml ?? "");
}

/** Precomputes the lowercased haystacks. Do this once per catalogue load. */
export function buildProgramIndex(
  programs: readonly DegreeProgram[],
): ProgramSearchEntry[] {
  return programs.map((program) => {
    const words = splitWords(program.name);
    const code = program.code ?? "";
    const codes = code ? [code] : focusCodes(program);
    // "Co-op Computer Science" is still found, and listed, as Computer Science.
    const name = program.name.replace(/^Co-op /, "");
    const nameWords = splitText(name);
    const initials = nameWords.map((word) => word[0] ?? "").join("");
    // "Electrical Engineering" is a subject, though "engineering" is also its type.
    const typeAt = program.type === "engineering" ? -1 : nameWords.indexOf(program.type);
    return {
      program,
      name: name.toLowerCase(),
      // "SC CEVAN" is also written SCCEVAN.
      codes: codes.map((value) => splitWords(value).join("")).filter(Boolean),
      words: words.includes(program.type) ? words : [...words, program.type],
      initials,
      subjectInitials: typeAt > 0 ? initials.slice(0, typeAt) : initials,
      aliases: PROGRAM_ALIASES[programKey(program.id)] ?? [],
      sections: splitWords(program.sections.join(" ")).join(" "),
      title: tellingWords(splitWords(program.title)),
    };
  });
}

const NO_MATCH = Number.POSITIVE_INFINITY;

/** The subject that most of a program's courses share, e.g. "csc". */
function mainSubject(program: DegreeProgram): string {
  const counts = new Map<string, number>();
  for (const code of program.courseCodes) {
    const subject = courseSubject(code)?.toLowerCase();
    if (subject) counts.set(subject, (counts.get(subject) ?? 0) + 1);
  }
  const [top] = [...counts].sort((left, right) => right[1] - left[1]);
  return top?.[0] ?? "";
}

/** Faculty and program type, the same letters in hundreds of codes. */
const CODE_PREFIX = /^(?:as|ae|er|sc)(?:spe|maj|min|foc|cer)?/;

/** Whether the token matches the code beyond that prefix, e.g. "1689" but not "maj". */
function codeIncludes(code: string, token: string): boolean {
  const prefix = CODE_PREFIX.exec(code)?.[0].length ?? 0;
  return code.lastIndexOf(token) + token.length > prefix && code.includes(token);
}

/**
 * Lower is better. The tiers are ordered so that the thing a student typed a
 * prefix of ("cs maj", "phy") outranks an incidental substring hit.
 */
function scoreToken(entry: ProgramSearchEntry, token: string): number {
  if (entry.codes.includes(token)) return -1;
  if (entry.name.startsWith(token)) return 0;
  if (entry.subjectInitials.startsWith(token)) {
    // Computer, Canadian and Cinema Studies share "cs", but only one teaches CSC.
    // Archived programs parse on first use, so look only once the letters match.
    return mainSubject(entry.program).startsWith(token) ? 1 : 2;
  }
  if (entry.aliases.some((alias) => alias.startsWith(token))) return 2;
  if (entry.words.some((word) => word.startsWith(token))) return 3;
  // "ds" is Data Science before it is Drama Specialist.
  if (entry.initials.startsWith(token)) return 4;
  if (entry.codes.some((code) => code.startsWith(token))) return 5;
  if (entry.codes.some((code) => codeIncludes(code, token))) return 6;
  if (entry.name.includes(token)) return 7;
  if (entry.sections.includes(token)) return 8;
  // A short start of a word would find every program: "art" is a subject, "arts" a degree.
  if (entry.title.some((word) => word === token || (token.length > 3 && word.startsWith(token)))) return 9;
  return NO_MATCH;
}

/** Sum of per-token scores; `NO_MATCH` when any token misses everywhere. */
function scoreProgram(
  entry: ProgramSearchEntry,
  tokens: readonly string[],
): number {
  let total = 0;

  for (const token of tokens) {
    const score = scoreToken(entry, token);

    if (score === NO_MATCH) {
      return NO_MATCH;
    }

    total += score;
  }

  return total;
}

interface ScoredEntry {
  entry: ProgramSearchEntry;
  score: number;
}

/** Every token must match somewhere in the entry. An empty query matches all. */
function matchEntries(
  index: readonly ProgramSearchEntry[],
  query: string,
): ScoredEntry[] {
  const words = splitWords(query);
  const telling = tellingWords(words);
  const tokens = telling.length > 0 ? telling : words;
  const matches = index
    .map((entry) => ({
      entry,
      // Streams of one program can share every word of a full name.
      score: words.join(" ") === entry.words.join(" ") ? -1 : scoreProgram(entry, tokens),
    }))
    .filter(({ score }) => score !== NO_MATCH);
  if (matches.length > 0 || !/^[a-z]{2}foc\d{4}[a-z0-9]*$/.test(tokens.join(""))) return matches;

  // Some focuses have no entry of their own, only a list inside their program.
  const code = tokens.join("").toUpperCase();
  return index
    .filter(({ program }) => program.completion?.rawHtml.includes(code))
    .map((entry) => ({ entry, score: 0 }));
}

export interface ProgramFilterResult {
  /** Up to `limit` best matches. */
  matches: DegreeProgram[];
  /** How many programs matched in total, before the limit. */
  total: number;
}

/**
 * An empty query lists degrees first, then other programs by name. For a search,
 * the name with the least left over wins a tie, so "history major" finds History
 * before History and Philosophy of Science.
 */
export function filterPrograms(
  index: readonly ProgramSearchEntry[],
  query: string,
  type: ProgramTypeFilter,
  limit: number,
): ProgramFilterResult {
  const searching = query.trim() !== "";
  const scored = matchEntries(index, query).filter(
    ({ entry }) => type === "all" || entry.program.type === type,
  );

  scored.sort(
    (left, right) =>
      left.score - right.score ||
      Number(right.entry.program.type === "engineering") - Number(left.entry.program.type === "engineering") ||
      (searching ? left.entry.words.length - right.entry.words.length : 0) ||
      left.entry.name.localeCompare(right.entry.name) ||
      left.entry.words.length - right.entry.words.length,
  );

  return {
    matches: scored.slice(0, limit).map((item) => item.entry.program),
    total: scored.length,
  };
}

/** Counts per type for the filter pills (respecting the current query). */
export function countProgramsByType(
  index: readonly ProgramSearchEntry[],
  query: string,
): Record<ProgramTypeFilter, number> {
  const counts: Record<ProgramTypeFilter, number> = {
    all: 0,
    engineering: 0,
    specialist: 0,
    major: 0,
    minor: 0,
    focus: 0,
    certificate: 0,
  };

  for (const { entry } of matchEntries(index, query)) {
    counts.all += 1;
    counts[entry.program.type] += 1;
  }

  return counts;
}
