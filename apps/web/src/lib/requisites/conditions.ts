import type { Course } from "@better-ttb/shared";

import { scopeProgram } from "./admission-notes";
import {
  collectCourseCodes,
  containsStructuralLeaf,
  containsTextLeaf,
  isGroupNode,
  mapCourses,
  type ParsedRequisite,
  type ReqNode,
  type RequisiteKind,
  type RuleAnnotations,
} from "./ast";
import { facultyFor } from "./audience";
import { CODE, CODE_LIST } from "./codes";
import { FIRST_YEAR_CALCULUS } from "./course-descriptions";
import type { RequisiteGraph } from "./graph";
import { offeringNotes, placementExemption } from "./offering-notes";
import { CONDITIONAL_FALLBACK, parseRequisite } from "./parse";
import { EQUIVALENT, PERMISSION } from "./patterns";
import { preparationRule } from "./preparation";
import { prerequisiteExemptions } from "./statements";

type CourseRequirements = Record<RequisiteKind, ParsedRequisite> & {
  sourceAvailable: boolean;
  permission: boolean;
};

/** Timetable notes and even the calendar fields can differ between sections. */
export function courseRequirements(course: Course, graph: RequisiteGraph): CourseRequirements {
  const info = course.cmCourseInfo;
  const node = graph.nodes.get(course.code);
  // The graph only stores one parse per code. The parser's own cache is keyed
  // by the exact wording and course, including for non-preferred offerings.
  const sameSource = node?.offerings.every((other) => other.cmCourseInfo === info);
  const notes = offeringNotes(course);
  const exemptions = prerequisiteExemptions(info?.corequisitesText ?? "");
  const exceptFaculties = exemptions.flatMap(({ text }) => {
    const name = text.split(/do not apply to (?:the )?/i)[1]?.split(/ who |[.]/i)[0];
    return (name && facultyFor(name)) || [];
  });

  function read(kind: RequisiteKind, html: string | null | undefined): ParsedRequisite {
    const extra = notes[kind];
    const exempt = kind === "prereq" && exceptFaculties.length > 0;
    const cached = sameSource && !extra.rules.length && !exempt && node?.requisites[kind];
    const source = extra.rules.length
      ? [extra.replaces ? "" : html, ...extra.rules].join("<br>")
      : html;
    const parsed = cached || parseRequisite(source, {
      courseCode: course.code,
      catalogue: { has: (code) => graph.nodes.get(code)?.inCatalog === true },
      prerequisitesText: info?.prerequisitesText,
      kind,
      corequisitesText: kind === "prereq" && !exempt ? info?.corequisitesText : null,
    });
    let root = parsed.root;
    const details = [...parsed.notes, ...extra.source];
    if (kind === "coreq" && root) {
      if (notes.concurrentOnly.size) root = mapCourses(root, (item) =>
        notes.concurrentOnly.has(item.code) ? { ...item, timing: "concurrent" } : item);
      if (root.type === "text") {
        const fallback = root.text.match(CONDITIONAL_FALLBACK);
        if (fallback) {
          details.push(root.text);
          root = { type: "course", code: fallback[1]!, timing: "concurrent", afterCompletion: fallback[2]! };
        }
      }
    }
    if (kind === "prereq") {
      const possible = parsed.notes.filter((line) =>
        /\b(?:additional (?:[\w-]+ )?prerequisite requirements|additional prerequisites may be required|portfolio submission may be required)\b/i.test(line),
      );
      const alternatives: ReqNode[] = [];
      const mandatory: ReqNode[] = [];
      for (const note of notes.admissions) {
        if ("audience" in note) {
          if (root) root = scopeProgram(root, note);
        } else if (note.kind === "alternative") alternatives.push(note.rule);
        else mandatory.push(note.rule);
      }
      root = withAlternatives(root, notes.alternatives, alternatives);
      root = withClauses(root, "and", [...notes.mandatory, ...possible], mandatory);
      if (root && notes.alongside.size) root = alongsideOptions(root, notes.alongside);
      if (root && exempt) root = { type: "or", children: [{ ...root, exceptFaculties }] };
    }
    if (exempt) details.push(...exemptions.map((statement) => statement.text));
    if (root) root = annotate(root, parsed.ruleCodes, graph);
    if (root === parsed.root && details.length === parsed.notes.length) return parsed;
    const confidence = containsTextLeaf(root) || (root?.type === "course" && root.afterCompletion)
      ? (containsStructuralLeaf(root) ? "partial" : "none")
      : parsed.confidence;
    const added = kind === "prereq" && notes.admissions.length ? collectCourseCodes(root) : [];
    return {
      ...parsed, root, confidence, notes: [...new Set(details)],
      ruleCodes: [...new Set([...parsed.ruleCodes, ...added])],
      courseCodes: [...new Set([...parsed.courseCodes, ...added])],
    };
  }

  const prereq = read("prereq", info?.prerequisitesText);
  const coreq = read("coreq", info?.corequisitesText);
  const preparation = read("recprep", info?.recommendedPreparation);
  // Whole-field advice cannot change the timing of rules added from a separate note.
  const recprep = notes.recprep.rules.length ? preparation
    : preparationRule(preparation, info?.recommendedPreparation, course.code, prereq.root, coreq.root);
  return {
    prereq, coreq, recprep,
    // Explicit nulls are normal in the feed. A stripped record with neither
    // field is not evidence that there are no academic requirements.
    sourceAvailable: info?.prerequisitesText !== undefined || info?.corequisitesText !== undefined,
    permission: hasPermission(prereq.root) || hasPermission(coreq.root),
  };
}

