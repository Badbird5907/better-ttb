import type { CandidateTimetable } from "@better-ttb/generator";
import { millisofdayToHHMM, type Course } from "@better-ttb/shared";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  Star,
  TriangleAlert,
  X,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { formatMinutes, scoreTone, type ScoreTone } from "@/lib/candidate-metrics";
import { RULE_LABELS } from "@/lib/generator-prefs";
import { courseKey, type Term } from "@/lib/timetable";
import { cn } from "@/lib/utils";
import type { Plan } from "@/stores/plan";
import {
  candidateFigures,
  candidateKey,
  combinationsOf,
  compareSections,
  describeClashes,
  describeFigures,
  describeTradeoffs,
  plural,
  scoreBreakdown,
  swappableSections,
  viewCandidate,
  type CandidateFigures,
  type CandidateView,
  type ComparedSection,
} from "./candidate-insights";

const SCORE_TONE_CLASS: Record<ScoreTone, string> = {
  good: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  muted: "text-muted-foreground",
};
const WARNING_CLASS = "text-amber-700 dark:text-amber-400";
const FOCUS_CLASS = "focus-visible:outline-2 focus-visible:outline-foreground";

/** Keeps the rules within reach below the options. */
const INITIAL_OPTIONS = 5;

interface Option {
  /** The key of the option itself, whichever of its combinations is showing. */
  key: string;
  number: number;
  candidate: CandidateTimetable;
  /** The combination being previewed, or else the one last picked. */
  view: CandidateView;
  figures: CandidateFigures;
}

/** Doubts about an option that the student has to settle themselves. */
function warningsFor(candidate: CandidateTimetable): string[] {
  return [
    ...(candidate.pairingAdvice ?? []),
    ...(candidate.possibleConflicts ?? []).map((pair) => `${pair} may overlap. Check the dates.`),
  ];
}

/** The option a preview belongs to, as the option itself or one of its combinations. */
export function findPreviewedOption(
  candidates: readonly CandidateTimetable[],
  previewKey: string | null,
): { index: number; candidate: CandidateTimetable } | null {
  if (previewKey === null) return null;

  for (const [index, option] of candidates.entries()) {
    const candidate = combinationsOf(option).find((entry) => candidateKey(entry) === previewKey);
    if (candidate) return { index, candidate };
  }

  return null;
}

