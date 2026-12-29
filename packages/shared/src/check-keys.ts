import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { programClauseKey, type DegreeProgram, type ProgramClause } from "./programs";

interface Row {
  clause: ProgramClause;
  position: string;
  /** Section heading, wording, and which copy it is when a row repeats. */
  identity: string;
}

function rowsOf(program: DegreeProgram | undefined): Row[] {
  const copies = new Map<string, number>();
  return (program?.completion?.sections ?? []).flatMap((section, sectionIndex) =>
    section.clauses.map((clause, clauseIndex) => {
      const wording = JSON.stringify([section.label, clause.text]);
      const copy = copies.get(wording) ?? 0;
      copies.set(wording, copy + 1);
      return {
        clause,
        position: programClauseKey(sectionIndex, clauseIndex),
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
 * Checks are saved under a row's position, such as "1.3", in local storage and
 * synced accounts. The refreshed catalogue therefore carries the keys: a
 * requirement that is still there keeps the key it had, wherever it moved. One
 * that is new or reworded gets a key made from its wording. It never takes over
 * a position, because a check may already be saved there for something else.
 * Printing a row differently after a parser change isn't rewording it.
 *
 * Sets `checkKey` on `next` only where the key isn't the row's own position.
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
    const rows = rowsOf(program);
    const keys = new Map<Row, string>();

    const match = (same: (was: Row, now: Row) => boolean): void => {
      for (const row of rows) {
        const index = keys.has(row) ? -1 : old.findIndex((was) => same(was, row));
        const [was] = index < 0 ? [] : old.splice(index, 1);
        if (was) keys.set(row, was.clause.checkKey ?? was.position);
      }
    };
    match((was, now) => was.identity === now.identity);
    // The same words in the same place, under a heading that changed.
    match((was, now) => was.position === now.position && was.clause.text === now.clause.text);
    if (sameRows(shipped, program)) {
      match((was, now) =>
        was.position === now.position && was.clause.courses.join() === now.clause.courses.join());
    }

    for (const row of rows) {
      const key = keys.get(row) ??
        `t:${bytesToHex(sha256(new TextEncoder().encode(row.identity))).slice(0, 16)}`;
      if (!keys.has(row) && !row.clause.advisory) fresh += 1;
      if (key === row.position) delete row.clause.checkKey;
      else row.clause.checkKey = key;
    }
  }

  return fresh;
}
