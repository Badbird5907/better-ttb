import { courseCreditWeight } from "@better-ttb/shared";

import {
  collectCourseCodes,
  containsStructuralLeaf,
  containsTextLeaf,
  isGroupNode,
  isTextNode,
  mapCourses,
  type GroupNode,
  type ParseConfidence,
  type ParsedRequisite,
  type ReqNode,
  type RequisiteContext,
} from "./ast";
import { facultyFor } from "./audience";
import { CODE } from "./codes";
import { canEvaluateCredits, INCLUDING, isAdditional, rulesBeside, rulesUsingCredits } from "./credits";
import { EQUIVALENT, REQUIREMENT_CODE, withoutUnaskedCourses } from "./patterns";
import { prerequisiteExemptions, readStatements, type Statement } from "./statements";
import { completeCampusDigits, htmlToLines, regroupBrackets, resolveAbbreviations } from "./text";
import { tokenize, type Token } from "./tokens";

const cache = new Map<string, ParsedRequisite>();

export function parseRequisite(
  html: string | null | undefined,
  context: RequisiteContext = {},
): ParsedRequisite {
  // Join inline fragments before resolving short codes. A campus digit may
  // be in a separate span from the rest of the code.
  const resolved = resolveAbbreviations(htmlToLines(html, true).join("\n"), context);
  const additional = context.kind !== "prereq" && /\badditional\b/i.test(html ?? "");
  const prior = additional && context.prerequisitesText;
  // Cache the resolved wording, never the first catalogue's guess for a short code.
  const key = [
    resolved, context.kind, context.courseCode, context.corequisitesText,
    prior && resolveAbbreviations(htmlToLines(prior, true).join("\n"), context), !!context.catalogue,
  ].join("\u0000");
  const cached = cache.get(key);

  if (cached) {
    return cached;
  }

  const prerequisite = prior ? parseRequisite(prior, { ...context, kind: "prereq" }).root : null;
  const result = computeParsedRequisite(resolved, context, prerequisite);
  cache.set(key, result);
  return result;
}

function computeParsedRequisite(
  plain: string,
  context: RequisiteContext,
  prerequisite: ReqNode | null,
): ParsedRequisite {
  const lines = (context.catalogue ? plain : completeCampusDigits(plain)).split("\n").filter(Boolean);
  const courseCodes = scanCourseCodes(lines.join(" "));

  try {
    const statements = readStatements(lines, context.kind);
    if (plain && (context.kind ?? "prereq") === "prereq" && context.corequisitesText) {
      statements.push(...prerequisiteExemptions(context.corequisitesText));
    }
    const hasMainRule = statements.some((statement) => statement.kind === "rule");
    const notes = statements.flatMap((statement) => noteText(statement, hasMainRule));
    const asked = statements.map((statement) => askedFor(statement, context.kind));
    const dropped = statements.flatMap((statement) => (statement.kind === "dropped" ? [statement.code] : []));
    const ruleCodes = scanCourseCodes(withoutUnaskedCourses(asked.join(" "))).filter((code) => !dropped.includes(code));
    const requirement = combineStatements(statements);
    const own = context.courseCode ? withoutCourse(requirement, context.courseCode) : requirement;
    const campuses = new Set(courseCodes.filter((code) => /[135]$/.test(code)).map((code) => code.slice(-1)));
    const campus = context.courseCode?.at(-1) ?? (campuses.size === 1 ? campuses.values().next().value : undefined);
    const root = own && withRulesBeside(own, campus, [], prerequisite);
    // Notes that name courses but no rule may still hide one.
    const onlyNotes = statements.every((statement) => statement.kind === "note");
    const confidence =
      root !== null
        ? scoreConfidence(root)
        : requirement !== null || (onlyNotes && courseCodes.length > 0)
          ? "none"
          : "full";

    return { root, confidence, notes, courseCodes, ruleCodes };
  } catch {
    const text = lines.join(" ");
    return {
      root: text.length > 0 ? { type: "text", text } : null,
      confidence: "none",
      notes: [],
      courseCodes,
      ruleCodes: courseCodes,
    };
  }
}

/** Every course code in a piece of calendar HTML or in wording kept from it. */
export function extractCourseCodes(html: string | null | undefined): string[] {
  return scanCourseCodes(htmlToLines(html).join(" "));
}

