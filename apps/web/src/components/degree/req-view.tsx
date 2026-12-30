import type { ClauseStatus, ProgramReq } from "@better-ttb/shared";
import { evaluateRequirement } from "@better-ttb/shared";
import { Check } from "lucide-react";
import * as React from "react";

import type { RequisiteGraph } from "@/lib/requisites/graph";
import { cn } from "@/lib/utils";
import { usePassedCourses } from "@/lib/use-passed-courses";
import { PathCourseChip, SATISFIED_CHIP_CLASSES } from "./path-course-chip";
import { formatCredits } from "./program-meta";

/**
 * Draws a parsed `ProgramReq` two ways: compact chip rows, and an outline with
 * a status marker per part. Both work from the {@link ReqView} model, which
 * tidies the parse for reading: headings are split from their options and
 * groups that add nothing (one item, or "all of" inside "all of") disappear.
 */

/** Options shown before the "+N more" expander appears. */
const OPTION_CAP = 14;

/** Longer leading text is prose, not a heading. */
const HEADING_MAX_LENGTH = 80;

/** Courses that are all required share one step when there are more than this. */
const REQUIRED_RUN_MAX = 3;

/** The parser reads bare lists of electives as "all required". */
const REQUIRED_LIST_MAX = 8;

/** On a phone, steps stop indenting past this depth so chips keep some width. */
const MAX_STEP_INDENT = 3;

// ---------------------------------------------------------------------------
// View model
// ---------------------------------------------------------------------------

type LeafReq = Extract<ProgramReq, { kind: "course" | "pool" }>;

export interface GroupView {
  kind: "group";
  /** Judged as parsed, so a group's colour agrees with the clause's status. */
  req: ProgramReq;
  mode: "all" | "one" | "credits";
  label: string;
  /** What the options are, e.g. "Statistics courses". */
  caption: string | null;
  items: readonly ReqView[];
}

interface LeafView {
  kind: "leaf";
  req: LeafReq;
  /** How to judge it, when that isn't `req` itself. */
  judge?: ProgramReq;
}

export type ReqView =
  | LeafView
  | { kind: "text"; text: string }
  | GroupView;

/** Calendar text with the spacing its stripped links leave behind removed. */
export function tidyText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/([([]) /g, "$1")
    .replace(/ ([,;.)\]])/g, "$1")
    .replace(/([)\]])\//g, "$1 /")
    .replace(/^[\s,;:.)\]-]+/, "")
    .trim();
}

/** A clause as its heading, when it starts with one, and what's required. */
export function buildReqView(req: ProgramReq): {
  heading: string | null;
  view: ReqView | null;
} {
  const view = toView(req);

  if (
    view?.kind !== "group" ||
    view.mode !== "all" ||
    view.caption === null ||
    view.caption.length > HEADING_MAX_LENGTH
  ) {
    return { heading: null, view };
  }

  return {
    heading: view.caption,
    view: view.items.length === 1 ? view.items[0]! : { ...view, caption: null },
  };
}

function toView(req: ProgramReq): ReqView | null {
  switch (req.kind) {
    case "course":
    case "pool":
      return { kind: "leaf", req };

    case "coverage":
      return { kind: "text", text: tidyText(req.description) };

    case "text": {
      const text = tidyText(req.text);
      return text.length === 0 ? null : { kind: "text", text };
    }

    case "allOf":
      return groupView(req, "all", "All of", req.items);

    case "oneOf":
      return groupView(req, "one", "One of", req.items);

    case "chooseCredits":
      return groupView(
        req,
        "credits",
        // The parser reads some credit counts as 0.
        req.minCourses
          ? `${req.minCourses} courses (${formatCredits(req.credits)} credits)`
          : req.credits > 0 ? `${formatCredits(req.credits)} credits` : "Credits",
        req.from,
      );
  }
}

