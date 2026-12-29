/** The spelling of a course code, for the patterns that look for one. */

// UofT course codes: 3 or 4 letters, then 2-3 digits (UTSC/UTM 4-letter codes
// use 2 digits, e.g. CSCC69H3), a session length H/Y, and a campus digit.
export const CODE = "[A-Z]{3,4}\\d{2,3}[HY]\\d";

export const CODE_LIST = `${CODE}(?:(?:\\s*[,/]?\\s*(?:and|or)\\s+|\\s*[,/]\\s*)${CODE})*`;
