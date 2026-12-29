import type { AlternateWeeks, Course, MeetingTime, Note, Section } from "@better-ttb/shared";

import { stripHtml } from "@/lib/sanitize";
import { TERM_DATE_BOUNDS } from "@/lib/term-dates";

/** The words official notes use for each teach method. */
const METHOD_WORDS = {
  LEC: "lec(?:ture)?s?",
  TUT: "tut(?:orial)?s?",
  PRA: "(?:pra(?:ctical)?s?|labs?|laborator(?:y|ies))",
};
const ANY_METHOD = `(?:${Object.values(METHOD_WORDS).join("|")})\\b`;
/** "Practicals and Tutorials" */
const METHOD_LIST = new RegExp(`\\b${ANY_METHOD}(?:(?:,| and| &) ${ANY_METHOD})*`, "gi");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE = `(?:${MONTHS.join("|")})[a-z]* \\d{1,2}(?:st|nd|rd|th)?(?:, \\d{4})?`;
const WEEKS_OF = new RegExp(`\\bweeks? of (${DATE}(?:(?:,| and|, and) ${DATE})*)`, "i");
const ALTERNATE = /\b(?:alternat(?:e|ing) weeks|every (?:other|second) week|bi-?weekly)\b/i;
/** "PRA section numbers that end in 1" */
const LAST_DIGIT = /\bend(?:s|ing)? (?:in|with) (\d)\b/i;
/** Advice about combining courses, not a statement of when this one meets. */
const ADVICE = /\b(?:if|cannot)\b/i;
const DAY_MILLIS = 24 * 60 * 60 * 1000;

/** What one clause of a note says about the weeks of some of a course's sections. */
interface WeekRule {
  methods: string[];
  /** Set when the clause covers only the sections whose number ends in it. */
  lastDigit: string | null;
  alternate: boolean;
  /** The dates after "week(s) of", such as "January 18th". */
  dates: string[];
}

/** The special-topics title that tells sections of one course apart. */
export function sectionTopic(section: Pick<Section, "subTitle">): string {
  return section.subTitle?.trim() ?? "";
}

/** What a picker calls a section: "LEC0101 · Elliptic Curves", or just its name. */
export function sectionTitle(section: Pick<Section, "name" | "subTitle">): string {
  return [section.name, sectionTopic(section)].filter(Boolean).join(" · ");
}

/** A section's own notes, without the blank ones TTB attaches to most sections. */
export function sectionNotes(section: Pick<Section, "notes">): Note[] {
  return (section.notes ?? []).filter((note) => stripHtml(note.content).length > 0);
}

/**
 * Marks classes that TTB codes as weekly although the course note says they
 * meet every other week, as the first-year Arts & Science labs do. Notes vary
 * in how much they settle, so `alternateWeeks` keeps what is not stated null.
 *
 * The weeks are read again each time. Prepared courses go back into the browser
 * cache, where an older reading of the same note would otherwise live on.
 */