function groupView(
  req: ProgramReq,
  mode: GroupView["mode"],
  label: string,
  children: readonly ProgramReq[],
): ReqView | null {
  const items = children.flatMap((child): ReqView[] => {
    const view = toView(child);

    if (view === null) {
      return [];
    }

    return view.kind === "group" &&
      view.mode === mode &&
      mode !== "credits" &&
      view.caption === null
      ? [...view.items]
      : [view];
  });

  // The parser splits text at commas and slashes, so a heading can arrive in
  // several pieces.
  const firstOption = items.findIndex((item) => item.kind !== "text");
  const texts = items
    .slice(0, firstOption === -1 ? items.length : firstOption)
    .map((item) => (item.kind === "text" ? item.text : ""));

  if (firstOption === -1) {
    const text = texts.join(mode === "all" ? ", " : " / ");

    if (mode !== "credits") {
      return text.length === 0 ? null : { kind: "text", text };
    }

    return {
      kind: "group",
      req,
      mode,
      label: text.length === 0 ? label : `${label} from`,
      caption: text.length === 0 ? null : text,
      items: [],
    };
  }

  const options = items
    .slice(firstOption)
    .map((item): ReqView =>
      mode !== "all" &&
      item.kind === "leaf" &&
      item.req.kind === "pool" &&
      item.req.credits === null
        ? // As an option, "any 200-level course" is done after one course.
          {
            ...item,
            judge: { kind: "chooseCredits", credits: 0.5, from: [item.req] },
          }
        : item,
    );

  if (mode !== "credits" && options.length === 1 && texts.length === 0) {
    return options[0]!;
  }

  return {
    kind: "group",
    req,
    mode,
    label: mode === "credits" ? `${label} from` : label,
    caption: texts.length === 0 ? null : texts.join(", "),
    items: options,
  };
}

/** Whether a requirement nests, so that an outline shows more than its chips do. */
export function hasSteps(view: ReqView | null): view is GroupView {
  if (view?.kind !== "group") {
    return false;
  }

  const parts = view.items.filter((item) => item.kind !== "text");

  return parts.some(
    (part) =>
      part.kind === "group" &&
      (parts.length > 1 ? part.items.length > 0 : hasSteps(part)),
  );
}

function nestingDepth(view: ReqView): number {
  return view.kind === "group"
    ? 1 + Math.max(0, ...view.items.map(nestingDepth))
    : 0;
}

/** "All of", unless it's so long that it's more likely a list to pick from. */
function requiredLabel(group: GroupView): string {
  const courses = group.items.filter(
    (item) => item.kind === "leaf" && item.req.kind === "course",
  );

  return courses.length > REQUIRED_LIST_MAX ? "Courses" : "All of";
}

/** Splits options into groups and the runs of plain options between them. */
function splitRuns(
  items: readonly ReqView[],
  belongs: (item: ReqView) => boolean,
): (ReqView | ReqView[])[] {
  const result: (ReqView | ReqView[])[] = [];

  for (const item of items) {
    const last = result.at(-1);

    if (!belongs(item)) {
      result.push(item);
    } else if (Array.isArray(last)) {
      last.push(item);
    } else {
      result.push([item]);
    }
  }

  return result;
}

const isPlain = (item: ReqView): boolean => item.kind !== "group";
const isLeaf = (item: ReqView): boolean => item.kind === "leaf";

type Assignments = ReadonlyMap<ProgramReq, readonly string[]>;

interface ReqContextValue {
  assignments: Assignments | undefined;
  creditWeights: Readonly<Record<string, number | null>>;
  graph: RequisiteGraph | null;
  onOpenCourse: (code: string) => void;
}

const ReqContext = React.createContext<ReqContextValue | null>(null);

export function ReqProvider({
  assignments,
  creditWeights,
  graph,
  onOpenCourse,
  children,
}: ReqContextValue & { children: React.ReactNode }): React.ReactElement {
  const value = React.useMemo<ReqContextValue>(
    () => ({ graph, onOpenCourse, assignments, creditWeights }),
    [graph, onOpenCourse, assignments, creditWeights],
  );

  return <ReqContext.Provider value={value}>{children}</ReqContext.Provider>;
}

function useReqContext(): ReqContextValue {
  const value = React.useContext(ReqContext);

  if (value === null) {
    throw new Error("Requirement view rendered outside <ReqProvider>");
  }

  return value;
}

// The steps view sometimes regroups options. Its leaves still refer to the
// original nodes, so only collect courses awarded to those exact options.
function assignedCodes(req: ProgramReq, assignments: Assignments): readonly string[] {
  switch (req.kind) {
    case "oneOf":
    case "allOf":
    case "chooseCredits": {
      const children = req.kind === "chooseCredits" ? req.from : req.items;
      return children.flatMap((item) => assignedCodes(item, assignments));
    }
    default:
      return assignments.get(req) ?? [];
  }
}

function useReqStatus(req: ProgramReq): ClauseStatus {
  const { assignments, creditWeights } = useReqContext();
  return React.useMemo(
    () => evaluateRequirement(
      req,
      assignments ? assignedCodes(req, assignments) : [],
      creditWeights,
    ),
    [assignments, creditWeights, req],
  );
}

