import type { DegreeProgram } from "@better-ttb/shared";

import { isEngineeringProgram, programKey } from "./calendar";
import { engineeringSupplement } from "./engineering-supplements";
import { admissionsSuspended } from "./filter";

export function isMinor({ type }: Pick<DegreeProgram, "type">): boolean {
  return type === "minor" || type === "certificate";
}

/**
 * Who can't take each one, from the conditions in the 2026-27 Engineering
 * calendar and the Faculty's minors pages.
 */
const CLOSED_TO: Readonly<Record<string, readonly string[]>> = {
  AEMINAIEN: ["AEESCBASEL"],
  AEMINBIO: ["AEESCBASET"],
  AEMINBME: ["AEESCBASET"],
  AEMINBUS: ["AEESCBASEF"],
  AEMINENR: ["AEESCBASEJ"],
  AEMINRAM: ["AEESCBASEZ"],
  AECERAIEN: ["AEESCBASEL", "AEESCBASEZ"],
  AECERMINR: ["AELMEBASC"],
};

/** Only one from each group can go on a transcript. */
const ONE_OF = [
  ["AEMINBUS", "AECERBUS", "AECERENTR"],
  ["AEMINAIEN", "AECERAIEN"],
];

/** Why a minor or certificate can't be taken with the other programs, or null. */
export function minorConflict(
  minor: DegreeProgram,
  selected: readonly Pick<DegreeProgram, "id" | "name">[],
): string | null {
  if (/closed to new enrol/i.test(minor.name)) return "Closed to new students";
  if (admissionsSuspended(minor)) return "Admissions suspended";
  const id = programKey(minor.id);
  const major = selected.find((program) => CLOSED_TO[id]?.includes(programKey(program.id)));
  if (major) return `Not open to ${major.name}`;
  const group = ONE_OF.find((ids) => ids.includes(id));
  const other = selected.find((program) => {
    const key = programKey(program.id);
    return key !== id && group?.includes(key);
  });
  return other ? `Can’t be combined with ${other.name}` : null;
}

/** Conditions the course lists can't check, and where to read them. */
export function minorConditions(minor: DegreeProgram) {
  const page = isEngineeringProgram(minor.id) ? engineeringSupplement(programKey(minor.id)) : undefined;
  return { url: page?.url ?? minor.url, notes: page?.notes ?? [], codes: page?.codes ?? [] };
}
