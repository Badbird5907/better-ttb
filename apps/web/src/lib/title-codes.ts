const CODE = "[A-Z]{3}(?:\\d{3}|[A-D]\\d{2}|\\s\\d{3})(?:\\s?[HY]\\d?)?";
const OLD_NAME = "\\b(?:formerly|formally|previously)";

const TITLE_CODE = new RegExp(
  `\\((?=[^()\\n]*\\b${CODE}\\b)(?=[^()\\n]*(?:${OLD_NAME}|\\btransfer)\\b)[^()\\n]*\\)` +
    `|${OLD_NAME}\\s+${CODE}\\b`,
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