/** A substitute course can replace a named inclusion without waiving the total. */
function withAlternatives(root: ReqNode | null, alternatives: string[], rules: ReqNode[]): ReqNode | null {
  if (root?.type === "and" && root.children.length === 2 && alternatives.length &&
      alternatives.every((note) => /^other courses may meet the prerequisite\b/i.test(note))) {
    const [total, named] = root.children;
    if (total?.type === "credits" && total.includes && named &&
        (named.type === "course" || (named.type === "or" && named.children.every((child) => child.type === "course")))) {
      root = { ...root, children: [total, withClauses(named, "or", alternatives)!] };
      return withClauses(root, "or", [], rules);
    }
  }
  return withClauses(root, "or", alternatives, rules);
}

function withClauses(root: ReqNode | null, type: "and" | "or", clauses: string[], rules: ReqNode[] = []): ReqNode | null {
  if (!clauses.length && !rules.length) return root;
  const items = [...new Set(clauses)].map((text): ReqNode => ({ type: "text", text }));
  items.push(...rules);
  if (root) items.unshift(root);
  return items.length === 1 ? items[0]! : { type, children: items };
}

function alongsideOptions(root: ReqNode, notes: ReadonlyMap<string, string>): ReqNode {
  return mapCourses(root, (item) => {
    const text = notes.get(item.code);
    if (!text) return item;
    const companion: ReqNode = { type: "text", text, concurrentWith: item };
    const approval = text.match(/with (?:the )?(?:express )?((?:permission|consent|approval)\b.*)/i);
    const route: ReqNode = approval
      ? { type: "and", children: [companion, { type: "text", text: approval[1]! }] }
      : companion;
    return { type: "or", children: [item, route] };
  });
}

function hasPermission(node: ReqNode | null): boolean {
  return !!node && (node.condition === "permission" || (isGroupNode(node) && node.children.some(hasPermission)));
}

function languageEvidence(text: string, codes: string[], graph: RequisiteGraph): RuleAnnotations["courseEvidence"] {
  const exempt = placementExemption(text);
  if (exempt) return { completed: [exempt] };
  if (codes.length === 1 && /^students who did not take the prerequisite in the same academic year must take the placement test\.?$/i.test(text)) {
    return { sameYear: codes[0]! };
  }

  // A language department also teaches literature and culture. Require a
  // named prerequisite whose catalogue title establishes actual instruction.
  const language = text.match(/^previous experience or instruction in (\w+)\.?$/i)?.[1];
  if (!language) return;
  const completed = codes.filter((code) => {
    const offerings = graph.nodes.get(code)?.offerings;
    return offerings?.length && offerings.every((course) => course.cmCourseInfo?.title === language + " Language for Beginners");
  });
  if (completed.length) return { completed };
}

