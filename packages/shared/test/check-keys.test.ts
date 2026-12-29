import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { keepCheckKeys } from "../src/check-keys";
import {
  evaluateProgram,
  parseCompletionRequirements,
  type DegreeProgram,
  type ProgramCatalog,
} from "../src/programs";

const program = (html: string | null, id = "ASSPE1536"): DegreeProgram =>
  ({ id, completion: html === null ? null : parseCompletionRequirements(html) }) as DegreeProgram;

const page = (...rows: string[]): string => rows.map((row, index) => `<p>${index + 1}. ${row}</p>`).join("");

/** The next refresh of the same calendar. */
function refresh(previous: DegreeProgram, html: string): DegreeProgram {
  const next = program(html);
  keepCheckKeys([previous], [next]);
  return next;
}

/** The key saved when a student ticks the row with this text. */
function keyOf(subject: DegreeProgram, text: string): string {
  const { clauses } = evaluateProgram(subject, {}, new Set());
  for (const [i, section] of subject.completion!.sections.entries()) {
    const j = section.clauses.findIndex((clause) => clause.text.includes(text));
    if (j >= 0) return clauses[`${i}.${j}`]!.overrideKey;
  }
  throw new Error(`No row with ${text}`);
}

/** The rows shown as ticked for these saved keys. */
const ticked = (subject: DegreeProgram, ...saved: string[]): string[] =>
  Object.entries(evaluateProgram(subject, {}, new Set(saved)).clauses)
    .filter(([, clause]) => clause.manual)
    .map(([position]) => {
      const [i, j] = position.split(".").map(Number);
      return subject.completion!.sections[i!]!.clauses[j!]!.text;
    });

// Rows of the Industrial Relations & Human Resources Specialist (ASSPE1536).
const CORE = "All of IRE242H1, IRE244H1, IRE260H1, IRE339H1";
const CHOICE = "0.5 credit from IRE379H1 or IRW220H1";
const ADDED = "0.5 credit from IRE446H1/ IRE447H1/ IRE472H1";

