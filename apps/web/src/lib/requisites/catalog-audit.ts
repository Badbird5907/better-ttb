import { createHash } from "node:crypto";
import type { Course } from "@better-ttb/shared";

import { companionOfferings, eligibilityCases } from "./__fixtures__/eligibility-cases";
import { isGroupNode, type ParsedRequisite, type ReqNode, type RequisiteKind } from "./ast";
import { CODE } from "./codes";
import { courseRequirements } from "./conditions";
import { canEvaluateCredits } from "./credits";
import { evaluateEligibility } from "./eligibility";
import type { EligibilityContext } from "./eligibility-types";
import { buildRequisiteGraph } from "./graph";
import { NOTE_TO_END } from "./statements";
import { htmlToLines } from "./text";

const kinds: RequisiteKind[] = ["prereq", "coreq", "recprep"];
const emptyHistory: EligibilityContext = {
  completed: {}, planned: [], permissions: new Set(), historyComplete: true,
};

function key(course: Course) {
  return [course.code, course.sectionCode, course.id].join(":");
}

function readCatalogue(input: unknown): Course[] {
  const courses = input && typeof input === "object" && "courses" in input ? input.courses : input;
  if (!Array.isArray(courses)) throw new Error("Expected Course[] or {courses: Course[]}.");
  const seen = new Set<string>();
  for (const [index, course] of courses.entries()) {
    const info = course?.cmCourseInfo;
    if (typeof course?.code !== "string" || !course.code || !["F", "S", "Y"].includes(course.sectionCode)) {
      throw new Error(`Invalid course at index ${index}. Expected a code and F/S/Y sectionCode.`);
    }
    if (info != null) {
      const fields = [info.prerequisitesText, info.corequisitesText, info.recommendedPreparation];
      if (typeof info !== "object" || Array.isArray(info) || fields.some((v) => v != null && typeof v !== "string")) {
        throw new Error(`Invalid cmCourseInfo at index ${index}.`);
      }
    }
    if (seen.has(key(course))) throw new Error(`Duplicate offering ${key(course)}. Check course IDs.`);
    seen.add(key(course));
  }
  return courses;
}

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function coverage(parsed: ParsedRequisite, available: boolean) {
  if (!available) return "missing";
  if (parsed.confidence === "none") return "unsupported";
  if (!parsed.root) return "noneListed";
  return parsed.confidence;
}

// This is a review queue, not a second parser. Check the original note headings too,
// since the parser may have moved their content into the tree or dropped it.
const binding = /\b(?:must|require[ds]?|only|minimum|at least|concurrent\w*|waiver|permission|approval|restricted|not permitted|cannot|exempt\w*)\b/i;
const faculty = /\b(?:facult(?:y|ies)|engineering students|FASE|APSC|ARTSC)\b/i;
const codes = new RegExp(CODE, "g");

function review(parsed: ParsedRequisite, raw: string | null | undefined) {
  const lines = htmlToLines(raw);
  const notes = new Set(parsed.notes.filter((text) => binding.test(text)));
  for (const line of lines) {
    const note = line.match(NOTE_TO_END)?.[2];
    if (note && binding.test(note)) notes.add(note);
  }
  const branches = new Set<string>();
  const patterns = new Set<string>();
  function pattern(text: string) {
    const normalized = text.replace(codes, "<course>").toLowerCase().replace(/\s+/g, " ").trim().replace(/[.;]+$/, "");
    if (normalized) patterns.add(normalized);
  }
  function visit(node: ReqNode) {
    for (const code of node.faculties ?? []) branches.add(code);
    for (const code of node.exceptFaculties ?? []) branches.add(`except ${code}`);
    if (node.concurrentWith) visit(node.concurrentWith);
    if (isGroupNode(node)) node.children.forEach(visit);
    if (parsed.confidence === "full") return;
    if (node.type === "text" && !node.concurrentWith) pattern(node.text);
    if (node.type === "credits" && !canEvaluateCredits(node)) pattern(node.raw);
  }
  if (parsed.root) visit(parsed.root);
  if (!parsed.root && parsed.confidence === "none") pattern(lines.join(" "));
  return {
    bindingNotes: [...notes],
    facultyWording: lines.some((text) => faculty.test(text)),
    facultyBranches: [...branches],
    patterns: [...patterns],
  };
}

function checkEligibilityCases() {
  const graph = buildRequisiteGraph([
    ...new Set(eligibilityCases.map(({ course }) => course)),
    ...companionOfferings,
  ]);
  return Object.fromEntries(eligibilityCases.map(({ course, name, context, expected }) => {
    const actual = evaluateEligibility(course, graph, context).status;
    return [`${course.code} ${name}`, { expected, actual, pass: expected.includes(actual) }];
  }));
}

function counters() {
  return { full: 0, partial: 0, unsupported: 0, noneListed: 0, missing: 0 };
}

