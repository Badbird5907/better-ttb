import { isEngineeringProgram, type DegreeProgram } from "@better-ttb/shared";

import type { Faculty } from "@/stores/term";

import { CALENDAR_YEARS } from "./calendar-years";

export { CALENDAR_YEARS, isEngineeringProgram };

export type CalendarYear = (typeof CALENDAR_YEARS)[number];
export const CURRENT_CALENDAR = CALENDAR_YEARS[0];

export function calendarLabel(year: CalendarYear): string {
  return year.replace("-", "–");
}

/** The March–September program intake follows the calendar ending that year.
 * https://artsci.calendar.utoronto.ca/how-calendar-changes */
export function programIntake(year: CalendarYear): string {
  return `Mar–Sep ${Number(year.slice(0, 4)) + 1}`;
}

/**
 * Arts & Science ids saved without a year mean this calendar, forever. It was
 * the newest one when they were saved, and following the newest would hand those
 * students next year's requirements. Local storage and synced accounts hold
 * these ids and use them as keys for manual checks.
 */
const UNDATED_CALENDAR: CalendarYear = "2026-27";

/** Engineering, UTM and UTSC each keep one undated catalogue, refreshed in place. */
const SINGLE_CATALOGUE = /^(?:AE|ER|SC)[A-Z0-9-]+$/;

export function programKey(id: string): string {
  return id.replace(/@\d{4}-\d{2}$/, "");
}

export function programYear(id: string): CalendarYear {
  return CALENDAR_YEARS.find((year) => id.endsWith(`@${year}`)) ??
    (SINGLE_CATALOGUE.test(id) ? CURRENT_CALENDAR : UNDATED_CALENDAR);
}

export function programInYear(id: string, year: CalendarYear): string {
  const key = programKey(id);
  return year === UNDATED_CALENDAR || SINGLE_CATALOGUE.test(key) ? key : `${key}@${year}`;
}

const FOCUS_CODE = /\b[A-Z]{2}FOC\d{4}[A-Z0-9]*\b/gi;

/** A focus's code. One shared by several programs has a code for each of them instead. */
export function focusCodes({ type, code, enrolmentRawHtml }: DegreeProgram): string[] {
  if (type !== "focus") return [];
  return code ? [code] : enrolmentRawHtml?.match(FOCUS_CODE) ?? [];
}

/**
 * The same program in the given year's catalogue. A shared focus is listed by
 * page name, but some years list it by the code of one parent program.
 */
export function programEdition(
  program: DegreeProgram,
  year: CalendarYear,
  catalogue: readonly DegreeProgram[],
): DegreeProgram | undefined {
  const id = programInYear(program.id, year);
  const own = catalogue.find((entry) => entry.id === id);
  if (own) return own;
  const codes = focusCodes(program);
  const listed = catalogue.filter((entry) => focusCodes(entry).some((code) => codes.includes(code)));
  // With an entry for each parent, we can't tell which one applies.
  return listed.length === 1 ? listed[0] : undefined;
}

export type CatalogKey = CalendarYear | "engineering" | "utm" | "utsc";

export function facultyCatalog(faculty: Faculty, year: CalendarYear = CURRENT_CALENDAR): CatalogKey {
  return ({ ARTSC: year, APSC: "engineering", ERIN: "utm", SCAR: "utsc" } as const)[faculty];
}

export function programFaculty(id: string): Faculty {
  if (isEngineeringProgram(id)) return "APSC";
  if (/^ER[A-Z0-9-]+$/.test(id)) return "ERIN";
  if (/^SC[A-Z0-9-]+$/.test(id)) return "SCAR";
  return "ARTSC";
}

export function programCatalogKey(id: string): CatalogKey {
  return facultyCatalog(programFaculty(id), programYear(id));
}
