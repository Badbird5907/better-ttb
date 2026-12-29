const CODE = "[A-Z]{3}(?:\\d{3}|[A-D]\\d{2}|\\s\\d{3})(?:\\s?[HY]\\d?)?\\b";
// The code comes straight after the word, unlike in "previously took STA130H1".
// One with a mark of its own is a course too: "(previously STA130H1 70)".
const FORMER = "\\b(?:formerly|formally|previously|replaces|replacing)\\s+";
const MENTION = `${FORMER}${CODE}(?![^()\\n]*\\s\\d{2,3}%?[^()\\n\\d]*\\))`;

const TITLE_CODE = new RegExp(
  [
    `\\(${MENTION}[^()\\n]*\\)`,
    // The same without the closing parenthesis, or without both but after the
    // words of a title. A number since the course's own code would mean the title
    // is over: "CSC207H1 84, previously STA130H1".
    `${MENTION}(?<=(?:\\(|[HY]\\d\\b[^\\d\\n]*[A-Z]{4}[^\\d\\n]*)${FORMER}${CODE})`,
  ].join("|"),
  "gi",
);

/**
 * Blanks the former codes in course titles, as in "Gender Relations (formerly
 * SOC365Y1)". They aren't courses the student listed. The length stays the same.
 */
export function blankTitleCodes(text: string): string {
  return text.replace(TITLE_CODE, (mention) => " ".repeat(mention.length));
}