function scanCourseCodes(text: string): string[] {
  return [...new Set(text.match(new RegExp(REQUIREMENT_CODE, "g")))];
}

// ---------------------------------------------------------------------------
// Combining statements
// ---------------------------------------------------------------------------

/** The wording that names courses to take, including typical preparation subject to approval. */
function askedFor(statement: Statement, kind: RequisiteContext["kind"]): string {
  if (statement.kind === "none") return "";
  if (statement.kind === "alternative" && statement.courses) return statement.courses;
  if (statement.kind !== "note") return statement.text;
  // Link the usual courses without treating examples as mandatory.
  if (/^typically,? this will require\b.*\bcourses such as\b/i.test(statement.text)) return statement.text;
  // "that MATA34H3 be taken simultaneously with MGEA02H3" recommends one course.
  return kind === "recprep" ? statement.text.replace(/\b(?:simultaneously|concurrently)\s+with\b.*/i, "") : "";
}

/** Statements worth showing under the tree. */
function noteText(statement: Statement, hasMainRule: boolean): string[] {
  if (statement.kind === "note" || statement.kind === "dropped") return [statement.text];
  // Another faculty's list beside the main rule also stays readable in full.
  if (statement.kind === "branch" && (facultyFor(statement.label) || (hasMainRule && /^(?:pre|co)-?requisites?\b/i.test(statement.label)))) {
    return [`${statement.label}: ${statement.text}`];
  }
  return [];
}

function combineStatements(statements: readonly Statement[]): ReqNode | null {
  const of = <K extends Statement["kind"]>(kind: K) =>
    statements.filter((statement): statement is Extract<Statement, { kind: K }> => statement.kind === kind);
  const text = (statement: { text: string }): ReqNode => ({ type: "text", text: statement.text });

  let root = joinNodes("and", of("rule").map((statement) => parseRule(statement.text)));
  for (const { text: grades } of of("grades")) root = applyGrades(root, parseRule(grades));
  for (const { code, after } of of("dropped")) if (root) root = dropCourse(root, code, after);

  for (const note of of("alongside")) {
    if (root) root = mapCourses(root, (course) => course.code === note.code
      ? { type: "or", children: [course, { type: "text", text: note.text, concurrentWith: course }] }
      : course);
  }
  for (const note of [...of("concurrent"), ...of("substitute")]) {
    if (root) root = applyCourseNote(root, note);
  }

  const branches = of("branch");
  const others = of("otherwise");
  if (others.length > 0) {
    // "RC students: 9.0 credits, or enrolment in ASMAJ1254 and 9.0 credits":
    // being one of those students is part of the first option.
    root = joinNodes("or", [
      ...(root ? [root] : []),
      ...branches.map(({ label, text }): ReqNode => ({
        type: "and",
        children: [{ type: "text", text: `Only for ${studentsIn(label)}` }, parseRule(text)],
      })),
      ...others.map((statement) => parseRule(statement.text)),
    ]);
  } else if (root === null && branches.length === 1) {
    root = onlyFor(branches[0]!.label, branches[0]!.text);
  } else if (branches.length > 0) {
    const paths = branches.map(({ label, text }) => audiencePath(label, text));
    const exceptFaculties = paths.flatMap((path) => path.faculties ?? []);
    if (root && exceptFaculties.length) root = { ...normalize(root), exceptFaculties };
    root = joinNodes("or", [...(root ? [root] : []), ...paths]);
  }

  root = joinNodes("or", [...(root ? [root] : []), ...of("alternative").map((route): ReqNode =>
    route.courses ? { type: "and", children: [parseRule(route.courses), text(route)] } : text(route))]);
  root = joinNodes("and", [
    ...(root ? [root] : []),
    ...of("onlyFor").map((statement) => onlyFor(statement.audience, statement.text)),
    ...of("condition").map(text),
  ]);
  return root && normalizeRoot(root);
}

function joinNodes(type: "and" | "or", children: ReqNode[]): ReqNode | null {
  return children.length > 1 ? { type, children } : (children[0] ?? null);
}

function audiencePath(label: string, rule: string): ReqNode {
  const faculty = facultyFor(label);
  return { type: "and", label, children: [parseRule(rule)], ...(faculty ? { faculties: [faculty] } : {}) };
}

