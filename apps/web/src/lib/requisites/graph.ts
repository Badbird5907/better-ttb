import { courseSubject, type Course, type SectionCode } from "@better-ttb/shared";

import { getCourseBreadthCodes } from "@/lib/search";

import {
  collectCourseCodes,
  isCourseNode,
  isGroupNode,
  type ParsedRequisite,
  type ReqNode,
} from "./ast";
import { accepts, matchCredits, type CreditWeights } from "./credits";
import { inExclusionPool, isExcludedBy, isWrittenAs, offeringExclusions, type Exclusion } from "./exclusions";
import { parseRequisite } from "./parse";
import { htmlToLines } from "./text";

export type EdgeKind = "prereq" | "coreq" | "recprep";

export interface ReqEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  minGrade?: number;
}

export interface GraphNode {
  code: string;
  /** All catalog offerings for this bare code. */
  offerings: Course[];
  /** false = referenced only (e.g. UTM/UTSC codes). */
  inCatalog: boolean;
  /** Parsed requisites from the preferred offering (F > S > Y). */
  requisites: Record<EdgeKind, ParsedRequisite | null>;
  /** What the course cannot be counted with, also from the preferred offering. */
  exclusions: Exclusion[];
  /** When offerings differ, a completion without a term uses only shared rules. */
  exclusionsBySection?: Map<SectionCode | undefined, Exclusion[]>;
}

export interface RequisiteGraph {
  nodes: Map<string, GraphNode>;
  /** Outgoing: this course enables / leads-to others. */
  edgesFrom: Map<string, ReqEdge[]>;
  /** Incoming: the requirements of this course. */
  edgesTo: Map<string, ReqEdge[]>;
}

export interface TraversalOptions {
  depth?: number;
  kinds?: EdgeKind[];
  includeEdge?: (edge: ReqEdge) => boolean;
}

/** What each course is worth in the timetable, for `evaluateReq`. */
export function creditWeights(graph: RequisiteGraph): CreditWeights {
  return {
    get: (code) => graph.nodes.get(code)?.offerings[0]?.maxCredit,
    matchesCategory(code, categories) {
      const offerings = graph.nodes.get(code)?.offerings;
      if (!offerings?.length) return undefined;
      const answers = offerings.map((course) => matchesCategory(course, categories));
      if (answers[0] === "half" && new Set(offerings.map((course) => getCourseBreadthCodes(course).join())).size > 1) {
        return undefined;
      }
      return answers.every((answer) => answer === answers[0]) ? answers[0] : undefined;
    },
  };
}

function matchesCategory(course: Course, categories: readonly string[]): boolean | "half" | undefined {
  if (categories.includes("Sci")) {
    const distribution = course.cmCourseInfo?.distributionRequirements ?? [];
    if (!/[15]$/.test(course.code) || distribution.length !== 1) return undefined;
    if (distribution.includes("Science")) return true;
    return ["Social Science", "Humanities", "None"].includes(distribution[0]!) ? false : undefined;
  }
  if (categories.includes("SSc")) {
    const distribution = course.cmCourseInfo?.distributionRequirements ?? [];
    if (course.code.endsWith("5") && distribution.length) {
      if (distribution.includes("Social Science") || (categories.includes("Hum") && distribution.includes("Humanities"))) return true;
      if (distribution.some((name) => ["Humanities", "Science", "None"].includes(name))) return false;
    }
    for (const { org, breadthTypes } of course.breadths ?? []) {
      if (!org || typeof org !== "object" || !("code" in org) || org.code !== "ERIN" || !Array.isArray(breadthTypes)) continue;
      const codes = breadthTypes.map((type) => type?.code);
      if (codes.some((code) => categories.includes(code))) return true;
      if (codes.includes("Hum") || codes.includes("Sci")) return false;
    }
    return undefined;
  }
  const listed = getCourseBreadthCodes(course);
  if (!listed.length) return undefined;
  if (listed.every((category) => categories.includes(category))) return true;
  if (!listed.some((category) => categories.includes(category))) return false;
  // Timetable tags alone can vary by topic. Only count the fixed split
  // published in the Arts & Science calendar for a full credit.
  if (course.code.endsWith("Y1") && course.maxCredit === 1 && listed.length === 2 &&
      course.cmCourseInfo?.breadthRequirements?.length === 2) return "half";
  return undefined;
}

const ALL_KINDS: EdgeKind[] = ["prereq", "coreq", "recprep"];

const SECTION_CODE_RANK: Record<SectionCode, number> = {
  F: 0,
  S: 1,
  Y: 2,
};

