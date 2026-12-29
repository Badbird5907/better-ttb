import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import {
  isEngineeringProgram,
  programCheckKeys,
  programClauseKey,
  type DegreeProgram,
  type ProgramClause,
} from "./programs";

interface Row {
  clause: ProgramClause;
  position: string;
  /** Where its manual check is saved. */
  key: string;
  /** Section heading, wording, and which copy it is when a row repeats. */
  identity: string;
}

function rowsOf(program: DegreeProgram | undefined): Row[] {
  const copies = new Map<string, number>();
  const keys = program && programCheckKeys(program);
  return (program?.completion?.sections ?? []).flatMap((section, sectionIndex) =>
    section.clauses.map((clause, clauseIndex) => {
      const wording = JSON.stringify([section.label, clause.text]);
      const copy = copies.get(wording) ?? 0;
      copies.set(wording, copy + 1);
      const position = programClauseKey(sectionIndex, clauseIndex);
      return {
        clause,
        position,
        key: keys!.get(position)!,
        identity: `${copy}:${wording}`,
      };
    }),
  );
}

/**
 * Whether the calendar's page is unchanged and a parser change left every row
 * in its place. A new last section is fine.
 */
function sameRows(was: DegreeProgram | undefined, now: DegreeProgram): boolean {
  const next = now.completion;
  return !!was?.completion && was.completion.rawHtml === next?.rawHtml &&
    was.completion.sections.every((section, index) =>
      section.clauses.length === next.sections[index]?.clauses.length);
}

/**
 * Keeps saved manual checks on the requirement the student ticked when a
 * catalogue is refreshed in place.
 *
 * Checks are saved in local storage and synced accounts under a row's position,
 * such as "1.3", or for Engineering under a hash of the whole row. The refreshed
 * catalogue therefore carries the keys: a requirement that is still there keeps
 * the key it had, wherever it moved and however it is read now. One that is new
 * or reworded gets a key made from its wording. It never takes over a position,
 * because a check may already be saved there for something else.
 * Printing a row differently after a parser change isn't rewording it.
 *
 * Sets `checkKey` on `next` only where the row's own key would be another one.
 * Returns how many requirements are new or reworded, so need checking again.
 */
export function keepCheckKeys(
  previous: readonly DegreeProgram[],
  next: readonly DegreeProgram[],
): number {
  const before = new Map(previous.map((program) => [program.id, program]));
  let fresh = 0;

  for (const program of next) {
    const shipped = before.get(program.id);
    const old = rowsOf(shipped);
    for (const section of program.completion?.sections ?? []) {
      for (const clause of section.clauses) delete clause.checkKey;
    }
    const rows = rowsOf(program);
    const keys = new Map<Row, string>();

    const match = (same: (was: Row, now: Row) => boolean): void => {
      for (const row of rows) {
        const index = keys.has(row) ? -1 : old.findIndex((was) => same(was, row));
        const [was] = index < 0 ? [] : old.splice(index, 1);
        if (was) keys.set(row, was.key);
      }
    };
    match((was, now) => was.identity === now.identity);
    // The same words in the same place, under a heading that changed.
    match((was, now) => was.position === now.position && was.clause.text === now.clause.text);
    if (sameRows(shipped, program)) {
      match((was, now) =>
        was.position === now.position && was.clause.courses.join() === now.clause.courses.join());
    }

    const kept = new Set(keys.values());
    for (const row of rows) {
      let key = keys.get(row);
      if (key === undefined) {
        if (!row.clause.advisory) fresh += 1;
        key = isEngineeringProgram(program.id) && !kept.has(row.key)
          ? row.key
          : `t:${bytesToHex(sha256(new TextEncoder().encode(row.identity))).slice(0, 16)}`;
      }
      if (key !== row.key) row.clause.checkKey = key;
    }
  }

  return fresh;
}
