const CODE = "[A-Z]{3}(?:\\d{3}|[A-D]\\d{2}|\\s\\d{3})(?:\\s?[HY]\\d?)?";
const FORMER = "\\b(?:formerly|formally|previously|replaces|replacing)";
const MENTION = `${FORMER}\\s+${CODE}\\b`;

const TITLE_CODE = new RegExp(
  [
    `\\(${FORMER}\\s[^()\\n]*\\b${CODE}\\b[^()\\n]*\\)`,
    // Without a closing parenthesis, or any at all. A number since the course's
    // own code would mean the title is over: "CSC207H1 84, previously STA130H1".
    `${MENTION}(?<=(?:\\(|[HY]\\d\\b[^\\d\\n]*)${MENTION})`,
    // Engineering's wording. A student's own transfer credit has a full code.
    `\\([A-Z]{3}\\s?\\d{3}\\s+transfer\\)`,
  ].join("|"),
  "gi",
);

/**
 * Blanks the codes a course title gives for other courses, as in "Gender
 * Relations (formerly SOC365Y1)" or "Calculus I (APS162 transfer)". They aren't
 * courses the student listed. The length stays the same.
 */
export function blankTitleCodes(text: string): string {
  return text.replace(TITLE_CODE, (mention) => " ".repeat(mention.length));
}