export function buildRequisiteGraph(
  courses: readonly Course[],
): RequisiteGraph {
  const offeringsByCode = new Map<string, Course[]>();

  for (const course of courses) {
    const code = course.code;

    if (!code) {
      continue;
    }

    const existing = offeringsByCode.get(code);

    if (existing) {
      existing.push(course);
    } else {
      offeringsByCode.set(code, [course]);
    }
  }

  const nodes = new Map<string, GraphNode>();
  const edgesFrom = new Map<string, ReqEdge[]>();
  const edgesTo = new Map<string, ReqEdge[]>();
  const edgeKeys = new Set<string>();

  const addEdge = (edge: ReqEdge): void => {
    const key = `${edge.from}\u0000${edge.to}\u0000${edge.kind}`;

    if (edgeKeys.has(key)) {
      // Dedupe by from+to+kind; upgrade to keep a defined minGrade.
      if (edge.minGrade !== undefined) {
        replaceEdge(edgesFrom, edge.from, edge);
        replaceEdge(edgesTo, edge.to, edge);
      }
      return;
    }

    edgeKeys.add(key);
    pushEdge(edgesFrom, edge.from, edge);
    pushEdge(edgesTo, edge.to, edge);
  };

  const ensureNode = (code: string): GraphNode => {
    const existing = nodes.get(code);

    if (existing) {
      return existing;
    }

    // Referenced-but-missing placeholder; may be upgraded below.
    const node: GraphNode = {
      code,
      offerings: [],
      inCatalog: false,
      requisites: { prereq: null, coreq: null, recprep: null },
      exclusions: [],
    };
    nodes.set(code, node);
    return node;
  };

  const resolveStem = (stem: string) => {
    const matches = [...offeringsByCode.keys()].filter((key) => key.slice(0, -2) === stem);
    return matches.length === 1 ? matches[0] : undefined;
  };

  const independentStudies = new Map<string, string[]>();
  // First pass: create in-catalog nodes with parsed requisites.
  for (const [code, offerings] of offeringsByCode) {
    const preferred = preferredOffering(offerings);
    const info = preferred?.cmCourseInfo ?? null;

    const node = ensureNode(code);
    node.offerings = offerings;
    node.inCatalog = true;
    const context = { courseCode: code, catalogue: offeringsByCode, prerequisitesText: info?.prerequisitesText };
    node.requisites = {
      prereq: parseRequisite(info?.prerequisitesText, {
        ...context,
        kind: "prereq",
        corequisitesText: info?.corequisitesText,
      }),
      coreq: parseRequisite(info?.corequisitesText, { ...context, kind: "coreq" }),
      recprep: parseRequisite(info?.recommendedPreparation, { ...context, kind: "recprep" }),
    };
    const bySection = new Map<SectionCode | undefined, Exclusion[]>();
    for (const offering of offerings) {
      const rules = offeringExclusions(offering, { code, name: offering.name, resolveStem, catalogue: offeringsByCode });
      bySection.set(offering.sectionCode, rules);
      if (offering === preferred) node.exclusions = rules;
    }
    if (bySection.size > 1) {
      const keys = [...bySection.values()].map((rules) => new Set(rules.map((rule) => JSON.stringify(rule))));
      const shared = node.exclusions.filter((rule) => {
        const key = JSON.stringify(rule);
        return keys.every((set) => set.has(key));
      });
      if (keys.some((set) => set.size !== shared.length)) {
        bySection.set(undefined, shared);
        node.exclusionsBySection = bySection;
      }
    }
    for (const { studyCap } of [...bySection.values()].flat()) {
      if (!studyCap) continue;
      // Share the list only among same-campus courses that print this subject's cap.
      const key = `${courseSubject(code)}:${code.at(-1)}:${studyCap.maximum}`;
      studyCap.courses = independentStudies.get(key) ?? [];
      if (!studyCap.courses.includes(code)) studyCap.courses.push(code);
      independentStudies.set(key, studyCap.courses);
    }
  }

  // Second pass: build edges (so out-of-catalog placeholders can be created
  // without being mistaken for in-catalog courses during the first pass).
  for (const [code, node] of [...nodes]) {
    if (!node.inCatalog) {
      continue;
    }

    for (const kind of ALL_KINDS) {
      const parsed = node.requisites[kind];

      if (!parsed) {
        continue;
      }

      for (const dependency of edgeDependencies(parsed)) {
        if (dependency.code === code) {
          // Self-references occur in prose; never edge a course to itself.
          continue;
        }

        ensureNode(dependency.code);

        const edge: ReqEdge = { from: dependency.code, to: code, kind };

        if (dependency.minGrade !== undefined) {
          edge.minGrade = dependency.minGrade;
        }

        addEdge(edge);
      }
    }
  }

  return { nodes, edgesFrom, edgesTo };
}

