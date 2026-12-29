const SEASON = "(?:FALL|AUTUMN|WINTER|SPRING|SUMMER)";
const SEASONS = `\\b${SEASON}(?: ?[-–—/&] ?${SEASON})?`;
const MONTH =
  "\\b(?:JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEPT?(?:EMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)\\b";
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
const YEAR = "(?:1[5-9]|20)\\d{2}";
// "41%", "41.5" and "41/100" are marks whatever comes before them.
const END = "\\b(?!\\.\\d|%|/100)";

// "Fall 23", but not "2024 Fall 23" or a number in a column of its own. Those
// are marks.
const SHORT_YEAR = new RegExp(
  `(?<!\\b${YEAR}(?:[-–—/]\\d{2,4})? ?(?:${SEASON} ?[-–—/&] ?)?)${SEASONS}[ -]?['’]?(\\d{2})(?:[-–—/]\\d{2})?${END}`,
  "gi",
);
const YEARS = new RegExp(
  `\\b(?:(${YEAR}) ?[-–—/] ?(\\d{2}|\\d{4})|(\\d{2})[-–—/](\\d{2}))\\b(?![-/]\\d)`,
  "g",
);

const LABEL = new RegExp(
  [
    // 2024, 20249, 2024F, F2024, 2024-09-05, 09/2024, F24, '24
    `\\b(?:[0-3]?\\d[-/]){0,2}(?:FW|[FSWY])?${YEAR}(?:[1-9FSWY]|(?:[-/]${DAY}){1,2})?\\b`,
    "(?:\\b(?:FW|[FSWY])|(?<!\\w)['’])\\d{2}\\b",
    SEASONS,
    "\\b(?:TERM|SEMESTER|SESSION)\\b(?: [1-3]\\b)?",
    `${MONTH}\\.?(?: ${DAY}(?:ST|ND|RD|TH)?${END})?`,
    // A time, but not the end of "0.50:84".
    "(?<![\\w.])(?:[01]?\\d|2[0-4]):[0-5]\\d\\b",
    // A dash or colon with spaces around it starts another column, which can hold
    // the mark: "CSC099Y1 - First-Year - 41".
    `\\b(?:LEC|TUT|PRA|SEC|SECTION|ROOM)(?: ?[.#]? ?|-)\\d{1,4}${END}`,
    `\\bYEAR[ -]?[1-5]${END}`,
    // Sections before 2018: L0101, T0201
    "\\b[LTP]\\d{4}\\b",
    "\\b\\d{1,3} (?:SEATS|SPOTS|PEOPLE|STUDENTS|HOURS|WEEKS)\\b",
    // High school, unless a letter after it shows that it's a mark.
    `\\bGRADE 1[0-2]${END}(?![ ,(/]*[A-F]\\b)`,
  ].join("|"),
  "gi",
);

/**
 * Blanks terms, dates, sections and the like. They come before or after a mark,
 * and hold numbers that aren't one. The length and the columns stay the same.
 */
export function blankLabels(text: string): string {
  const thisYear = new Date().getFullYear() % 100;
  // One "Winter 84" shows that this student writes marks after the terms.
  const hasShortYears = [...text.matchAll(SHORT_YEAR)].every(([, year]) => Number(year) <= thisYear);

  return (hasShortYears ? text.replace(SHORT_YEAR, blank) : text)
    .replace(YEARS, (range, year?: string, end?: string, shortYear?: string, shortEnd?: string) => {
      // "2023 - 24" and "23-24" are school years and "1939-45" is part of a
      // title, but "2024 - 41" is a year and a mark.
      const from = Number(year ?? shortYear) % 100;
      const isSchoolYear = from <= thisYear && Number(end ?? shortEnd) % 100 === from + 1;

      return (year?.startsWith("1") ? /\d[-–—/]\d/.test(range) : isSchoolYear)
        ? blank(range)
        : range;
    })
    .replace(LABEL, blank);
}

function blank(text: string): string {
  return " ".repeat(text.length);
}
