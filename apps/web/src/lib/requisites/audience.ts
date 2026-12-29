/** Match whole faculty names. A program such as Civil Engineering is narrower. */
export function facultyFor(label: string): string | undefined {
  const name = label
    .replace(/^(?:(?:pre|co)-?requisites? )?for /i, "")
    .replace(/^students (?:enrolled )?in (?:the )?/i, "")
    .replace(/^faculty of /i, "")
    .replace(/ students$/i, "")
    .replace(/ & /g, " and ");
  if (/^(?:APSC|FASE|(?:Applied Science and )?Engineering)$/i.test(name)) return "APSC";
  if (/^(?:ARTSC|A&S|Arts and Science)$/i.test(name)) return "ARTSC";
  if (/^(?:ERIN|UTM|U of T Mississauga)$/i.test(name)) return "ERIN";
  if (/^(?:SCAR|UTSC|U of T Scarborough)$/i.test(name)) return "SCAR";
  return undefined;
}