export function applyAlternateWeekNotes(course: Course): Course {
  const rules = course.notes.flatMap((note) => weekRules(note.content));
  const move = course.notes.find((note) => /make-up class/i.test(note.content));
  const rescheduled = move && stripHtml(move.content).match(
    /session scheduled for [^(]*\(\w+ ([a-z]+) (\d{1,2}), (\d{4})\) will be performed on the make-up class \(\w+ ([a-z]+ \d{1,2}, \d{4})\)/i,
  );
  let changed = false;
  const sections = course.sections.map((section) => {
    const rule = ruleForSection(section, rules);
    const meetingTimes = section.meetingTimes.map((meeting) => {
      const { alternateWeeks: stored, ...asPublished } = meeting;
      // A biweekly or manual code is TTB's own statement, so it stands.
      const weeks =
        rule && meeting.repetitionTime === "ONCE_A_WEEK"
          ? alternateWeeks(rule, meeting, course.faculty.code)
          : null;

      // A Friday holiday changes only the lab that actually met that day.
      // The note names the replacement date but does not confirm its hours.
      if (weeks?.weeks && rescheduled) {
        const [, month, day, year, makeUpDate] = rescheduled;
        const date = Date.UTC(Number(year), MONTHS.indexOf(month!.slice(0, 3).toLowerCase()), Number(day));
        const monday = isoDate(date - (meeting.start.day - 1) * DAY_MILLIS);
        if (weeks.weeks.includes(monday)) {
          weeks.weeks = weeks.weeks.filter((week) => week !== monday);
          weeks.start = weeks.weeks[0] ?? null;
          weeks.makeUpDate = makeUpDate!;
        }
      }

      if (JSON.stringify(weeks) === JSON.stringify(stored ?? null)) {
        return meeting;
      }

      changed = true;
      return weeks ? { ...asPublished, alternateWeeks: weeks } : asPublished;
    });

    return { ...section, meetingTimes };
  });

  return changed ? { ...course, sections } : course;
}

function weekRules(note: string): WeekRule[] {
  if (!/week/i.test(note)) {
    return [];
  }

  return stripHtml(note)
    .replace(/\bof:/gi, "of")
    .split(/[.;:•]/)
    .flatMap((clause): WeekRule[] => {
      const weeksOf = WEEKS_OF.exec(clause);
      const alternate = ALTERNATE.exec(clause);
      const said = Math.min(weeksOf?.index ?? Infinity, alternate?.index ?? Infinity);

      if (said === Infinity || ADVICE.test(clause)) {
        return [];
      }

      return [
        {
          methods: methodsNamedLast(clause.slice(0, said)),
          lastDigit: clause.match(LAST_DIGIT)?.[1] ?? null,
          alternate: alternate !== null,
          dates: weeksOf?.[1]?.match(new RegExp(DATE, "gi")) ?? [],
        },
      ];
    });
}

/** In "weekly tutorials and a laboratory every other week", only the lab alternates. */
function methodsNamedLast(text: string): string[] {
  const last = text.match(METHOD_LIST)?.at(-1) ?? "";
  return Object.entries(METHOD_WORDS)
    .filter(([, words]) => new RegExp(`\\b${words}\\b`, "i").test(last))
    .map(([method]) => method);
}

/** The most specific statement about the weeks of a section, if there is one. */
function ruleForSection(section: Section, rules: readonly WeekRule[]): WeekRule | null {
  const matching = rules.filter(
    (rule) =>
      rule.methods.includes(section.teachMethod) &&
      (rule.lastDigit === null || section.name.endsWith(rule.lastDigit)),
  );
  const dated = matching.filter((rule) => rule.dates.length > 0);
  const best = dated.find((rule) => rule.lastDigit !== null) ?? dated[0] ?? matching[0];

  // One sentence can say that labs alternate and another when each group starts.
  return best ? { ...best, alternate: matching.some((rule) => rule.alternate) } : null;
}

function alternateWeeks(
  { alternate, dates, lastDigit }: WeekRule,
  meeting: MeetingTime,
  faculty: string,
): AlternateWeeks | null {
  const weeks = weeksInTerm(dates, meeting.sessionCode);

  if (isEveryOtherWeek(weeks)) {
    return { start: weeks[0]!, weeks };
  }

  // "Tutorials start the week of September 14" alone describes weekly classes.
  if (!alternate) {
    return null;
  }

  const [start, ...rest] = weeks;

  if (!start || rest.length > 0) {
    return { start: null, weeks: null };
  }

  // Two groups that take turns pause together for reading week, so each keeps
  // every second teaching week. A lone group might count calendar weeks.
  const takesTurns = lastDigit !== null && faculty === "ARTSC";
  return { start, weeks: takesTurns ? everySecondTeachingWeek(start) : null };
}

/**
 * Note dates as Mondays of the session's own term. Notes are sometimes left
 * over from another year, which shows when a "week of" is not a Monday; such
 * dates settle nothing.
 */
function weeksInTerm(dates: readonly string[], sessionCode: string): string[] {
  const term = /^(\d{4})([19])$/.exec(sessionCode);

  if (!term) {
    return [];
  }

  const isFall = term[2] === "9";
  const weeks: string[] = [];

  for (const date of dates) {
    const [, name = "", day = "", year] = /^([a-z]{3})[a-z]* (\d+)\D*(\d{4})?$/i.exec(date) ?? [];
    const month = MONTHS.indexOf(name.toLowerCase());

    // A full-year course can list both terms in one note.
    if (isFall !== month >= 8) {
      continue;
    }

    const monday = new Date(Date.UTC(Number(term[1]), month, Number(day)));

    if (monday.getUTCDay() !== 1 || (year && year !== term[1])) {
      return [];
    }

    weeks.push(isoDate(monday.getTime()));
  }

  return weeks.sort();
}

/** Two weeks apart throughout, or three across reading week. */
function isEveryOtherWeek(weeks: readonly string[]): boolean {
  return (
    weeks.length > 1 &&
    weeks.slice(1).every((week, index) => {
      const gap = (Date.parse(week) - Date.parse(weeks[index]!)) / (7 * DAY_MILLIS);
      return gap === 2 || gap === 3;
    })
  );
}

function everySecondTeachingWeek(start: string): string[] | null {
  const term = Object.values(TERM_DATE_BOUNDS).find(
    // Labour Day makes the first Monday of fall fall just before classes start.
    (bounds) => start.slice(0, 7) >= bounds.start.slice(0, 7) && start <= bounds.end,
  );

  if (!term) {
    return null;
  }

  const teachingWeeks: string[] = [];

  for (let time = Date.parse(start); isoDate(time) <= term.end; time += 7 * DAY_MILLIS) {
    if (isoDate(time) !== term.readingWeek) {
      teachingWeeks.push(isoDate(time));
    }
  }

  return teachingWeeks.filter((_, index) => index % 2 === 0);
}

function isoDate(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}