export function auditCatalogue(input: unknown) {
  const courses = [...readCatalogue(input)].sort((a, b) => compare(key(a), key(b)));
  const graph = buildRequisiteGraph(courses);
  const fields = { prereq: counters(), coreq: counters(), recprep: counters() };
  const patterns = new Map<string, { count: number; example: string }>();
  const bindingNotes: string[] = [];
  const facultyWording: string[] = [];
  const facultyBranches: string[] = [];
  // Keep live wording/availability changes separate from fixed fixture failures.
  const catalogueProfiles = {
    checks: 0,
    mismatches: [] as { offering: string; profile: string; expected: string[]; actual: string }[],
    absentCourses: [...new Set(eligibilityCases.map(({ course }) => course.code))]
      .filter((code) => !graph.nodes.get(code)?.inCatalog).sort(),
  };

  const offerings = Object.fromEntries(courses.map((course) => {
    const id = key(course);
    const parsed = courseRequirements(course, graph);
    const info = course.cmCourseInfo;
    const wording = {
      prereq: info?.prerequisitesText, coreq: info?.corequisitesText, recprep: info?.recommendedPreparation,
    };
    const rules = Object.fromEntries(kinds.map((kind) => {
      const label = `${id} ${kind}`;
      const state = coverage(parsed[kind], parsed.sourceAvailable);
      fields[kind][state]++;
      const flags = review(parsed[kind], wording[kind]);
      if (flags.bindingNotes.length) bindingNotes.push(label);
      if (flags.facultyWording) facultyWording.push(label);
      if (flags.facultyBranches.length) facultyBranches.push(label);
      for (const pattern of flags.patterns) {
        const entry = patterns.get(pattern) ?? { count: 0, example: label };
        entry.count++;
        patterns.set(pattern, entry);
      }
      const source = createHash("sha256").update(wording[kind] ?? "").digest("hex");
      return [kind, { source, coverage: state, ...flags, parsed: parsed[kind] }];
    }));
    const profiles = eligibilityCases.filter((entry) => entry.course.code === course.code);
    const results = Object.fromEntries([
      ["empty", evaluateEligibility(course, graph, emptyHistory)],
      ...profiles.map(({ name, context, expected }) => {
        const result = evaluateEligibility(course, graph, context);
        catalogueProfiles.checks++;
        if (!expected.includes(result.status)) {
          catalogueProfiles.mismatches.push({ offering: id, profile: name, expected, actual: result.status });
        }
        return [name, result] as const;
      }),
    ]);
    return [id, { rules, permission: parsed.permission, results }];
  }));

  const commonPatterns = [...patterns].sort(([a, x], [b, y]) => y.count - x.count || compare(a, b))
    .slice(0, 20).map(([pattern, counts]) => ({ pattern, ...counts }));
  const regression = checkEligibilityCases();
  const failed = Object.keys(regression).filter((name) => !regression[name]!.pass);
  const summary = {
    offerings: courses.length, fields, commonPatterns,
    fieldsWithBindingNotes: bindingNotes.length, fieldsWithFacultyWording: facultyWording.length,
    fieldsWithFacultyBranches: facultyBranches.length, profiles: Object.keys(regression).length, failed, catalogueProfiles,
  };
  return { version: 1, summary, bindingNotes, facultyWording, facultyBranches, regression, offerings };
}

type Report = ReturnType<typeof auditCatalogue>;

export function compareReports(current: Report, previous: Report) {
  if (previous?.version !== current.version || !previous.offerings || !previous.regression) {
    throw new Error("Expected a previous catalogue audit report of the same version.");
  }
  const added: string[] = [];
  const removed = Object.keys(previous.offerings).filter((id) => !current.offerings[id]);
  const changed: Record<string, string[]> = {};
  for (const [id, next] of Object.entries(current.offerings)) {
    const before = previous.offerings[id];
    if (!before) {
      added.push(id);
      continue;
    }
    const changes: string[] = [];
    for (const kind of kinds) {
      const was = before.rules[kind]!;
      const now = next.rules[kind]!;
      if (was.source !== now.source) changes.push(`${kind}.wording`);
      if (was.coverage !== now.coverage || JSON.stringify(was.parsed) !== JSON.stringify(now.parsed)) {
        changes.push(`${kind}.parse`);
      }
    }
    if (before.permission !== next.permission) changes.push("permission");
    for (const name of new Set([...Object.keys(before.results), ...Object.keys(next.results)])) {
      if (JSON.stringify(before.results[name]) !== JSON.stringify(next.results[name])) changes.push(`result.${name}`);
    }
    if (changes.length) changed[id] = changes;
  }
  const regression = [...new Set([...Object.keys(previous.regression), ...Object.keys(current.regression)])]
    .filter((name) => JSON.stringify(previous.regression[name]) !== JSON.stringify(current.regression[name]));
  return { added, removed, changed, regression };
}