/** An unknown program or placement stays conditional on the student. */
function onlyFor(audience: string, rule: string): ReqNode {
  if (facultyFor(audience)) return { type: "or", children: [audiencePath(audience, rule)] };
  return {
    type: "or",
    children: [parseRule(rule), { type: "text", text: `Only needed by ${studentsIn(audience)}` }],
  };
}

function studentsIn(audience: string): string {
  return audience
    .replace(/^for\s+/i, "")
    .replace(/^if\s+enrolled/i, "students enrolled")
    .replace(/\s+only$/i, "")
    .replace(/^Students\b/, "students");
}

/** Apply a condition to the named course without changing the other routes. */
function applyCourseNote(root: ReqNode, note: Extract<Statement, { kind: "concurrent" | "substitute" }>): ReqNode {
  const options = parseRule(note.text);
  return mapCourses(root, (course) => {
    if (course.code !== note.code) return course;
    if (note.kind === "concurrent") {
      // The transcript can prove prior completion but cannot rule out concurrent enrolment.
      const concurrent: ReqNode = { type: "text", text: `Enrol concurrently in ${note.text}`, concurrentWith: normalize(options) };
      return { type: "and", children: [course, { type: "or", children: [options, concurrent] }] };
    }
    const audience: ReqNode = { type: "text", text: `Only for ${note.audience}` };
    const replacement: ReqNode = { type: "and", children: [audience, parseRule(note.minimum), options] };
    return { type: "or", children: [course, replacement] };
  });
}

/** Puts stated grades on the courses already listed, and adds any that are not. */
function applyGrades(root: ReqNode | null, grades: ReqNode): ReqNode | null {
  const minimums = new Map<string, number>();
  const collect = (node: ReqNode): void => {
    if (node.type === "course" && node.minGrade !== undefined) minimums.set(node.code, node.minGrade);
    else if (isGroupNode(node)) node.children.forEach(collect);
  };
  collect(normalize(grades));

  const listed = new Set(collectCourseCodes(root));
  const graded = root && mapCourses(root, (course) => {
    const minGrade = course.minGrade ?? minimums.get(course.code);
    return minGrade === undefined ? course : { ...course, minGrade };
  });
  const missing = [...minimums]
    .filter(([code]) => !listed.has(code))
    .map(([code, minGrade]): ReqNode => ({ type: "course", code, minGrade }));
  // Prose such as "each 300-level course" stays visible.
  return joinNodes("and", [...(graded ? [graded] : []), ...(minimums.size > 0 ? missing : [grades])]);
}

/** Removes a course that is no longer needed, at all or once another is done. */
function dropCourse(root: ReqNode, code: string, after: readonly string[]): ReqNode {
  return mapCourses(root, (course) => {
    if (course.code !== code) return course;
    return after.length === 0
      ? { type: "text", text: "" }
      : { type: "or", children: [course, ...after.map((done): ReqNode => ({ type: "course", code: done, timing: "prior" }))] };
  });
}

/** A course cannot be required to take itself, e.g. "or placement in FSL102H1". */
function withoutCourse(root: ReqNode | null, code: string): ReqNode | null {
  if (!root || !collectCourseCodes(root).includes(code)) return root;
  return normalizeRoot(
    mapCourses(root, (course) => (course.code === code ? { type: "text", text: "" } : course)),
  );
}

/**
 * Tells each credit amount which rules it has to share courses with. In
 * "LIN101H1, and 1.0 credit in LIN" the LIN101H1 may not count twice.
 */
function withRulesBeside(
  node: ReqNode,
  campus: string | undefined,
  siblings: readonly ReqNode[],
  prerequisite: ReqNode | null,
): ReqNode {
  if (node.type === "credits") {
    if (campus) node = { ...node, campus };
    if (node.includes && siblings.length === 1 && siblings[0]?.type === "nOf" && siblings[0].credits) {
      node = { ...node, includedCodes: collectCourseCodes(siblings[0]) };
    }
    const besides = rulesUsingCredits(node, siblings);
    if (!besides.length && prerequisite && isAdditional(node)) besides.push(prerequisite);
    return besides.length > 0 ? { ...node, besides } : node;
  }
  if (node.type === "nOf" && node.additional) {
    const besides = rulesBeside(siblings);
    if (!besides.length && prerequisite) besides.push(prerequisite);
    return besides.length > 0 ? { ...node, besides } : node;
  }
  if (!isGroupNode(node)) return node;

  // Sibling references are also evaluated when setting courses aside.
  const others = node.children.map((child) => child.type === "credits" && campus ? { ...child, campus } : child);
  const children = others.map((child) =>
    withRulesBeside(
      child,
      campus,
      node.type === "and" ? [...siblings, ...others.filter((other) => other !== child)] : siblings,
      prerequisite,
    ),
  );
  return { ...node, children };
}

