import data from "./engineering-supplements.json";

export const engineeringOverview = data.overview;

const programs = new Map(Object.entries(data.programs));
const hss = new Set(Object.values(data.programs).flatMap((page) => page.hss));
const cs = new Set(Object.values(data.programs).flatMap((page) => page.cs));

/** Faculty lists are discovery aids. Only the calendar drives automatic credit. */
export function engineeringSupplement(programId: string) {
  const page = programs.get(programId);
  if (!page) return undefined;
  const notes: string[] = [...page.notes];
  if (programId === "AEMINBUS")
    notes.unshift("The minor page says all Engineering undergraduates may enrol. Check eligibility with the Faculty. " + engineeringOverview.business);
  const policy = programId.startsWith("AEMIN") ? engineeringOverview.minor : engineeringOverview.certificate;
  notes.push(
    `In general, up to ${policy.coreCredits} credit can overlap with core requirements. The limit for approved transfer credit is ${policy.transferCredits} FCE.`,
    policy.approval,
    engineeringOverview.sharing,
  );
  if (page.notes.some((line) => /thesis|design project/i.test(line))) notes.push(policy.project);
  return { ...page, policy, codes: [...new Set(page.lists.flatMap((list) => list.codes))], notes };
}

/** HSS is a subset of CS. Other categories still come from the timetable. */
export function supplementalElectiveTypes(code: string): string[] {
  if (hss.has(code)) return ["CS", "HSS"];
  return cs.has(code) ? ["CS"] : [];
}
