import {
  completionIsFullyTyped,
  inferProgramType,
  scopeProgramPools,
  type DegreeProgram,
  type ProgramCompletion,
} from "../packages/shared/src/programs";
import { utmRequirements } from "./campus-utm";
import { utmEntries, type UtmEntry } from "./campus-utm-entry";
import { manual, row } from "./campus-utm-lists";
import { utscProgramName, utscRequirements } from "./campus-utsc";

export type Campus = "utm" | "utsc";

type Html = { value: string } | null;

/** The fields of one program record in the UTM and UTSC calendar feeds. */
export interface CampusRecord {
  drupal_internal__nid: number;
  title: string;
  changed: string;
  path: { alias: string };
  field_post_code: string;
  body?: Html;
  field_description?: Html;
  field_program_note?: Html;
  field_sections?: string[];
  field_program_area?: string[];
  field_completion_req?: Html;
  field_completion_requirements?: Html;
  field_enrolment_requirements?: Html;
  field_admission_requirements?: Html;
}

function utmCompletion(raw: string, note?: string, entry?: UtmEntry | null): ProgramCompletion {
  if (entry === null) {
    // The lists belong to separate intakes. Never combine them or inherit a saved course check.
    const rawHtml = note ? raw + "\n" + note : raw;
    const check = manual("Confirm the requirements for your entry year in the original calendar below.");
    check.courses = row(rawHtml).courses;
    check.checkKey = "utm-intake";
    return {
      rawHtml, totalCredits: null, confidence: "none",
      sections: [{ label: null, credits: null, clauses: [check] }],
    };
  }
  const completion = utmRequirements(raw, note, entry);
  for (const section of completion.sections) {
    for (const clause of section.clauses) {
      if (/^Writing Recommendation:/i.test(clause.text)) {
        clause.advisory = true;
        clause.req = null;
        clause.credits = null;
      }
    }
  }
  if (completion.confidence === "full" && !completionIsFullyTyped(completion)) completion.confidence = "partial";
  return completion;
}

// Some Mississauga programs announce suspended admissions only in the
// description. Keep the full notice, including the terms for current students.
function enrolmentHtml(site: Campus, record: CampusRecord): string | null {
  const description = site === "utm" ? record.field_description?.value : null;
  const notice = description?.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi)
    ?.find(paragraph => /administratively suspended/i.test(paragraph));
  return [notice, record.field_enrolment_requirements?.value, record.field_admission_requirements?.value]
    .filter(Boolean).join("\n") || null;
}

/** The entry under the official id, including for students already enrolled. */
export function campusProgram(site: Campus, record: CampusRecord): DegreeProgram {
  return campusPrograms(site, record)[0]!;
}

/** One calendar page can list separate requirements for two intakes. */
export function campusPrograms(site: Campus, record: CampusRecord, warn?: (message: string) => void): DegreeProgram[] {
  const prefix = site === "utm" ? "ER" : "SC";
  const rawCode = record.field_post_code.trim();
  const code = rawCode.startsWith(prefix) ? rawCode : null;
  const id = code?.replace(/\s/g, "") ?? prefix + "-" + record.drupal_internal__nid;
  const type = inferProgramType(record.title);
  const raw = (record.field_completion_req ?? record.field_completion_requirements)?.value;
  const alias = record.path.alias;
  if (!type || !raw || !alias?.startsWith("/")) {
    throw new Error(`Check ${site} program ${code} (${record.title})`);
  }

  const entries = site === "utm" ? utmEntries(raw) : undefined;
  if (entries === null) warn?.(`Review UTM entry requirements for ${id} (${alias}). Kept the entire page.`);
  const title = record.title.trim();
  const display = code && title.endsWith(code) ? title.slice(0, -code.length).replace(/\s*[-–]\s*$/, "") : title;
  const degreeName = display.match(/\((Arts|Science)\)$/i)?.[1]?.toLowerCase();
  const degree = degreeName === "science" || degreeName === "arts" ? degreeName : null;
  const name = site === "utsc" ? utscProgramName(display, type) : display.replace(/\s*\((Arts|Science)\)$/i, "");
  const areas = site === "utm" ? record.field_sections : record.field_program_area;
  const common: Omit<DegreeProgram, "id" | "name" | "completion" | "courseCodes"> = {
    code, type, title, degree,
    slug: alias.split("/").pop()!,
    url: `https://${site}.calendar.utoronto.ca${alias}`,
    changed: record.changed,
    sections: (areas ?? []).map(area => area.replace(/Co~op/gi, "Co-op")),
    enrolmentRawHtml: enrolmentHtml(site, record),
  };
  // Keep null (unknown intake) distinct from undefined (no intake split).
  const intakes = Array.isArray(entries) ? entries : [entries];
  return intakes.map(entry => {
    const completion = site === "utsc"
      ? utscRequirements(raw, record.body?.value)
      : utmCompletion(raw, record.field_program_note?.value, entry);
    scopeProgramPools(completion, site === "utsc" ? "3" : "5");
    return {
      ...common,
      id: id + (entry?.suffix ?? ""),
      name: entry ? `${name.replace(" - ", " ")} (${entry.condition})` : name,
      completion,
      courseCodes: [...new Set(completion.sections.flatMap(s => s.clauses.flatMap(c => c.courses)))].sort(),
    };
  });
}