// "A or another course if A is complete" needs the other course precisely
// when A is already on the transcript. Only the offering check has a plan.
export const CONDITIONAL_FALLBACK = new RegExp(`^(${CODE}) or ([^;]+) if \\1 (?:is (?:already )?complete|has been completed)\\.?$`, "i");

/** Parses one rule. Text whose brackets do not match stays as written, after any opening total. */
function parseRule(text: string): ReqNode {
  if (CONDITIONAL_FALLBACK.test(text)) return { type: "text", text };
  const tokens = tokenize(regroupBrackets(text));
  if (bracketsBalanced(tokens)) return new Parser(tokens).parseSequence();

  const [first] = tokens;
  if (first?.kind !== "credits" || !first.includes) return { type: "text", text };
  const rest = text.slice(text.indexOf(first.raw) + first.raw.length).replace(INCLUDING, "");
  return { type: "and", children: [{ type: "credits", raw: first.raw, includes: true }, { type: "text", text: rest }] };
}

function bracketsBalanced(tokens: Token[]): boolean {
  let depth = 0;

  for (const token of tokens) {
    if (token.kind === "lparen") {
      depth += 1;
    } else if (token.kind === "rparen") {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }

  return depth === 0;
}

// ---------------------------------------------------------------------------
// Recursive-descent parser
// ---------------------------------------------------------------------------

const UNCLEAR =
  "The calendar wording is unclear, so check whether this is enough without the other courses";

class Parser {
  private readonly tokens: Token[];
  private readonly mixesJoins: boolean;
  private pos = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
    // UTM and UTSC write "A or B and C" for both readings. Elsewhere "and"
    // binds more tightly than "or".
    const codes = tokens.flatMap((token) => (token.kind === "course" ? [token.code] : []));
    this.mixesJoins = codes.length > 0 && codes.every((code) => /[35]$/.test(code));
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private next(): Token | undefined {
    return this.tokens[this.pos++];
  }

  private atOperator(value: ";" | "," | "/"): boolean {
    const token = this.peek();
    return token?.kind === "op" && token.value === value;
  }

  private atSegmentEnd(): boolean {
    const token = this.peek();
    return (
      token === undefined || token.kind === "rparen" || token.kind === "waiver" || this.atOperator(";")
    );
  }

  /** True when nothing follows the bracket that opens here in this segment. */
  private bracketEndsSegment(): boolean {
    let depth = 0;
    let end = this.pos;
    do {
      const kind = this.tokens[end]?.kind;
      if (kind === "lparen") depth += 1;
      else if (kind === "rparen") depth -= 1;
      end += 1;
    } while (depth > 0 && end < this.tokens.length);
    const following = this.tokens[end];
    return following === undefined || following.kind === "rparen" || (following.kind === "op" && following.value === ";");
  }

  /** A sequence separated by `;` (AND). */
  parseSequence(): ReqNode {
    const parts: ReqNode[] = [this.parseCommaList()];

    while (this.atOperator(";")) {
      this.next();
      parts.push(this.parseCommaList());
    }

    return this.withWaiver("group", parts.length === 1 ? parts[0]! : { type: "and", children: parts });
  }

  /** Adds a closing "or permission of the instructor" beside all it covers. */
  private withWaiver(covers: "group" | "list", node: ReqNode): ReqNode {
    const token = this.peek();
    if (token?.kind !== "waiver" || token.covers !== covers) return node;
    this.next();
    return { type: "or", children: [node, { type: "text", text: token.text }] };
  }

  /**
   * A comma-separated list. Commas mean AND unless an "any of the following"
   * marker at this level switches them to OR. An `nOf` marker consumes the
   * remainder of the comma list as its children.
   */
  private parseCommaList(): ReqNode {
    const start = this.pos;
    let orMode = false;
    const parts: ReqNode[] = [];

    // A leading "any of the following" flips the whole list to OR.
    if (this.peek()?.kind === "anyOf") {
      this.next();
      orMode = true;
    }

    while (!this.atSegmentEnd()) {
      const token = this.peek();

      if (token?.kind === "nOf") {
        this.next();
        parts.push(this.parseNOf(token.n));
        continue;
      }

      if (token?.kind === "anyOf") {
        this.next();
        if (parts.length === 0) {
          // No preceding content: the whole list is the OR options.
          orMode = true;
          continue;
        }
        // Preceding content (e.g. a credits leaf): the following list is a
        // self-contained OR group ANDed with what came before.
        parts.push(this.parseOrList());
        continue;
      }

      parts.push(this.parseWordOr());

      if (this.atOperator(",")) {
        this.next();
      }
      // Otherwise fall through: adjacent items with no comma separator (e.g.
      // "1.0 credit from any of the following: A, B") continue the same list.
      // Punctuation-only runs are dropped by the tokenizer, so trailing "."
      // does not leak in as a spurious text leaf here.
    }

    const list = this.tokens.slice(start, this.pos);
    const last = orMode ? null : closingOption(list);
    const join = list.at(-2);
    if (last?.kind === "course" && join?.kind === "or" && !join.any) {
      // "A, B or C" can mean any one of them, or A and either of the others.
      const needs = parts.map((part) => (part.type === "or" ? part.children : [part]));
      return this.withWaiver("list", bothReadings(needs.flat().map((option) => [option]), needs));
    }
    const type = orMode || last ? "or" : "and";
    return this.withWaiver("list", parts.length === 1 ? parts[0]! : { type, children: parts });
  }

  /**
   * Parse the remainder of the current segment as an OR of comma/`/`-separated
   * options (used after a mid-list "any of the following" marker).
   */
  private parseOrList(): ReqNode {
    const options: ReqNode[] = [];

    while (!this.atSegmentEnd()) {
      options.push(this.parseWordOr());

      if (this.atOperator(",")) {
        this.next();
        continue;
      }
      break;
    }

    return options.length === 1
      ? options[0]!
      : { type: "or", children: options };
  }

  /**
   * `nOf`: consumes a comma-separated list (each element may be an OR of
   * `/`-joined items) until the segment ends (rparen, `;`, or end of input) or
   * a comma leads to a credit total or prose, which is a rule of its own.
   */
  private parseNOf(n: number): ReqNode {
    const children: ReqNode[] = [];
    // "one of [A, B, or C]" brackets the list itself.
    if (this.peek()?.kind === "lparen" && this.bracketEndsSegment()) {
      this.next();
      const list = this.parseNOf(n);
      this.next();
      return list;
    }

    while (!this.atSegmentEnd()) {
      // Repeated quantifiers introduce separate requirements (HMB310H1).
      if (children.length && this.peek()?.kind === "nOf") break;
      // A final "or" enumerates another choice. Parenthesized alternatives
      // and slash chains still form a single choice within the count.
      children.push(this.parseWordAnd());

      const afterOr = this.peek()?.kind === "or";
      if (!afterOr && !this.atOperator(",")) break;
      this.next();
      const following = this.peek()?.kind;
      if (!afterOr && (following === "credits" || following === "text")) break;
    }

    // "two of A/B/C" counts the courses, as one group could never give two.
    const [first] = children;
    return { type: "nOf", n, children: n > children.length && first?.type === "or" ? first.children : children };
  }

  /** Items joined by "and" and "or" without brackets. */
  private parseWordOr(): ReqNode {
    const items = [this.parseSlashList()];
    const joins: Array<"and" | "or"> = [];

    for (let join = this.peek()?.kind; join === "and" || join === "or"; join = this.peek()?.kind) {
      this.next();
      joins.push(join);
      items.push(this.parseSlashList());
    }

    const options = splitAt(items, joins, "or");
    const loose: ReqNode = {
      type: "or",
      children: options.map((option): ReqNode => ({ type: "and", children: option })),
    };
    return this.mixesJoins && new Set(joins).size > 1
      ? bothReadings(options, splitAt(items, joins, "and"))
      : loose;
  }

  private parseWordAnd(): ReqNode {
    const parts = [this.parseSlashList()];
    while (this.peek()?.kind === "and") {
      this.next();
      parts.push(this.parseSlashList());
    }
    return parts.length === 1 ? parts[0]! : { type: "and", children: parts };
  }

  /** An OR chain joined by `/`. */
  private parseSlashList(): ReqNode {
    const parts: ReqNode[] = [this.parsePrimary()];

    while (this.atOperator("/")) {
      this.next();
      parts.push(this.parsePrimary());
    }

    return parts.length === 1 ? parts[0]! : { type: "or", children: parts };
  }

  private parsePrimary(): ReqNode {
    const token = this.next();

    if (token === undefined) {
      return { type: "text", text: "" };
    }

    if (token.kind === "lparen") {
      const inner = this.parseSequence();
      if (this.peek()?.kind === "rparen") {
        this.next();
      }
      return inner;
    }

    if (token.kind === "course") {
      return courseNode(token.code, token.minGrade);
    }

    if (token.kind === "creditList") {
      const { credits, entries, additional } = token;
      const largest = Math.max(...entries.flatMap(collectCourseCodes).map((code) => courseCreditWeight(code) ?? 0));
      return {
        type: "nOf",
        n: Math.ceil(credits / largest),
        credits,
        children: entries,
        ...(additional ? { additional: true } : {}),
      };
    }

    if (token.kind === "credits") {
      // A quantity introducing a course list isn't an unrestricted total.
      if (this.peek()?.kind === "anyOf") return { type: "text", text: token.raw };
      return { type: "credits", raw: token.raw, ...(token.includes ? { includes: true } : {}) };
    }

    if (token.kind === "text") {
      return { type: "text", text: token.text };
    }

    if (token.kind === "nOf") {
      return this.parseNOf(token.n);
    }

    if (token.kind === "anyOf") {
      return this.parseOrList();
    }

    // Stray operator / rparen: empty text leaf (dropped on normalize).
    return { type: "text", text: "" };
  }
}

function courseNode(code: string, minGrade: number | undefined): ReqNode {
  return minGrade === undefined
    ? { type: "course", code }
    : { type: "course", code, minGrade };
}

/** The last item of "A, B or C", where only courses come before the "or". */
function closingOption(tokens: readonly Token[]): Token | null {
  const last = tokens.at(-1);
  const others = tokens.slice(0, -1);
  const isList =
    others.length > 3 &&
    others.every((token, index) =>
      index % 2 === 0
        ? token.kind === "course"
        : index === others.length - 1
          ? token.kind === "or"
          : token.kind === "op" && token.value === ",",
    );
  if (!isList || !last) return null;
  return last.kind === "course" || (last.kind === "text" && !EQUIVALENT.test(last.text)) ? last : null;
}

function splitAt(items: ReqNode[], joins: Array<"and" | "or">, separator: "and" | "or"): ReqNode[][] {
  const groups: ReqNode[][] = [[items[0]!]];
  joins.forEach((join, index) => {
    const item = items[index + 1]!;
    if (join === separator) groups.push([item]);
    else groups.at(-1)!.push(item);
  });
  return groups;
}

/**
 * "A or B and C" can mean A or (B and C), or (A or B) and C. Meeting the
 * second always meets the first, so only what the first alone accepts is unclear.
 */
function bothReadings(options: ReqNode[][], needs: ReqNode[][]): ReqNode {
  const strict: ReqNode = { type: "and", children: needs.map((need): ReqNode => ({ type: "or", children: need })) };
  const loose = options.filter((option) => !needs.every((need) => need.some((item) => option.includes(item))));
  const toNodes = (group: ReqNode[][]) => group.map((option): ReqNode => ({ type: "and", children: option }));
  // Prose is already something to check, so it needs no extra warning.
  const [prose, unclear] = [loose.filter(isProse), loose.filter((option) => !isProse(option))];
  const warned: ReqNode[] =
    unclear.length === 0
      ? []
      : [{ type: "and", children: [{ type: "or", children: toNodes(unclear) }, { type: "text", text: UNCLEAR }] }];
  return { type: "or", children: [strict, ...toNodes(prose), ...warned] };
}

function isProse(option: ReqNode[]): boolean {
  return option.every(isTextNode);
}

// ---------------------------------------------------------------------------
// Post-processing
// ---------------------------------------------------------------------------

/** One from a short list and one from a larger list containing it need two distinct picks. */
function separateSelections(children: ReqNode[]): ReqNode | null {
  if (children.length !== 2 || !children.every((node) =>
    node.type === "nOf" && node.n === 1 && !node.credits && node.children.length > 1 &&
    node.children.every((child) => child.type === "course" && child.minGrade === undefined)
  )) return null;
  const [short, long] = children.slice().sort((a, b) => collectCourseCodes(a).length - collectCourseCodes(b).length);
  const codes = new Set(collectCourseCodes(long!));
  if (long?.type !== "nOf" || !short || !collectCourseCodes(short).every((code) => codes.has(code))) return null;
  return { type: "and", children: [short, { ...long, n: 2 }] };
}

function normalizeRoot(root: ReqNode): ReqNode | null {
  const node = normalize(root);
  return isTextNode(node) && node.text.trim() === "" ? null : node;
}

function normalize(node: ReqNode): ReqNode {
  if (!isGroupNode(node)) {
    return node;
  }

  let children = node.children
    .map(normalize)
    .filter((child) => !(isTextNode(child) && child.text.trim().length === 0));

  if (node.type === "and" || node.type === "or") {
    children = children.flatMap((child) =>
      child.type === node.type && labelOf(child) === undefined && !child.exceptFaculties ? child.children : [child],
    );
  }

  children = dedupe(children);
  if (node.type === "and") children = withoutLowerGrades(children);

  if (node.type === "nOf") {
    return { ...node, children };
  }

  if (children.length === 0) {
    return { type: "text", text: "" };
  }

  if (node.type === "and") {
    if (node.label !== undefined) return { ...node, children };
    const selections = separateSelections(children);
    if (selections) return selections;
    const pair = withPairAverage(children);
    if (pair) return pair;
  }

  // An audience must remain a separate path, even if it is the only one.
  if (children.length === 1 && !children[0]!.faculties && !children[0]!.exceptFaculties) {
    return children[0]!;
  }

  return { ...node, children };
}

/** "(A, B) (average of both must be 80%)" puts one minimum on the pair. */
function withPairAverage(children: ReqNode[]): ReqNode | null {
  const [first, second, note] = children;
  if (children.length !== 3 || first?.type !== "course" || second?.type !== "course" || note?.type !== "text") {
    return null;
  }
  const match = note.text.match(/^average of both must be (\d{1,3})\s*%$/i) ??
    note.text.match(/^with at least an? (\d{1,3})\s*% average across both courses$/i);
  if (!match || first.code === second.code) return null;
  const minAverage = Number(match[1]);
  return { type: "and", children: [first, second], minAverage, label: `Minimum average of ${minAverage}%` };
}

function labelOf(node: GroupNode): string | undefined {
  return node.type === "and" ? node.label : undefined;
}

/** "CHM120H5 with a minimum grade of 60% in CHM120H5" names one course twice. */
function withoutLowerGrades(children: ReqNode[]): ReqNode[] {
  return children.filter(
    (child) =>
      child.type !== "course" ||
      child.minGrade !== undefined ||
      !children.some((other) => other.type === "course" && other !== child && other.code === child.code),
  );
}

function dedupe(children: ReqNode[]): ReqNode[] {
  const seen = new Set<string>();
  const result: ReqNode[] = [];

  for (const child of children) {
    const key = leafKey(child);
    if (key !== null) {
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
    }
    result.push(child);
  }

  return result;
}

function leafKey(node: ReqNode): string | null {
  if (node.type === "course") {
    return `course:${node.code}:${node.minGrade ?? ""}`;
  }
  if (node.type === "credits") {
    return `credits:${node.raw}`;
  }
  if (node.type === "text") {
    return `text:${node.text}`;
  }
  return null;
}

function containsUnknownCredits(node: ReqNode): boolean {
  if (node.type === "credits") return !canEvaluateCredits(node);
  if (node.type === "nOf" && node.additional && !node.besides) return true;
  return isGroupNode(node) && node.children.some(containsUnknownCredits);
}

function scoreConfidence(root: ReqNode): ParseConfidence {
  if (isTextNode(root)) {
    return "none";
  }

  const hasStructural = containsStructuralLeaf(root);
  const hasText = containsTextLeaf(root);

  if (!hasStructural) {
    return "none";
  }

  return hasText || containsUnknownCredits(root) ? "partial" : "full";
}

export { collectCourseCodes };