/** Only the outermost fulfilled group is filled, so shades never pile up. */
const MET_GROUP_CLASSES =
  "border-emerald-600/40 bg-emerald-500/15 in-data-met:bg-transparent dark:border-emerald-500/40";

/** Muted text that keeps its contrast on tinted groups, where grey wouldn't. */
const LABEL_CLASSES =
  "text-[11px] font-medium tracking-wide text-foreground/70 uppercase";

const FOCUS_RING_CLASSES =
  "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

function MetNote(): React.ReactElement {
  return <span className="sr-only">Fulfilled:</span>;
}

// ---------------------------------------------------------------------------
// Compact view
// ---------------------------------------------------------------------------

export function ReqBlock({ view }: { view: ReqView }): React.ReactElement {
  if (view.kind === "text") {
    return <Prose>{view.text}</Prose>;
  }

  if (view.kind === "leaf") {
    return (
      <OptionRow>
        <Leaf view={view} />
      </OptionRow>
    );
  }

  if (view.mode !== "all") {
    return <PickBlock view={view} />;
  }

  // Everything here is required, one line each.
  return (
    <div className="space-y-1.5">
      {view.caption !== null && <Prose>{view.caption}</Prose>}
      {splitRuns(view.items, isLeaf).map((part, index) =>
        Array.isArray(part) ? (
          <OptionRow key={index}>
            {part.length > 1 && (
              <span className={LABEL_CLASSES}>{requiredLabel(view)}</span>
            )}
            <CappedItems items={part} />
          </OptionRow>
        ) : part.kind === "group" ? (
          <Part key={index} req={part.req}>
            <ReqBlock view={part} />
          </Part>
        ) : (
          <ReqBlock key={index} view={part} />
        ),
      )}
    </div>
  );
}

/** One required part of a clause, tinted once it's fulfilled. */
function Part({
  req,
  children,
}: {
  req: ProgramReq;
  children: React.ReactNode;
}): React.ReactElement {
  const met = useReqStatus(req) === "met";

  return (
    <div
      data-met={met || undefined}
      className={cn(
        "transition-colors",
        // The offset keeps the label aligned with the untinted parts.
        met && "-mx-1.5 w-fit rounded-md border px-[5px] py-1",
        met && MET_GROUP_CLASSES,
      )}
    >
      {met && <MetNote />}
      {children}
    </div>
  );
}

/** "One of" or "N credits from", followed by the options. */
function PickBlock({ view }: { view: GroupView }): React.ReactElement {
  const groups = view.items.filter((item) => item.kind === "group");
  const stacked =
    groups.length > 2 || groups.some((group) => nestingDepth(group) > 1);

  if (!stacked) {
    const choice = view.req.kind === "chooseCredits" ? view.req : null;
    return (
      <>
        <OptionRow>
          <GroupLabel view={view} />
          <CappedItems items={view.items} />
        </OptionRow>
        {choice?.minimums?.map(({ credits, level, exact }) => (
          <Prose key={level}>
            Include at least {formatCredits(credits)} cr at the {level}
            {exact ? "" : "+"} level
          </Prose>
        ))}
        {choice?.limit && (
          <Prose>
            At most {formatCredits(choice.limit.credits)} cr from{" "}
            {choice.limit.courses.join(", ")} combined
          </Prose>
        )}
      </>
    );
  }

  return (
    <div className="space-y-1">
      <OptionRow>
        <GroupLabel view={view} />
      </OptionRow>
      {splitRuns(view.items, isPlain).map((part, index) =>
        Array.isArray(part) ? (
          <OptionRow key={index} className="px-1.5 py-1">
            <CappedItems items={part} />
          </OptionRow>
        ) : part.kind === "group" ? (
          <Option key={index} view={part} />
        ) : null,
      )}
    </div>
  );
}

/** One alternative on a line of its own. */
function Option({ view }: { view: GroupView }): React.ReactElement {
  const met = useReqStatus(view.req) === "met";

  return (
    <div
      data-met={met || undefined}
      className={cn(
        "w-fit max-w-full rounded-md border px-[5px] py-[3px] transition-colors",
        met ? MET_GROUP_CLASSES : "border-transparent bg-foreground/[0.035]",
      )}
    >
      {met && <MetNote />}
      {view.mode === "credits" ? (
        <PickBlock view={view} />
      ) : (
        <OptionRow>
          <Joined view={view} depth={1} />
        </OptionRow>
      )}
    </div>
  );
}