/** Transitive requirements of `code` (courses it depends on). */
export function ancestors(
  graph: RequisiteGraph,
  code: string,
  opts: TraversalOptions = {},
): Set<string> {
  return traverse(graph.edgesTo, code, opts, (edge) => edge.from);
}

/** Courses that (transitively) require `code`. */
export function descendants(
  graph: RequisiteGraph,
  code: string,
  opts: TraversalOptions = {},
): Set<string> {
  return traverse(graph.edgesFrom, code, opts, (edge) => edge.to);
}

/**
 * Whether the courses in `taken` rule out `code`. Either course can list the
 * other, except that CSC209H1 excluding CSC469H1 only means "not afterwards":
 * CSC469H1 builds on it.
 */
export function isRuledOut(
  graph: RequisiteGraph,
  code: string,
  taken: ReadonlySet<string>,
  section?: SectionCode,
): boolean {
  return (
    exclusionsOf(graph, code, section).some((exclusion) => isExcludedBy(exclusion, taken, creditWeights(graph))) ||
    [...taken].some((earlier) => rulesOutLater(graph, earlier, code, taken, undefined, section))
  );
}

function rulesOutLater(
  graph: RequisiteGraph,
  earlier: string,
  code: string,
  taken: ReadonlySet<string>,
  earlierSection?: SectionCode,
  section?: SectionCode,
): boolean {
  const earlierRules = exclusionsOf(graph, earlier, earlierSection);
  return earlierRules.some((exclusion) => {
    if (exclusion.barsLater === code) return true;
    if (exclusion.order) return false;
    const { rule } = exclusion;
    if (rule.type === "course") {
      if (!isWrittenAs(rule.code, code)) return false;
      // The other calendar entry may expressly allow both credits in this order.
      const laterRules = exclusionsOf(graph, code, section);
      return !laterRules.some(({ prior }) => prior === earlier) &&
        !comesAfter(graph, code, earlier, earlierRules) && !continuesSequence(graph, code, earlier, laterRules);
    }
    return isGroupNode(rule) && completesGroup(graph, exclusion, earlier, code, taken);
  });
}

/** An existing conflict can't rule out an unrelated suggestion. */
function completesGroup(
  graph: RequisiteGraph,
  exclusion: Exclusion,
  host: string,
  code: string,
  taken: ReadonlySet<string>,
): boolean {
  if (exclusion.pool) {
    if (!inExclusionPool(exclusion.pool, code)) return false;
  } else if (!collectCourseCodes(exclusion.rule).some((name) => isWrittenAs(name, code))) return false;
  const others = new Set(taken);
  others.delete(host);
  const weights = creditWeights(graph);
  if (isExcludedBy(exclusion, others, weights)) return false;
  others.add(code);
  return isExcludedBy(exclusion, others, weights);
}

/** A prior-only exception still rules out the opposite order and overlap. */
function conflictsWithPlan(
  graph: RequisiteGraph,
  host: Pick<Course, "code" | "sectionCode">,
  other: Pick<Course, "code" | "sectionCode">,
  overlap: boolean,
): boolean {
  return exclusionsOf(graph, host.code, host.sectionCode).some(({ prior, concurrent }) => {
    if (prior === other.code) return true;
    if (!overlap || !concurrent) return false;
    if (concurrent.codes?.includes(other.code) || concurrent.subject === courseSubject(other.code)) return true;
    if (concurrent.subject !== "ROP") return false;
    const offering = graph.nodes.get(other.code)?.offerings.find((course) => course.sectionCode === other.sectionCode);
    return htmlToLines(offering?.cmCourseInfo?.prerequisitesText).some((line) =>
      /^Application through the Research Opportunity Program \(ROP\)(?:[.;]|$)/i.test(line),
    );
  });
}

/** Full-year offerings overlap both halves of the academic year. */
function endsBefore(first: SectionCode, second: SectionCode): boolean {
  return first === "F" && second === "S";
}

/**
 * Pins and picks in this academic year can overlap or follow the candidate.
 * Only completed courses and earlier half courses are prior coursework.
 */