/** Never mutate shared graph entries or give a student a free choice of programs. */
function annotate(node: ReqNode, codes: string[], graph: RequisiteGraph): ReqNode {
  if (node.type === "text") {
    if (node.concurrentWith || node.ifTaken) return node;
    const parsed = prose(node.text);
    const evidence = languageEvidence(node.text, codes, graph);
    if (evidence) parsed.courseEvidence = evidence;
    if (node.faculties) parsed.faculties = node.faculties;
    if (node.exceptFaculties) parsed.exceptFaculties = node.exceptFaculties;
    return parsed;
  }
  if (!isGroupNode(node)) return node;
  const childRule = (child: ReqNode) => annotate(child, codes, graph);
  // The context-free parser keeps the audience as an unknown condition.
  // Scope the entire alternative here so the ordinary route stays available.
  if (node.type === "and" && !node.faculties && node.children.length > 1) {
    const audience = node.children.find((child) => child.type === "text" && /^Only for (UTM|UTSC) students$/i.test(child.text));
    if (audience?.type === "text") {
      const label = audience.text.slice("Only for ".length);
      const faculty = facultyFor(label);
      if (faculty) return {
        ...node, label, faculties: [faculty],
        children: node.children.filter((child) => child !== audience).map(childRule),
      };
    }
  }
  const children = node.children.map(childRule);
  if (node.type === "and" && node.label && !node.faculties && node.minAverage === undefined) {
    children.unshift({ type: "text", text: node.label, condition: "review" });
  }
  if (children.length === node.children.length && children.every((child, i) => child === node.children[i])) return node;
  return { ...node, children };
}

const SHARED_INSTRUCTOR = new RegExp(`with the same instructor as (${CODE_LIST}), .+ must provide a plan\\b`, "i");
const CONCURRENT_PERMISSION = new RegExp(`^(${CODE_LIST}) as co-?requisites? with (permission)\\.?$`, "i");
const CONCURRENT_ALTERNATIVE = new RegExp(`^students without these prerequisites .* if they are concurrently enrolled in (${CODE_LIST})\\.?$`, "i");
const WITH_PERMISSION = new RegExp(`^(${CODE}) (?:may be|is) acceptable with (permission.*)$`, "i");
const CONSULTATION = new RegExp(`^exceptions? for (${CODE_LIST}) may be made with consultation of .+$`, "i");
const GPA = /\b(?:[ac]?gpa|grade point average)\b/i;
const STANDING = /\b(?:standing|(?:first|second|third|fourth|final|[1-4](?:st|nd|rd|th))[- ]year|year [1-4])\b/i;
const REQUEST = /\b(?:permission|consent|approval)\b/i;
const DIRECT_PERMISSION =
  /^(?:also,? )?(?:(?:all )?students (?:are advised that they )?(?:must|are required to) (?:(?:also|first) )?(?:have|obtain|get|receive) |(?:with |by )?special |have |obtain )?(?:permission|consent|approval)\b/i;
const APPROVER = /^(?:(?:with|by|the) )?(?:[\w’'-]+ ){0,3}(?:instructor|chair|supervisor|administrator|director|coordinator|department|program)(?:['’]s)? (?:permission|approval|consent)(?: is required)?\.?$/i;

