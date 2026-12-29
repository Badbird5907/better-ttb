import { isEngineeringProgram } from "@better-ttb/shared";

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

export type CatalogKey = CalendarYear | "engineering";

export function programCatalogKey(id: string): CatalogKey {
  return isEngineeringProgram(id) ? "engineering" : programYear(id);
}