function GroupLabel({ view }: { view: GroupView }): React.ReactElement {
  return (
    <>
      <span className={LABEL_CLASSES}>{view.label}</span>
      {view.caption !== null && (
        <span className="text-xs text-foreground/70">{view.caption}</span>
      )}
    </>
  );
}

function Prose({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>
  );
}

// ---------------------------------------------------------------------------
// Inline level
// ---------------------------------------------------------------------------

function Inline({
  view,
  depth,
}: {
  view: ReqView;
  depth: number;
}): React.ReactElement {
  switch (view.kind) {
    case "leaf":
      return <Leaf view={view} />;

    case "text":
      return <span className="text-xs text-foreground/70">{view.text}</span>;

    case "group":
      return <InlineGroup view={view} depth={depth} />;
  }
}

/**
 * A group inside a line. Unfulfilled, the first level is outlined and deeper
 * ones use brackets, because boxes within boxes are hard to tell apart.
 */
function InlineGroup({
  view,
  depth,
}: {
  view: GroupView;
  depth: number;
}): React.ReactElement {
  const met = useReqStatus(view.req) === "met";
  const bracketed = !met && depth > 1;

  return (
    <span
      data-met={met || undefined}
      className={cn(
        "inline-flex max-w-full flex-wrap items-center gap-1 transition-colors",
        !bracketed && "rounded-lg border px-1 py-0.5",
        !bracketed && (met ? MET_GROUP_CLASSES : "border-foreground/15"),
      )}
    >
      {met && <MetNote />}
      {bracketed && <Bracket>(</Bracket>}
      <Joined view={view} depth={depth + 1} />
      {bracketed && <Bracket>)</Bracket>}
    </span>
  );
}

function Bracket({ children }: { children: string }): React.ReactElement {
  return <span className="text-sm text-foreground/70">{children}</span>;
}

/** A group's items, joined by "+" or "or". */
function Joined({
  view,
  depth,
}: {
  view: GroupView;
  depth: number;
}): React.ReactElement {
  if (view.mode === "credits") {
    return (
      <>
        <span className="pl-0.5 text-xs text-foreground/70">
          {view.label}
          {view.caption !== null && ` ${view.caption}`}
        </span>
        <CappedItems items={view.items} depth={depth} />
      </>
    );
  }

  return (
    <>
      {view.caption !== null && (
        <span className="pl-0.5 text-xs text-foreground/70">{view.caption}</span>
      )}
      {view.items.map((item, index) => (
        <React.Fragment key={index}>
          {index > 0 && (
            <span className="text-[11px] font-medium text-foreground/70">
              {view.mode === "all" ? "+" : "or"}
            </span>
          )}
          <Inline view={item} depth={depth} />
        </React.Fragment>
      ))}
    </>
  );
}

function Leaf({ view }: { view: LeafView }): React.ReactElement {
  const { graph, onOpenCourse } = useReqContext();

  return view.req.kind === "course" ? (
    <PathCourseChip
      code={view.req.code}
      graph={graph}
      onOpenCourse={onOpenCourse}
    />
  ) : (
    <PoolPill req={view.req} judge={view.judge ?? view.req} />
  );
}

function PoolPill({
  req,
  judge,
}: {
  req: Extract<ProgramReq, { kind: "pool" }>;
  judge: ProgramReq;
}): React.ReactElement {
  const met = useReqStatus(judge) === "met";
  const description = tidyText(req.description);

  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center rounded-xl border px-2 py-0.5 text-xs",
        met ? SATISFIED_CHIP_CLASSES : "border-foreground/15 text-foreground/70",
      )}
    >
      {met && <MetNote />}
      {!!req.minCourses && `${req.minCourses} ${req.minCourses === 1 ? "course" : "courses"}, `}
      {req.credits !== null && `${formatCredits(req.credits)} credits `}
      {description.length > 0 ? description : "unspecified courses"}
    </span>
  );
}

function OptionRow({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string | undefined;
}): React.ReactElement {
  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)}>
      {children}
    </div>
  );
}

/**
 * Options side by side. Long lists (some programs list over 100 courses) stop
 * at a "+N more" toggle, but never hide one that's completed: it may be why
 * the group is green.
 */
