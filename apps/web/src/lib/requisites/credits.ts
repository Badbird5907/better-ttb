import {
  courseCreditWeight,
  parseCoursePool,
  requirementAccepts,
  type ProgramReq,
} from "@better-ttb/shared";

interface Threshold {
  credits: number;
  pool: Extract<ProgramReq, { kind: "pool" }> | null;
}

export const CREDIT_HEAD = /^(?:at least |(?:a )?minimum (?:of )?|any |an? )?(\d+(?:\.\d+)?)\s*(?:full )?credits?\b/i;

function parseThreshold(text: string): Threshold | null {
  const head = text.match(CREDIT_HEAD);
  if (!head) return null;
  const credits = Number(head[1]);
  if (!Number.isFinite(credits) || credits <= 0) return null;

  const rest = text.slice(head[0].length).trim();
  if (!rest) return { credits, pool: null };
  const qualifier = rest.replace(/^(?:in|of|from)\s+/i, "");
  // A prerequisite often names only a subject, omitting the word "courses".
  const subjects = qualifier.match(
    /^([A-Z]{3,4}(?:(?:\s*\/\s*| or )[A-Z]{3,4})*)(?: courses?)?$/,
  );
  if (subjects) {
    return {
      credits,
      pool: {
        kind: "pool",
        subjects: subjects[1]!.split(/\s*\/\s*| or /),
        credits,
        description: qualifier,
      },
    };
  }

  // Relative requirements need context beyond the completed course list.
  if (/^(?:additional|other|further|more|remaining)\b/i.test(qualifier)) return null;
  const pool = parseCoursePool(qualifier.replace(/^([A-Z]{3,4}) at /, "$1 courses at "));
  return pool ? { credits, pool } : null;
}

const rules = new Map<string, Threshold[] | null>();

function creditRule(raw: string): Threshold[] | null {
  const cached = rules.get(raw);
  if (cached !== undefined) return cached;
  const parts = raw.trim().replace(/\.$/, "").split(/,?\s+including\s+/i);
  const thresholds = parts.map((part) => parseThreshold(part.trim()));
  const rule = thresholds.every((part) => part !== null) ? thresholds : null;
  rules.set(raw, rule);
  return rule;
}

export function canEvaluateCredits(raw: string): boolean {
  return creditRule(raw) !== null;
}

/** Each "including" threshold counts only courses eligible for its parent.
 * A course contributes to both totals, never twice to the same threshold. */
export function creditProgress(
  raw: string,
  completed: Readonly<Record<string, number | null>>,
): { met: boolean; earned: number | null } | null {
  const rule = creditRule(raw);
  if (!rule) return null;
  let codes = Object.keys(completed);
  let met = true;
  let earned = 0;
  for (const { credits, pool } of rule) {
    if (pool) codes = codes.filter((code) => requirementAccepts(pool, code));
    earned = codes.reduce((sum, code) => sum + (courseCreditWeight(code) ?? 0), 0);
    if (earned < credits) met = false;
  }
  // A single tally would be misleading for a total with nested minimums.
  return { met, earned: rule.length === 1 ? earned : null };
}