describe("manual checks after a calendar refresh", () => {
  it("stay on their requirement when a row is added above it", () => {
    const shipped = program(page(CORE, CHOICE));
    const saved = keyOf(shipped, "IRE379H1");
    expect(saved).toBe("0.1");

    const next = refresh(shipped, page(CORE, ADDED, CHOICE));
    expect(ticked(next, saved)).toEqual([expect.stringContaining("IRE379H1")]);
    // The new row can be ticked on its own, and never under a position.
    const added = keyOf(next, "IRE446H1");
    expect(added).toMatch(/^t:[0-9a-f]{16}$/);
    expect(ticked(next, added)).toEqual([expect.stringContaining("IRE446H1")]);
  });

  it("follow their requirement when rows are dropped or reordered", () => {
    const shipped = program(page(CORE, ADDED, CHOICE));
    expect(ticked(refresh(shipped, page(CORE, CHOICE)), keyOf(shipped, "IRE379H1")))
      .toEqual([expect.stringContaining("IRE379H1")]);
    expect(ticked(refresh(shipped, page(CHOICE, CORE)), keyOf(shipped, "IRE242H1")))
      .toEqual([expect.stringContaining("IRE242H1")]);
    // The dropped requirement's check applies to nothing.
    expect(ticked(refresh(shipped, page(CORE, CHOICE)), keyOf(shipped, "IRE446H1"))).toEqual([]);
  });

  it("need confirming again when the requirement is reworded", () => {
    const shipped = program(page(CORE, CHOICE));
    const next = refresh(shipped, page(CORE, "1.0 credit from IRE379H1 or IRW220H1"));
    expect(ticked(next, "0.0", "0.1")).toEqual([expect.stringContaining("IRE242H1")]);
  });

  it("stay when a parser change only prints an unchanged page differently", () => {
    // Refreshes that shipped: "5 credit from ITA202H1" became "0.5 credit from
    // ITA202H1", and "hmu225h1 / jmu210h1" became upper case.
    const html = page(CORE, "0.5 credit from ITA202H1", "HMU225H1/ JMU210H1");
    const shipped = program(html);
    const { clauses } = shipped.completion!.sections[0]!;
    clauses[1]!.text = clauses[1]!.text.replace("0.5", "5");
    clauses[2]!.text = clauses[2]!.text.toLowerCase();

    const next = refresh(shipped, html);
    expect(next.completion).toEqual(program(html).completion);
    expect(ticked(next, "0.1", "0.2")).toEqual([
      expect.stringContaining("0.5 credit from ITA202H1"), expect.stringContaining("HMU225H1"),
    ]);

    // The calendar itself making that change needs confirming.
    const reworded = refresh(program(html), html.replace("0.5 credit", "1.0 credit"));
    expect(ticked(reworded, "0.0", "0.1")).toEqual([expect.stringContaining("IRE242H1")]);
  });

  it("don't follow a row's place when a parser change splits or merges rows", () => {
    const html = page(CORE, CHOICE, ADDED);
    const readAs = (...rows: string[]): DegreeProgram => {
      const old = program(page(...rows));
      old.completion!.rawHtml = html;
      return old;
    };
    expect(ticked(refresh(readAs(CORE, `${CHOICE}; ${ADDED}`), html), "0.0", "0.1"))
      .toEqual([expect.stringContaining("IRE242H1")]);
    // As many rows as before, but the first was split and the last was missed.
    const shifted = refresh(readAs("All of IRE242H1, IRE244H1", "All of IRE260H1, IRE339H1", CHOICE), html);
    expect(ticked(shifted, "0.0", "0.1", "0.2")).toEqual([expect.stringContaining("IRE379H1")]);
  });

  it("are never handed to a later row in a position that was given up", () => {
    const shipped = program(page(CORE, CHOICE));
    const without = refresh(shipped, page(CORE));
    const later = refresh(without, page(CORE, ADDED));
    expect(ticked(later, "0.1")).toEqual([]);
    // Nor to a program that left the calendar and came back.
    keepCheckKeys([], [later]);
    expect(ticked(later, "0.0", "0.1")).toEqual([]);
  });

  it("keep working through several refreshes", () => {
    const first = refresh(program(page(CHOICE)), page(CORE, CHOICE));
    const core = keyOf(first, "IRE242H1");
    const second = refresh(first, page(ADDED, CORE, CHOICE));
    expect(ticked(second, "0.0", core)).toEqual([
      expect.stringContaining("IRE242H1"), expect.stringContaining("IRE379H1"),
    ]);
  });

  it("tell repeated rows apart and survive a heading being corrected", () => {
    const rows = "<p>1. 0.5 credit in art history</p><p>2. 0.5 credit in art history</p>";
    const shipped = program(`<h4>First Year</h4>${rows}`);
    const next = refresh(shipped, `<h4>First year</h4>${rows}`);
    expect(next.completion).toEqual(program(`<h4>First year</h4>${rows}`).completion);
    expect(ticked(next, "0.1")).toHaveLength(1);
  });

  it("stay on an Engineering rule that is only read differently", () => {
    // AECERCYSE. Engineering saves a hash of the whole rule, not its position.
    const text = "Choose two: APS360H1, ECE361H1, ECE444H1, ECE484H1, ECE568H1";
    const rules = (...texts: string[]): DegreeProgram => {
      const entry = program(page(...texts), "AECERCYSE");
      entry.completion!.sections[0]!.label = "Course requirements";
      return entry;
    };
    const shipped = rules(text, CORE);
    shipped.completion!.sections[0]!.clauses[0]!.req = { kind: "text", text };
    const saved = keyOf(shipped, "Choose two");
    expect(saved).toMatch(/^ae:[0-9a-f]{32}$/);

    const next = rules(ADDED, text, CORE);
    expect(ticked(next, saved)).toEqual([]);
    expect(keepCheckKeys([shipped], [next])).toBe(1);
    expect(ticked(next, saved)).toEqual([expect.stringContaining("Choose two")]);
    // Refreshing again keeps the key, and new wording gives it up.
    const again = rules(text, CORE);
    keepCheckKeys([next], [again]);
    expect(ticked(again, saved)).toHaveLength(1);
    const reworded = rules(text.replace("two", "three"), CORE);
    keepCheckKeys([again], [reworded]);
    expect(ticked(reworded, saved)).toEqual([]);
  });

  it("leave an unchanged catalogue exactly as it was", () => {
    const { programs } = shippedCatalogue();
    expect(keepCheckKeys(programs, programs)).toBe(0);
    expect(programs).toEqual(shippedCatalogue().programs);
  });

  it("all hold when every shipped program gains a first row", () => {
    const { programs } = shippedCatalogue();
    const next = shippedCatalogue().programs;
    for (const { completion } of next) {
      completion?.sections[0]?.clauses.unshift({
        index: null, text: "New first requirement", req: null, credits: null, courses: [], advisory: false,
      });
    }
    keepCheckKeys(programs, next);

    let checks = 0;
    next.forEach((entry, index) => {
      const was = programs[index]!;
      const keys = Object.values(evaluateProgram(was, {}, new Set()).clauses).map((clause) => clause.overrideKey);
      checks += keys.length;
      expect(ticked(entry, ...keys)).toEqual(ticked(was, ...keys));
    });
    expect(checks).toBeGreaterThan(2000);
  });
});

function shippedCatalogue(): ProgramCatalog {
  return JSON.parse(readFileSync(new URL("../../../apps/web/public/programs.json", import.meta.url), "utf8"));
}