export function isRuledOutForSection(
  graph: RequisiteGraph,
  course: Pick<Course, "code" | "sectionCode">,
  counted: ReadonlySet<string>,
  planned: ReadonlyMap<string, SectionCode>,
  completed: Readonly<Record<string, number | null>> = {},
): boolean {
  const { code, sectionCode } = course;
  if (!planned.size) return isRuledOut(graph, code, counted, sectionCode);
  const earlier = new Set(counted);
  const through = new Set(counted);

  for (const [other, section] of planned) {
    const before = endsBefore(section, sectionCode);
    const later = endsBefore(sectionCode, section);
    const overlap = !before && !later;
    const pin = { code: other, sectionCode: section };
    if (!before && conflictsWithPlan(graph, course, pin, overlap)) return true;
    if (!later && conflictsWithPlan(graph, pin, course, overlap)) return true;
    if (before) continue;
    // Retaking a course does not erase its earlier completion.
    const retake = Object.hasOwn(completed, other);
    if (!retake) earlier.delete(other);
    if (later) {
      if (!retake) through.delete(other);
      if (rulesOutLater(graph, code, other, counted, sectionCode, section)) return true;
    }

    for (const exclusion of exclusionsOf(graph, other, section)) {
      const { order, rule, pool } = exclusion;
      if (order === "before" && !later) continue;
      if (pool && !exclusion.threshold && inExclusionPool(pool, code)) return true;
      if (rule.type === "course" && isWrittenAs(rule.code, code)) return true;
      if (!isGroupNode(rule) && !exclusion.threshold) continue;
      // An ordered group uses the pin's own timeline. An unordered group
      // can span both terms, even when the pin is in the fall.
      const eligible = new Set(counted);
      if (order || exclusion.threshold) {
        for (const [peer, term] of planned) {
          if (Object.hasOwn(completed, peer)) continue;
          if (order === "before" ? !endsBefore(term, section) : endsBefore(section, term)) eligible.delete(peer);
        }
      }
      if (completesGroup(graph, exclusion, other, code, eligible)) return true;
    }
  }

  return [...earlier].some((other) => rulesOutLater(graph, other, code, counted, planned.get(other), sectionCode)) ||
    exclusionsOf(graph, code, sectionCode).some((exclusion) => {
      const eligible = exclusion.order === "before" ? earlier
        : exclusion.studyCap || (!exclusion.order && isGroupNode(exclusion.rule)) ? counted : through;
      return isExcludedBy(exclusion, eligible, creditWeights(graph));
    });
}

function exclusionsOf(graph: RequisiteGraph, code: string, section?: SectionCode): Exclusion[] {
  const node = graph.nodes.get(code);
  const bySection = node?.exclusionsBySection;
  return bySection?.get(section) ?? bySection?.get(undefined) ?? node?.exclusions ?? [];
}

/** A reference for tracing prerequisite sequences, even within a group. */
function lists(exclusions: readonly Exclusion[], other: string): boolean {
  return exclusions.some(
    ({ rule, order }) => !order && collectCourseCodes(rule).some((written) => isWrittenAs(written, other)),
  );
}

/**
 * Whether `code` asks for `earlier`, or for a course in between that `earlier`
 * lists as well. SPA101H1 lists every later course of its sequence.
 */
function comesAfter(
  graph: RequisiteGraph,
  code: string,
  earlier: string,
  earlierRules: readonly Exclusion[],
  seen = new Set<string>(),
): boolean {
  seen.add(code);
  const before = (graph.edgesTo.get(code) ?? []).filter((edge) => edge.kind === "prereq").map((edge) => edge.from);
  return (
    before.includes(earlier) ||
    before.some(
      (step) => !seen.has(step) && lists(earlierRules, step) && comesAfter(graph, step, earlier, earlierRules, seen),
    )
  );
}

/**
 * A later course can build on an earlier one through a credit requirement
 * or an intermediate course. Only infer that order on the same campus when
 * the later course has its own exclusion list that omits the earlier one.
 */
function continuesSequence(graph: RequisiteGraph, code: string, earlier: string, rules: readonly Exclusion[]): boolean {
  if (code.at(-1) !== earlier.at(-1) || lists(rules, earlier)) return false;
  if (!rules.some(({ rule }) => collectCourseCodes(rule).length > 0)) return false;
  const prerequisite = (course: string) => graph.nodes.get(course)?.requisites.prereq?.root ?? null;
  const root = prerequisite(code);
  if (!root) return false;

  // A single subject and level describe a step like "1.0 credit in FSL
  // at the 300-level". A broad pool could just as easily contain an overlap.
  const sameLevel = (node: ReqNode): boolean => {
    if (isGroupNode(node)) return node.children.some(sameLevel);
    if (node.type !== "credits") return false;
    const amount = matchCredits(node.raw);
    if (!amount?.complete || amount.max !== undefined || amount.length !== node.raw.length) return false;
    const { pool } = amount;
    return pool.subjects?.length === 1 && pool.subjects[0] === courseSubject(code) &&
      pool.levels?.length === 1 && accepts(pool, earlier);
  };
  return sameLevel(root) || collectCourseCodes(root).some((step) =>
    step.at(-1) === code.at(-1) && collectCourseCodes(prerequisite(step)).includes(earlier),
  );
}