/** Only an explicit permission clause may be satisfied by self-report. */
function prose(text: string): ReqNode {
  const projects = text.match(SHARED_INSTRUCTOR)?.[1]?.match(new RegExp(CODE, "g"));
  if (projects) return { type: "text", text, condition: "review", ifTaken: projects };
  // The offering-specific check keeps the audience and the judgement of relevance.
  const pertinent = text.match(/^[Aa]ny pertinent ([A-Z]{3} course at the \d00\+? level)\.?$/);
  if (pertinent) {
    return { type: "and", children: [
      { type: "credits", raw: "one " + pertinent[1] },
      { type: "text", text, condition: "review" },
    ] };
  }
  const exception = text.match(CONSULTATION);
  if (exception) {
    const alternative = parseRequisite(exception[1]).root;
    if (alternative) return { type: "and", children: [alternative, { type: "text", text, condition: "review" }] };
  }
  const concurrent = text.match(CONCURRENT_PERMISSION);
  if (concurrent) {
    const concurrentWith = parseRequisite(concurrent[1]).root;
    if (concurrentWith) {
      return { type: "and", children: [{ type: "text", text, concurrentWith }, prose(concurrent[2]!)] };
    }
  }
  const alternative = text.match(CONCURRENT_ALTERNATIVE);
  if (alternative) {
    const concurrentWith = parseRequisite("one of " + alternative[1]).root;
    if (concurrentWith) return { type: "text", text, concurrentWith };
  }
  const substitute = text.match(WITH_PERMISSION);
  if (substitute) {
    return {
      type: "and",
      children: [{ type: "course", code: substitute[1]! }, { type: "text", text, condition: conditionFor(substitute[2]!) }],
    };
  }

  // A tokenizer may leave several conditions together in one stretch of prose.
  // E.g. "3.0 CGPA and permission of instructor", "standing or permission".
  if (REQUEST.test(text)) {
    const required = text.match(/^((?:permission|approval|consent) .+?) \((.+? required)\)\.?$/i);
    if (required) return { type: "and", children: [prose(required[1]!), prose(required[2]!)] };
    const pair = text.match(/^(.+?) (and|or) ((?:(?:have|with|the|by|special|prior|written|department|instructor) )*(?:permission|approval|consent)\b.*)$/i)
      ?? text.match(/^((?:permission|approval|consent)\b.+?) (and|or) ((?:an? )?(?:enrol|minimum|[ac]?gpa|[\d.]+ [ac]?gpa|portfolio|completion|admission|standing|placement|interview|application|audition|(?:third|fourth)[- ]year).*)$/i);
    if (pair && REQUEST.test(pair[1]!) !== REQUEST.test(pair[3]!)) {
      return { type: pair[2]!.toLowerCase() === "or" ? "or" : "and", children: [prose(pair[1]!), prose(pair[3]!)] };
    }
    // The period in a date like "Nov. 1st" doesn't end the permission clause.
    const multiple = text.match(/^((?:permission|approval|consent) [^.]+)\. (.+)$/i);
    if (multiple && /\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)$/i.test(multiple[1]!) && /^\d/.test(multiple[2]!)) {
      return { type: "text", text, condition: conditionFor(text) };
    }
    if (multiple) return { type: "and", children: [prose(multiple[1]!), prose(multiple[2]!)] };
  }
  return { type: "text", text, condition: conditionFor(text) };
}

function conditionFor(text: string): NonNullable<RuleAnnotations["condition"]> {
  // These describe who needs permission or what the permission itself includes.
  if (/^open to students not taking the [\w -]+ (?:minor|major|specialist) by permission of the program coordinator\.?$/i.test(text) ||
      /^permission of (?:the )?instructor that includes language placement test evaluation\.?$/i.test(text)) return "permission";
  if (EQUIVALENT.test(text) || /\bor equivalent\b/i.test(text)) return "equivalence";
  if (GPA.test(text)) return "gpa";
  if (STANDING.test(text) && !/^approval to register/i.test(text) && !FIRST_YEAR_CALCULUS.test(text)) return "standing";
  if (/\b(?:not|without|if|unless|petition|waiver|application|portfolio|audition|equivalent|placement test|proposal|experience|permitted to|request|enroll?ment in|admission to|restricted|interview|test|exam|form|grade|completion|coursework)\b/i.test(text)) return "review";
  return PERMISSION.test(text) || DIRECT_PERMISSION.test(text) || APPROVER.test(text) ? "permission" : "review";
}
