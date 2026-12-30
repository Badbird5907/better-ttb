import {
  addDays, FALL_2026, WINTER_2027,
  type AlternateWeeks, type Course, type MeetingTime, type Note, type Section,
} from "@better-ttb/shared";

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
 * Interpret recurring classes, test windows and compulsory tutorial/practical
 * pairs together. Keep what the notes do not settle about the weeks null.
 *
 * The weeks are read again each time. Prepared courses go back into the browser
 * cache, where an older reading of the same note would otherwise live on.
 */
export function applyAlternateWeekNotes(course: Course): Course {
  const rules = course.notes.flatMap((note) => weekRules(note.content));
  const utm = course.faculty.code === "ERIN";
  const utsc = course.faculty.code === "SCAR";
  const text = utm || utsc ? course.notes.map((note) => stripHtml(note.content)).join(" ") : "";
  const pairs = requiredPracticals(utm ? text : "");
  const recommendations = recommendedPairs(utsc ? text : "");
  const commonTests = utm ? commonTestWindows(course) : null;
  const takesTurns = /\b(?:TUT and PRA sections are delivered at the same time on|Practicals and Tutorials take place in) alternating weeks\b/i.test(text);

  const move = course.notes.find((note) => /make-up class/i.test(note.content));
  const rescheduled = move && stripHtml(move.content).match(
    /session scheduled for [^(]*\(\w+ ([a-z]+) (\d{1,2}), (\d{4})\) will be performed on the make-up class \(\w+ ([a-z]+ \d{1,2}, \d{4})\)/i,
  );
  let changed = false;
  const sections = course.sections.map((section) => {
    const rule = ruleForSection(section, rules);
    const tests = utm ? testWindows(section.notes ?? []) : null;
    // BIO357H5 repeats the practical schedule on the lecture as well.
    const limitedPractical = utm && section.teachMethod === "PRA" && section.notes?.some(note => {
      const text = stripHtml(note.content);
      return /\blabs? (?:will )?(?:take place|meet) (?:only )?(?:in|during) weeks \d+\b/i.test(text) ||
        /\b\d+\s*[x×]\s*\d+[- ]hour PRA meetings\b/i.test(text);
    });
    const { requiredPractical: previous, recommendedPartner: oldPartner, ...publishedSection } = section;
    const requiredPractical = pairs.get(section.name);
    const recommendedPartner = recommendations.get(section.name);
    if (requiredPractical !== previous || recommendedPartner !== oldPartner) changed = true;

    const meetingTimes = section.meetingTimes.map((meeting) => {
      const { alternateWeeks: stored, weeklyStart: previousStart, reservedTest: held, ...asPublished } = meeting;
      const placeholder = held || /^(?:UTM-)?ZZ$/.test(meeting.building.buildingCode);
      const reservedTest = placeholder && tests &&
        (tests.has(testWindowKey(meeting)) || commonTests?.has(testWindowKey(meeting)));

      let weeks: AlternateWeeks | null = null;
      const codedBiweekly = meeting.repetitionTime === "FIRST_AND_THIRD_WEEK" ||
        meeting.repetitionTime === "SECOND_AND_FOURTH_WEEK";
      const groupStart = utsc ? scarboroughStart(text, section, meeting) : null;
      if (utsc && codedBiweekly) {
        // At UTSC the code depends on the weekday, not on the lab group.
        weeks = { start: groupStart, weeks: null };
      } else if (rule && meeting.repetitionTime === "ONCE_A_WEEK") {
        weeks = alternateWeeks(rule, meeting, course.faculty.code);
      }
      if (weeks && (utm || utsc)) {
        weeks.campus = utm ? "UTM" : "UTSC";
        if (!weeks.start) {
          const teachingWeek = relativeStart(text, section);
          if (teachingWeek) weeks.teachingWeek = teachingWeek;
        }
        if (takesTurns && (section.teachMethod === "TUT" || section.teachMethod === "PRA")) {
          weeks.rotation = { offering: course.code + course.sectionCode, method: section.teachMethod };
        }
      }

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

      let weeklyStart: string | null | undefined;
      if (!weeks && meeting.repetitionTime === "ONCE_A_WEEK") {
        if (limitedPractical) weeklyStart = null;
        else if (utsc) weeklyStart = groupStart ?? commonWeeklyStart(text, section, meeting.sessionCode);
      }
      if (weeklyStart === previousStart && Boolean(held) === Boolean(reservedTest) &&
          JSON.stringify(weeks) === JSON.stringify(stored ?? null)) {
        return meeting;
      }

      changed = true;
      if (reservedTest) return { ...asPublished, reservedTest: true };
      if (weeklyStart !== undefined) return { ...asPublished, weeklyStart };
      return weeks ? { ...asPublished, alternateWeeks: weeks } : asPublished;
    });

    return {
      ...publishedSection, meetingTimes,
      ...(requiredPractical && { requiredPractical }),
      ...(recommendedPartner && { recommendedPartner }),
    };
  });

  return changed ? { ...course, sections } : course;
}

function requiredPracticals(text: string): Map<string, string> {
  const pairs = new Map<string, string>();
  const pattern = /\benrol in (TUT\d{4}) must enrol in (PRA\d{4})\b/gi;
  for (const [, tutorial, practical] of text.matchAll(pattern)) {
    pairs.set(tutorial!.toUpperCase(), practical!.toUpperCase());
  }
  return pairs;
}

function recommendedPairs(text: string): Map<string, string> {
  const pairs = new Map<string, string>();
  const pair = String.raw`PRA\d{4} (?:&|and) TUT\d{4}`;
  const advice = new RegExp(`\\bshould enroll? in either (${pair}) or (${pair})\\b`, "i").exec(text);
  for (const named of advice?.slice(1) ?? []) {
    const [practical, tutorial] = named.toUpperCase().split(/ (?:&|AND) /);
    pairs.set(practical!, tutorial!);
    pairs.set(tutorial!, practical!);
  }
  return pairs;
}

const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function testWindowKey(meeting: MeetingTime): string {
  return [DAYS[meeting.start.day]!.toLowerCase(), meeting.start.millisofday, meeting.end.millisofday].join("/");
}

/** Some lectures omit the note that reserves the same window for ALL sections. */
function commonTestWindows(course: Course): Set<string> {
  const allSections = course.sections.flatMap((section) => section.notes ?? []);
  return new Set([...testWindows(course.notes), ...testWindows(allSections, true)]);
}

function testWindows(notes: readonly Note[], commonOnly = false): Set<string> {
  const windows = new Set<string>();
  const millis = (h: string, m: string) => (Number(h) * 60 + Number(m)) * 60_000;
  const pattern = /\b(\w+day) (\d{1,2}):(\d\d) to (\d{1,2}):(\d\d) is reserved for Tests\/Quizzes( for ALL sections)?/gi;
  for (const note of notes) {
    for (const [, day, h1, m1, h2, m2, all] of stripHtml(note.content).matchAll(pattern)) {
      if (commonOnly && !all) continue;
      windows.add([day!.toLowerCase(), millis(h1!, m1!), millis(h2!, m2!)].join("/"));
    }
  }
  return windows;
}

/** The parity can qualify several methods ("Odd labs and tutorials"). */
function scarboroughStart(text: string, section: Section, meeting: MeetingTime): string | null {
  if (!/^\d+$/.test(section.sectionNumber)) return null;
  const parity = Number(section.sectionNumber) % 2 ? "odd" : "even";
  const pattern = new RegExp(
    `\\b${parity}(?:[- ]numbered)? (${ANY_METHOD}(?:(?: and | & )${ANY_METHOD})*)` +
      `(?:(?!\\b(?:odd|even)\\b)[^.;]){0,70}?week of (${DATE})`, "gi",
  );
  const dates = [...text.matchAll(pattern)]
    .filter((match) => methodsNamedLast(match[1]!).includes(section.teachMethod))
    .map((match) => match[2]!);
  return dates.length === 1 ? weeksInTerm(dates, meeting.sessionCode)[0] ?? null : null;
}

const WEEKLY_START = new RegExp(
  `\\b(${METHOD_LIST.source}|practicums?) (?:sessions? |component )?(?:will )?` +
    `(?:starts?|begins?|beginning) (?:in )?(?:the )?` +
    `(?:week of (${DATE})|(first|second|third|fourth|\\d+(?:st|nd|rd|th)) week|week (\\d+))\\b`,
  "i",
);

/** Only a method-wide start applies to weekly sections without their own group date. */
function commonWeeklyStart(text: string, section: Section, session: string): string | null | undefined {
  const starts = new Set<string | null>();
  for (const clause of text.split(/[.;:•]/)) {
    if (ADVICE.test(clause) || /\b(?:odd|even|except|only|some|or)\b/i.test(clause)) continue;
    const match = WEEKLY_START.exec(clause);
    if (!match) continue;
    const [, group, date, ordinal, number] = match;
    const methods = /^practicum/i.test(group!) ? ["PRA"] : methodsNamedLast(group!);
    if (!methods.includes(section.teachMethod)) continue;
    if (date) {
      starts.add(weeksInTerm([date], session)[0] ?? null);
    } else {
      starts.add(teachingWeekMonday(session, weekNumber(ordinal ?? number!)));
    }
  }
  if (starts.size > 1) return null;
  return starts.values().next().value;
}

// The first four weeks precede the campus-specific breaks. Fall starts on
// Tuesday, so the Monday of week two is six days after classes begin.
function teachingWeekMonday(session: string, week: number): string | null {
  const term = session === FALL_2026 ? "fall" : session === WINTER_2027 ? "winter" : null;
  if (!term || week < 1 || week > 4) return null;
  const { start } = TERM_DATE_BOUNDS[term];
  return addDays(start, 1 - new Date(start).getUTCDay() + 7 * (week - 1));
}

function weekNumber(ordinal: string): number {
  const ordinals = ["first", "second", "third", "fourth"];
  return ordinals.indexOf(ordinal.toLowerCase()) + 1 || Number.parseInt(ordinal, 10);
}

/** A relative start can prove a shared week without supplying a calendar date. */
function relativeStart(text: string, section: Section): number | null {
  const groupRange = String.raw`(PRA|TUT|LEC)(\d{4})(?:\s*[-–]\s*\1?(\d{4}))?`;
  const pattern = new RegExp(
    `\\b(?:${groupRange}|(${ANY_METHOD})) (?:sessions? )?(?:start|begin)s? (?:in )?(?:the )?` +
      `(first|second|third|fourth|\\d+(?:st|nd|rd|th)) week of (?:classes|term)\\b`, "gi",
  );
  for (const [, method, low, high, group, ordinal] of text.matchAll(pattern)) {
    if (low) {
      if (method!.toUpperCase() !== section.teachMethod ||
          section.sectionNumber < low || section.sectionNumber > (high ?? low)) continue;
    } else if (!methodsNamedLast(group!).includes(section.teachMethod)) continue;
    return weekNumber(ordinal!);
  }
  return null;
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