export function collectCourseLeaves(
  node: ReqNode | null,
): Array<{ code: string; minGrade?: number }> {
  const leaves: Array<{ code: string; minGrade?: number }> = [];
  const byCode = new Map<string, { code: string; minGrade?: number }>();

  const walk = (current: ReqNode): void => {
    if (isCourseNode(current)) {
      const existing = byCode.get(current.code);

      if (existing) {
        // Dedupe by code, keeping the strongest minGrade constraint.
        if (existing.minGrade === undefined && current.minGrade !== undefined) {
          existing.minGrade = current.minGrade;
        }
        return;
      }

      const leaf: { code: string; minGrade?: number } =
        current.minGrade === undefined
          ? { code: current.code }
          : { code: current.code, minGrade: current.minGrade };

      byCode.set(current.code, leaf);
      leaves.push(leaf);
      return;
    }

    if (isGroupNode(current)) {
      current.children.forEach(walk);
    }
  };

  if (node) {
    walk(node);
  }

  return leaves;
}

/** Courses named only inside a credit amount or in wording that stayed as text. */
export function coursesInWording({ root, ruleCodes }: ParsedRequisite): string[] {
  const inTree = new Set(collectCourseCodes(root));
  return ruleCodes.filter((code) => !inTree.has(code));
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** The courses to link. Those in the tree carry their minimum grade. */
function edgeDependencies(
  parsed: ParsedRequisite,
): Array<{ code: string; minGrade?: number }> {
  return [...collectCourseLeaves(parsed.root), ...coursesInWording(parsed).map((code) => ({ code }))];
}

function pushEdge(
  map: Map<string, ReqEdge[]>,
  key: string,
  edge: ReqEdge,
): void {
  const existing = map.get(key);

  if (existing) {
    existing.push(edge);
  } else {
    map.set(key, [edge]);
  }
}

function replaceEdge(
  map: Map<string, ReqEdge[]>,
  key: string,
  edge: ReqEdge,
): void {
  const existing = map.get(key);

  if (!existing) {
    map.set(key, [edge]);
    return;
  }

  const index = existing.findIndex(
    (candidate) =>
      candidate.from === edge.from &&
      candidate.to === edge.to &&
      candidate.kind === edge.kind,
  );

  if (index === -1) {
    existing.push(edge);
  } else {
    existing[index] = edge;
  }
}

export function preferredOffering(offerings: readonly Course[]): Course | null {
  let best: Course | null = null;

  for (const offering of offerings) {
    if (best === null || sectionRank(offering.sectionCode) < sectionRank(best.sectionCode)) {
      best = offering;
    }
  }

  return best;
}

function sectionRank(sectionCode: SectionCode): number {
  return SECTION_CODE_RANK[sectionCode] ?? Number.MAX_SAFE_INTEGER;
}

function traverse(
  map: Map<string, ReqEdge[]>,
  start: string,
  opts: TraversalOptions,
  pick: (edge: ReqEdge) => string,
): Set<string> {
  const maxDepth = opts.depth ?? Number.POSITIVE_INFINITY;
  const kinds = new Set(opts.kinds ?? ALL_KINDS);
  const result = new Set<string>();
  const visited = new Set<string>([start]);
  let frontier: string[] = [start];
  let depth = 0;

  while (frontier.length > 0 && depth < maxDepth) {
    const nextFrontier: string[] = [];

    for (const code of frontier) {
      const edges = map.get(code) ?? [];

      for (const edge of edges) {
        if (!kinds.has(edge.kind) || (opts.includeEdge && !opts.includeEdge(edge))) {
          continue;
        }

        const neighbor = pick(edge);

        if (visited.has(neighbor)) {
          continue;
        }

        visited.add(neighbor);
        result.add(neighbor);
        nextFrontier.push(neighbor);
      }
    }

    frontier = nextFrontier;
    depth += 1;
  }

  return result;
}