export function CandidateResults({
  plan,
  courses,
  term,
  candidates,
  previewKey,
  onPreviewCandidate,
}: {
  plan: Plan;
  courses: Course[];
  term: Term;
  candidates: CandidateTimetable[];
  previewKey: string | null;
  onPreviewCandidate: (candidate: CandidateTimetable) => void;
}) {
  const [showAll, setShowAll] = React.useState(false);
  const [comparing, setComparing] = React.useState(false);
  /** Kept here so it stays open while moving down the list. */
  const [changesOpen, setChangesOpen] = React.useState(false);
  const listRef = React.useRef<HTMLOListElement>(null);
  const [starred, setStarred] = React.useState<readonly string[]>([]);
  /** Option key to the key of the combination last picked for it. */
  const [picked, setPicked] = React.useState<Readonly<Record<string, string>>>({});
  const coursesByKey = React.useMemo(
    () => new Map(courses.map((course) => [courseKey(course), course])),
    [courses],
  );
  const options = React.useMemo(
    () =>
      candidates.map((candidate, index): Option => {
        const key = candidateKey(candidate);
        const combinations = new Map(
          combinationsOf(candidate).map((entry) => [candidateKey(entry), entry]),
        );
        const showing =
          combinations.get(previewKey ?? "") ?? combinations.get(picked[key] ?? "") ?? candidate;
        const view = viewCandidate(plan, coursesByKey, showing);
        return { key, number: index + 1, candidate, view, figures: candidateFigures(view, term) };
      }),
    [candidates, coursesByKey, picked, plan, previewKey, term],
  );
  const previewed = findPreviewedOption(candidates, previewKey)?.index ?? -1;
  const shortlist = options.filter((option) => starred.includes(option.key));
  // Sorting can move the previewed option down the list. Keep it in sight.
  const visible = showAll
    ? options
    : options.slice(0, Math.max(INITIAL_OPTIONS, previewed + 1));

  function toggleStar(key: string) {
    if (starred.length === 1 && starred[0] === key) setComparing(false);
    setStarred((keys) =>
      keys.includes(key) ? keys.filter((entry) => entry !== key) : [...keys, key],
    );
  }

  function moveTo(index: number) {
    const option = visible[index];
    if (!option) return;
    onPreviewCandidate(option.view.candidate);
    listRef.current
      ?.querySelectorAll<HTMLButtonElement>("[data-option]")
      [index]?.focus();
  }

  function details(option: Option, previous: Option | null) {
    return (
      <OptionDetails
        key={option.key}
        plan={plan}
        coursesByKey={coursesByKey}
        term={term}
        option={option}
        previous={previous}
        changesOpen={changesOpen}
        onToggleChanges={() => setChangesOpen((open) => !open)}
        onPick={(combination) => {
          setPicked((keys) => ({ ...keys, [option.key]: candidateKey(combination) }));
          onPreviewCandidate(combination);
        }}
      />
    );
  }

  if (comparing && shortlist.length > 0) {
    const selected = shortlist.find((option) => option.number === previewed + 1);

    return (
      <div className="space-y-3">
        <Button type="button" variant="ghost" size="sm" onClick={() => setComparing(false)}>
          <ChevronLeft />
          All options
        </Button>
        <Comparison
          options={shortlist}
          term={term}
          selected={selected ?? null}
          onPreview={(option) => onPreviewCandidate(option.view.candidate)}
          onRemove={(option) => toggleStar(option.key)}
        />
        {shortlist.length === 1 && (
          <p className="text-xs text-muted-foreground">
            Star another option to see them side by side.
          </p>
        )}
        {selected && (
          <div className="rounded-md border *:border-t-0 has-[>:empty]:hidden">{details(selected, null)}</div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {shortlist.length > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          disabled={shortlist.length < 2}
          onClick={() => setComparing(true)}
        >
          <Star />
          {shortlist.length < 2
            ? "Star another option to compare"
            : `Compare ${shortlist.length} starred options`}
        </Button>
      )}
      <ol ref={listRef} aria-label="Timetable options" className="divide-y rounded-md border">
        {visible.map((option, index) => (
          <OptionRow
            key={option.key}
            option={option}
            selected={index === previewed}
            starred={starred.includes(option.key)}
            onPreview={() => onPreviewCandidate(option.view.candidate)}
            onStar={() => toggleStar(option.key)}
            onKeyDown={(event) => {
              const target = {
                ArrowDown: Math.min(index + 1, visible.length - 1),
                ArrowUp: Math.max(index - 1, 0),
                Home: 0,
                End: visible.length - 1,
              }[event.key];
              if (target === undefined) return;
              event.preventDefault();
              if (target !== index) moveTo(target);
            }}
          >
            {index === previewed && details(option, visible[index - 1] ?? null)}
          </OptionRow>
        ))}
      </ol>
      {visible.length < options.length && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-full"
          onClick={() => setShowAll(true)}
        >
          Show {options.length - visible.length} more
        </Button>
      )}
    </div>
  );
}

function OptionRow({
  option,
  selected,
  starred,
  onPreview,
  onStar,
  onKeyDown,
  children,
}: {
  option: Option;
  selected: boolean;
  starred: boolean;
  onPreview: () => void;
  onStar: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  const descriptionId = React.useId();
  const { figures } = option;
  const { candidate } = option.view;
  const { clashes, waitlisted } = figures;
  const score = Math.round(candidate.score);
  const warnings = warningsFor(candidate);
  const summary = describeFigures(figures).join(", ") || "No set class times";

  return (
    <li className={cn("first:rounded-t-md last:rounded-b-md", selected && "bg-muted/40")}>
      <div className="flex items-start rounded-[inherit] transition-colors hover:bg-muted/30">
        <button
          type="button"
          data-option=""
          aria-pressed={selected}
          aria-label={`Option ${option.number}, score ${score}${
            clashes > 0 ? `, ${plural(clashes, "clash")}` : ""
          }`}
          aria-describedby={descriptionId}
          className={cn(
            "min-w-0 flex-1 rounded-md py-2.5 pl-3 text-left text-xs text-muted-foreground",
            FOCUS_CLASS,
          )}
          onClick={onPreview}
          onKeyDown={onKeyDown}
        >
          <span className="flex items-baseline gap-2">
            <span className="shrink-0 text-sm font-medium text-foreground">
              Option {option.number}
            </span>
            <span className="flex min-w-0 flex-wrap gap-x-2">
              {clashes > 0 && (
                <span className="font-medium text-destructive">{plural(clashes, "clash")}</span>
              )}
              {waitlisted > 0 && <span>{waitlisted} waitlisted</span>}
              {warnings.length > 0 && (
                <span className={cn("inline-flex items-center gap-1", WARNING_CLASS)}>
                  <TriangleAlert aria-hidden="true" className="size-3" />
                  Check
                </span>
              )}
            </span>
            <span className="ml-auto shrink-0">
              Score{" "}
              <span
                className={cn(
                  "text-sm font-medium tabular-nums",
                  SCORE_TONE_CLASS[scoreTone(candidate.score)],
                )}
              >
                {score}
              </span>
            </span>
          </span>
          <OptionFigures figures={figures} />
          <span id={descriptionId} className="sr-only">
            {[`${summary}.`, ...warnings].join(" ")}
          </span>
        </button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-pressed={starred}
          aria-label={`Star option ${option.number}`}
          className="m-0.5 shrink-0 text-muted-foreground"
          onClick={onStar}
        >
          <Star className={cn(starred && "fill-current text-foreground")} />
        </Button>
      </div>
      {children}
    </li>
  );
}

/** Fixed columns, so one figure can be read straight down the list. */
function OptionFigures({ figures }: { figures: CandidateFigures }) {
  if (figures.start === null) {
    return <span className="mt-1 block">No set class times</span>;
  }

  const columns: [string, React.ReactNode][] = [
    [figures.days === 1 ? "day" : "days", figures.days],
    ["start", millisofdayToHHMM(figures.start)],
    ["walking", formatMinutes(figures.walk)],
    ["longest gap", formatMinutes(figures.gap)],
  ];

  return (
    <span className="mt-1 grid grid-cols-[2rem_2.5rem_1fr_1fr] gap-x-1.5">
      {columns.map(([label, value]) => (
        <span key={label}>
          <span className="block font-medium tabular-nums text-foreground">{value}</span>
          <span className="block leading-tight">{label}</span>
        </span>
      ))}
    </span>
  );
}

function OptionDetails({
  plan,
  coursesByKey,
  term,
  option,
  previous,
  changesOpen,
  onToggleChanges,
  onPick,
}: {
  plan: Plan;
  coursesByKey: Map<string, Course>;
  term: Term;
  option: Option;
  /** The option above, which this one is explained against. */
  previous: Option | null;
  changesOpen: boolean;
  onToggleChanges: () => void;
  onPick: (combination: CandidateTimetable) => void;
}) {
  const [scoreOpen, setScoreOpen] = React.useState(false);
  const scoreId = React.useId();
  const combinations = React.useMemo(
    () =>
      combinationsOf(option.candidate).map((candidate) =>
        viewCandidate(plan, coursesByKey, candidate),
      ),
    [coursesByKey, option.candidate, plan],
  );
  const current = option.view;
  const clashes = describeClashes(current, plan, term);
  const warnings = warningsFor(current.candidate);
  const breakdown = scoreBreakdown(current.candidate, plan);
  const rules = plan.prefs.generator?.rules ?? [];

  return (
    <div className="mx-3 divide-y border-t text-xs empty:hidden">
      {clashes.length > 0 && (
        <ul aria-label="Clashes" className="space-y-2.5 py-2.5">
          {clashes.map(({ sections, when, suggestion }) => (
            <li key={`${sections} ${when}`}>
              <p className="font-medium">{sections}</p>
              <p className="text-destructive">{when}</p>
              <p className="text-muted-foreground">{suggestion}</p>
            </li>
          ))}
        </ul>
      )}

      {warnings.length > 0 && (
        <ul aria-label="Things to check" className={cn("space-y-1 py-2.5", WARNING_CLASS)}>
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}

      {previous && (
        <ChangesFromPrevious
          previous={previous}
          option={option}
          term={term}
          open={changesOpen}
          onToggle={onToggleChanges}
        />
      )}

      {combinations.length > 1 && (
        <SectionChoices
          combinations={combinations}
          current={current}
          total={option.candidate.variantCount ?? combinations.length}
          term={term}
          onPick={onPick}
        />
      )}

      {breakdown.length > 0 && (
        <div>
          <DisclosureButton
            open={scoreOpen}
            controls={scoreId}
            onToggle={() => setScoreOpen((open) => !open)}
          >
            <span className="font-medium">Why it scores {Math.round(current.candidate.score)}</span>
          </DisclosureButton>
          {scoreOpen && (
            <dl id={scoreId} className="space-y-1.5 pt-1 pb-3">
              {breakdown.map((line) => {
                const kind = rules.find((rule) => rule.id === line.ruleId)?.kind;

                return (
                  <div key={line.id} className="flex items-baseline justify-between gap-3">
                    <dt className="min-w-0">
                      {kind && <span className="font-medium">{RULE_LABELS[kind]} </span>}
                      <span className="text-muted-foreground">{line.detail}</span>
                    </dt>
                    <dd className="shrink-0 tabular-nums text-muted-foreground">
                      {line.required
                        ? "Required"
                        : line.lost !== null &&
                          (line.lost < 0.5 ? "No loss" : `-${Math.round(line.lost)}`)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}

/** What the student gains, gives up and swaps by moving one option down the list. */
function ChangesFromPrevious({
  previous,
  option,
  term,
  open,
  onToggle,
}: {
  previous: Option;
  option: Option;
  term: Term;
  open: boolean;
  onToggle: () => void;
}) {
  const id = React.useId();
  const tradeoffs = describeTradeoffs(previous.figures, option.figures);
  const changes = compareSections([previous.view, option.view], term);

  return (
    <div>
      <DisclosureButton open={open} controls={id} onToggle={onToggle}>
        <span className="font-medium">Compare with option {previous.number}</span>{" "}
        <span className="text-muted-foreground">
          · {changes.length > 0 ? plural(changes.length, "section change") : "same sections"}
        </span>
      </DisclosureButton>
      {open && (
        <div id={id} className="space-y-2 pb-3">
          {tradeoffs.length > 0 && (
            <ul aria-label="Trade-offs" className="space-y-0.5">
              {tradeoffs.map((tradeoff) => (
                <li key={tradeoff} className="first-letter:uppercase">
                  {tradeoff}
                </li>
              ))}
            </ul>
          )}
          {changes.length > 0 && (
            <table className="w-full table-fixed text-left tabular-nums">
              <caption className="sr-only">
                Section changes from option {previous.number} to option {option.number}
              </caption>
              <thead>
                <tr className="text-muted-foreground">
                  <td className="w-18" />
                  {[previous, option].map(({ key, number }) => (
                    <th key={key} scope="col" className="py-1 pl-2 font-normal">
                      Option {number}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y border-t">
                {changes.map(({ slot, label, sections }) => (
                  <tr key={slot}>
                    <th scope="row" className="py-1.5 align-top font-medium">
                      {label}
                    </th>
                    {sections.map((section, index) => (
                      <td key={index} className="py-1.5 pl-2 align-top">
                        <SectionCell section={section} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

function SectionCell({ section }: { section: ComparedSection | null }) {
  if (!section) return "None";

  return (
    <>
      <span className="font-medium">{section.sectionName}</span>
      {[...section.times, ...section.details].map((line) => (
        <span key={line} className="block break-words text-muted-foreground">
          {line}
        </span>
      ))}
    </>
  );
}

/** Swaps between sections that leave the week on screen unchanged. */
function SectionChoices({
  combinations,
  current,
  total,
  term,
  onPick,
}: {
  combinations: CandidateView[];
  current: CandidateView;
  total: number;
  term: Term;
  onPick: (combination: CandidateTimetable) => void;
}) {
  const slots = React.useMemo(
    () => swappableSections(combinations, current, term),
    [combinations, current, term],
  );
  const [openSlot, setOpenSlot] = React.useState<string | null>(null);
  const id = React.useId();
  const position = combinations.findIndex((view) => view.key === current.key);
  const step = (by: number) =>
    onPick(combinations[(position + by + combinations.length) % combinations.length]!.candidate);

  return (
    <section aria-label="Section choices">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h4 className="font-medium">Same times, other sections</h4>
        <div className="flex shrink-0 items-center whitespace-nowrap text-muted-foreground">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Previous combination"
            onClick={() => step(-1)}
          >
            <ChevronLeft />
          </Button>
          <span aria-live="polite" className="tabular-nums">
            {position + 1} of {combinations.length}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Next combination"
            onClick={() => step(1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      {total > combinations.length && (
        <p className="pb-1 text-muted-foreground">
          First {combinations.length} of {total.toLocaleString()} combinations
        </p>
      )}
      <ul className="divide-y border-t">
        {slots.map((slot, index) => {
          const open = slot.slot === openSlot;
          const listId = `${id}-${index}`;

          return (
            <li key={slot.slot}>
              <DisclosureButton
                open={open}
                controls={listId}
                onToggle={() => setOpenSlot(open ? null : slot.slot)}
              >
                <span className="font-medium">{slot.label} {slot.current}</span>{" "}
                <span className="text-muted-foreground">· {slot.choices.length} choices</span>
              </DisclosureButton>
              {open && (
                <ul id={listId} className="max-h-44 overflow-y-auto pb-2">
                  {slot.choices.map((choice) => (
                    <li key={choice.sectionName}>
                      <button
                        type="button"
                        aria-pressed={choice.current}
                        className={cn(
                          "flex min-h-9 w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted",
                          FOCUS_CLASS,
                          "focus-visible:-outline-offset-2",
                        )}
                        onClick={() => onPick(choice.candidate)}
                      >
                        <Check
                          aria-hidden="true"
                          className={cn("mt-0.5 size-3.5 shrink-0", !choice.current && "invisible")}
                        />
                        <span className="min-w-0">
                          <span className="block font-medium">{choice.sectionName}</span>
                          <span className="flex flex-wrap gap-x-3 text-muted-foreground">
                            {choice.details.map((detail) => (
                              <span key={detail}>{detail}</span>
                            ))}
                            {choice.details.length + choice.moves.length === 0 &&
                              "Only the section number differs"}
                          </span>
                          {choice.moves.map((move) => (
                            <span key={move} className="block">
                              {move}
                            </span>
                          ))}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function DisclosureButton({
  open,
  controls,
  onToggle,
  children,
}: {
  open: boolean;
  controls: string;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      className={cn(
        "flex min-h-9 w-full items-center justify-between gap-2 rounded-sm text-left",
        FOCUS_CLASS,
      )}
      onClick={onToggle}
    >
      <span className="min-w-0">{children}</span>
      <ChevronDown
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform",
          open && "rotate-180",
        )}
      />
    </button>
  );
}

function Comparison({
  options,
  term,
  selected,
  onPreview,
  onRemove,
}: {
  options: Option[];
  term: Term;
  selected: Option | null;
  onPreview: (option: Option) => void;
  onRemove: (option: Option) => void;
}) {
  const clock = (value: number | null) => (value === null ? "None" : millisofdayToHHMM(value));
  const figures: [string, (option: Option) => React.ReactNode][] = [
    ["Score", ({ view }) => Math.round(view.candidate.score)],
    ["Days", (option) => option.figures.days],
    ["Starts", (option) => clock(option.figures.start)],
    ["Ends", (option) => clock(option.figures.end)],
    ["Walking", (option) => formatMinutes(option.figures.walk)],
    ["Longest gap", (option) => formatMinutes(option.figures.gap)],
    ["Waitlisted", (option) => option.figures.waitlisted],
  ];
  if (options.some((option) => option.figures.clashes > 0)) {
    figures.push(["Clashes", (option) => option.figures.clashes]);
  }
  const differing = compareSections(options.map(({ view }) => view), term);
  const columnClass = (option: Option) =>
    cn("min-w-32 px-2 py-1.5 text-left align-top", option === selected && "bg-muted/40");
  const headingClass =
    "sticky left-0 z-[1] w-24 bg-background py-1.5 pr-2 text-left align-top font-normal text-muted-foreground";

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs tabular-nums">
        <caption className="sr-only">Starred options side by side</caption>
        <thead>
          <tr>
            <td className={headingClass} />
            {options.map((option) => (
              <th key={option.key} scope="col" className={columnClass(option)}>
                <span className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant={option === selected ? "default" : "outline"}
                    aria-pressed={option === selected}
                    aria-label={`Preview option ${option.number}`}
                    onClick={() => onPreview(option)}
                  >
                    Option {option.number}
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Remove option ${option.number} from the comparison`}
                    onClick={() => onRemove(option)}
                  >
                    <X />
                  </Button>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y border-y">
          {figures.map(([label, value]) => (
            <tr key={label}>
              <th scope="row" className={headingClass}>
                {label}
              </th>
              {options.map((option) => (
                <td key={option.key} className={columnClass(option)}>
                  {value(option)}
                </td>
              ))}
            </tr>
          ))}
          {differing.map(({ slot, label, sections }) => (
            <tr key={slot}>
              <th scope="row" className={headingClass}>
                {label}
              </th>
              {options.map((option, index) => (
                <td key={option.key} className={columnClass(option)}>
                  <SectionCell section={sections[index] ?? null} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Stays at the bottom of the panel so applying never needs a scroll. */
export function PreviewActions({
  number,
  candidate,
  onApply,
  onDiscard,
  onSaveVariation,
}: {
  number: number;
  candidate: CandidateTimetable;
  onApply: () => void;
  onDiscard: () => void;
  onSaveVariation: (candidate: CandidateTimetable) => string | null;
}) {
  const [saved, setSaved] = React.useState<Record<string, string>>({});
  const key = candidateKey(candidate);
  const savedAs = saved[key];
  const clashes = candidate.conflicts?.length ?? 0;

  return (
    <div
      role="group"
      aria-label={`Previewing option ${number}`}
      className="sticky bottom-0 z-10 space-y-1.5 border-t bg-background px-4 py-2"
    >
      <p aria-live="polite" className="text-xs text-muted-foreground empty:hidden">
        {savedAs
          ? `Saved as ${savedAs}`
          : clashes > 0
            ? `Applying keeps ${plural(clashes, "clash")} in your plan.`
            : null}
      </p>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" className="min-w-0 flex-1" onClick={onApply}>
          <Check />
          Apply option {number}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label="Save as variation"
          // Not `disabled`, which would drop keyboard focus.
          aria-disabled={!!savedAs}
          className={cn(savedAs && "text-muted-foreground")}
          onClick={() => {
            if (savedAs) return;
            const name = onSaveVariation(candidate);
            if (name) setSaved(current => ({ ...current, [key]: name }));
          }}
        >
          <GitBranch />
          {savedAs ? "Saved" : "Save"}
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Discard preview"
          onClick={onDiscard}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}
