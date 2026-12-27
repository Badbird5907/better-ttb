/** Only these editions have local data. Never turn an arbitrary saved id into a URL. */
export const CALENDAR_YEARS = [
  "2026-27",
  "2025-26",
  "2024-25",
  "2023-24",
  "2022-23",
  "2021-22",
  "2020-21",
  "2019-20",
  "2018-19",
] as const;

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

// IDs without a suffix predate calendar selection. Keep their original keys
// for both local storage and synced manual checks, including after a switch back.
export function programKey(id: string): string {
  return id.replace(/@\d{4}-\d{2}$/, "");
}

export function programYear(id: string): CalendarYear {
  return CALENDAR_YEARS.find((year) => id.endsWith(`@${year}`)) ?? CURRENT_CALENDAR;
}

export function programInYear(id: string, year: CalendarYear): string {
  const key = programKey(id);
  return year === CURRENT_CALENDAR ? key : `${key}@${year}`;
}

export type CatalogKey = CalendarYear | "engineering";

export function isEngineeringProgram(id: string): boolean {
  return /^AE[A-Z0-9]+$/.test(programKey(id));
}

export function programCatalogKey(id: string): CatalogKey {
  return isEngineeringProgram(id) ? "engineering" : programYear(id);
}