function CappedItems({
  items,
  depth = 1,
}: {
  items: readonly ReqView[];
  depth?: number;
}): React.ReactElement {
  const completed = usePassedCourses();
  const [expanded, setExpanded] = React.useState(false);

  const isShown = (item: ReqView, index: number): boolean =>
    expanded ||
    index < OPTION_CAP ||
    (item.kind === "leaf" &&
      item.req.kind === "course" &&
      item.req.code in completed);
  const hidden = items.filter((item, index) => !isShown(item, index)).length;

  return (
    <>
      {items.map((item, index) =>
        isShown(item, index) ? (
          <Inline key={index} view={item} depth={depth} />
        ) : null,
      )}
      {(hidden > 0 || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          className={cn(
            "rounded-full px-2 py-0.5 text-xs text-foreground/70 underline underline-offset-2 hover:text-foreground",
            FOCUS_RING_CLASSES,
          )}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? "Show fewer" : `+${hidden} more`}
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Steps: the same requirement as an outline
// ---------------------------------------------------------------------------

/** A requirement as an outline: one marked step per part, nested as needed. */
export function ReqSteps({ view }: { view: GroupView }): React.ReactElement {
  return (
    <div className="space-y-1">
      <OptionRow>
        <GroupLabel view={view} />
      </OptionRow>
      <StepList group={view} depth={0} />
    </div>
  );
}

/**
 * What gets a step of its own. Neighbouring plain courses share one ("One of
 * A B C"), since each chip already shows whether it's done.
 */
function toSteps(group: GroupView): ReqView[] {
  return splitRuns(group.items, isLeaf).flatMap((part): ReqView[] => {
    if (!Array.isArray(part)) {
      return [part];
    }

    if (part.length <= (group.mode === "all" ? REQUIRED_RUN_MAX : 1)) {
      return part;
    }

    const items = part.flatMap((item) => (item.kind === "leaf" ? item.req : []));

    // Judged against the whole target, so a list isn't done after one course.
    const [req, label]: [ProgramReq, string] =
      group.req.kind === "chooseCredits"
        ? [{ ...group.req, from: items }, "Any of"]
        : group.mode === "all"
          ? [{ kind: "allOf", items }, requiredLabel(group)]
          : [{ kind: "oneOf", items }, "One of"];

    return [
      { kind: "group", req, mode: group.mode, label, caption: null, items: part },
    ];
  });
}

function StepList({
  group,
  depth,
}: {
  group: GroupView;
  depth: number;
}): React.ReactElement {
  const steps = React.useMemo(() => toSteps(group), [group]);
  let position = 0;

  return (
    <ol
      className={cn(
        "space-y-0.5",
        depth > 0 && "mt-0.5",
        depth > MAX_STEP_INDENT && "max-sm:-ml-7",
      )}
    >
      {steps.map((step, index) =>
        step.kind === "text" ? (
          <li key={index} className="py-1 pl-7">
            <Prose>{step.text}</Prose>
          </li>
        ) : (
          <Step
            key={index}
            view={step}
            // Numbers for parts that are all needed, letters for alternatives.
            marker={
              group.mode === "all"
                ? String(++position)
                : String.fromCharCode(97 + (position++ % 26))
            }
            depth={depth}
          />
        ),
      )}
    </ol>
  );
}

function Step({
  view,
  marker,
  depth,
}: {
  view: Exclude<ReqView, { kind: "text" }>;
  marker: string;
  depth: number;
}): React.ReactElement {
  const status = useReqStatus(
    view.kind === "leaf" ? (view.judge ?? view.req) : view.req,
  );
  // Chips already show a single course as done.
  const met = view.kind === "group" && status === "met";
  // Not `hasSteps`: a lone nested group would otherwise lose its own options.
  const nests =
    view.kind === "group" && view.items.some((item) => item.kind === "group");

  return (
    <li
      data-met={met || undefined}
      className={cn(
        "-ml-1 flex w-fit items-start gap-2 rounded-xl py-1 pr-2 pl-1 transition-colors",
        met && "bg-emerald-500/15 in-data-met:bg-transparent",
      )}
    >
      <span
        className={cn(
          "mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
          status === "met"
            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
            : status === "partial"
              ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
              : "bg-muted text-foreground/70",
        )}
      >
        {status === "met" ? (
          <>
            <Check className="size-3" aria-hidden />
            <span className="sr-only">{marker}, fulfilled</span>
          </>
        ) : (
          <>
            {marker}
            {status === "partial" && <span className="sr-only">, in progress</span>}
          </>
        )}
      </span>
      <div className="min-w-0">
        <div className="flex min-h-5.5 flex-wrap items-center gap-1.5">
          {view.kind === "leaf" ? (
            <Leaf view={view} />
          ) : (
            <>
              <GroupLabel view={view} />
              {!nests && <CappedItems items={view.items} />}
            </>
          )}
        </div>
        {nests && (
          <StepList group={view} depth={depth + 1} />
        )}
      </div>
    </li>
  );
}
