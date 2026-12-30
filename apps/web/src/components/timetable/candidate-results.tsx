import type { CandidateTimetable } from "@better-ttb/generator";
import { millisofdayToHHMM, type Course } from "@better-ttb/shared";
import { Check, ChevronDown, ChevronLeft, ChevronRight, GitBranch, Star, X } from "lucide-react";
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
  describeClashes,
  describeFigures,
  describeSectionChanges,
  describeTradeoffs,
  meetingTimesLabel,
  plural,
  scoreBreakdown,
  swappableSections,
  viewCandidate,
  type CandidateFigures,
  type CandidateView,
} from "./candidate-insights";

const SCORE_TONE_CLASS: Record<ScoreTone, string> = {
  good: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  muted: "text-muted-foreground",
};
const WARNING_CLASS = "text-amber-700 dark:text-amber-400";
const FOCUS_CLASS = "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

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

  function details(option: Option) {
    return (
      <OptionDetails
        key={option.key}
        plan={plan}
        coursesByKey={coursesByKey}
        term={term}
        option={option}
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
        {selected && <div className="rounded-md border">{details(selected)}</div>}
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
            previous={visible[index - 1] ?? null}
            term={term}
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
            {index === previewed && details(option)}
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
  previous,
  term,
  selected,
  starred,
  onPreview,
  onStar,
  onKeyDown,
  children,
}: {
  option: Option;
  /** The option above, which this one is explained against. */
  previous: Option | null;
  term: Term;
  selected: boolean;
  starred: boolean;
  onPreview: () => void;
  onStar: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}) {
  const descriptionId = React.useId();
  const { candidate } = option.view;
  const { clashes } = option.figures;
  const score = Math.round(candidate.score);
  const tradeoffs = previous ? describeTradeoffs(previous.figures, option.figures) : [];
  const changes = previous ? describeSectionChanges(previous.view, option.view, term) : [];
  const warnings = [
    ...(candidate.pairingAdvice ?? []),
    ...(candidate.possibleConflicts ?? []).map((pair) => `${pair} may overlap. Check the dates.`),
  ];

  return (
    <li className={cn("first:rounded-t-md last:rounded-b-md", selected && "bg-muted/40")}>
      <div className="flex items-start">
        <button
          type="button"
          data-option=""
          aria-pressed={selected}
          aria-label={`Option ${option.number}, score ${score}${
            clashes > 0 ? `, ${plural(clashes, "clash")}` : ""
          }`}
          aria-describedby={descriptionId}
          className={cn(
            "min-w-0 flex-1 rounded-md py-2.5 pl-3 text-left text-xs text-muted-foreground transition-colors hover:text-foreground",
            FOCUS_CLASS,
          )}
          onClick={onPreview}
          onKeyDown={onKeyDown}
        >
          <span className="flex items-baseline gap-2 text-sm">
            <span className="font-medium text-foreground">Option {option.number}</span>
            {clashes > 0 && (
              <span className="text-xs font-medium text-destructive">
                {plural(clashes, "clash")}
              </span>
            )}
            <span
              className={cn(
                "ml-auto font-medium tabular-nums",
                SCORE_TONE_CLASS[scoreTone(candidate.score)],
              )}
            >
              {score}
            </span>
          </span>
          <span id={descriptionId} className="mt-0.5 block space-y-0.5">
            <span className="block tabular-nums">
              {describeFigures(option.figures).join(" · ") || "No set class times"}
            </span>
            {previous && (
              <span className={cn("block", !selected && "line-clamp-2")}>
                <span className="text-foreground">Compared with option {previous.number}: </span>
                {[...tradeoffs, ...changes].join("; ") || "same classes at the same times"}
              </span>
            )}
            {warnings.map((warning) => (
              <span
                key={warning}
                className={cn("block", WARNING_CLASS, !selected && "line-clamp-2")}
              >
                {warning}
              </span>
            ))}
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

function OptionDetails({
  plan,
  coursesByKey,
  term,
  option,
  onPick,
}: {
  plan: Plan;
  coursesByKey: Map<string, Course>;
  term: Term;
  option: Option;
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
  const breakdown = scoreBreakdown(current.candidate, plan);
  const rules = plan.prefs.generator?.rules ?? [];

  return (
    <div className="space-y-3 px-3 pt-1 pb-3 text-xs">
      {clashes.length > 0 && (
        <ul aria-label="Clashes" className="space-y-2 rounded-md bg-destructive/10 p-2.5">
          {clashes.map(({ clash, suggestion }) => (
            <li key={clash}>
              <p className="font-medium">{clash}</p>
              <p className="text-muted-foreground">{suggestion}</p>
            </li>
          ))}
        </ul>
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
            Why it scores {Math.round(current.candidate.score)}
          </DisclosureButton>
          {scoreOpen && (
            <dl id={scoreId} className="space-y-1.5 pt-1">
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
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-medium">Same week, other sections</h4>
        <div className="flex items-center text-muted-foreground">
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
        <p className="mb-1 text-muted-foreground">
          {total.toLocaleString()} combinations give this week. These are the first{" "}
          {combinations.length}.
        </p>
      )}
      <ul className="divide-y border-y">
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
                <span className="font-medium">{slot.label}</span>{" "}
                <span className="text-muted-foreground">
                  {slot.current}, {slot.choices.length} choices
                </span>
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
                          "focus-visible:ring-inset",
                        )}
                        onClick={() => onPick(choice.candidate)}
                      >
                        <Check
                          aria-hidden="true"
                          className={cn("mt-0.5 size-3.5 shrink-0", !choice.current && "invisible")}
                        />
                        <span className="min-w-0">
                          <span className="block font-medium">{choice.sectionName}</span>
                          <span className="block text-muted-foreground">
                            {choice.details.join(" · ") || "Only the section number differs"}
                          </span>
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
          "size-3.5 shrink-0 text-muted-foreground transition-transform",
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
  const differing = [...(options[0]?.view.slots ?? [])].filter(
    ([slot]) => new Set(options.map(({ view }) => view.slots.get(slot)?.section.name)).size > 1,
  );
  const columnClass = (option: Option) =>
    cn("min-w-24 px-2 py-1.5 text-left align-top", option === selected && "bg-muted/40");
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
          {differing.map(([slot, entry]) => (
            <tr key={slot}>
              <th scope="row" className={headingClass}>
                {entry.course.code} {entry.teachMethod}
              </th>
              {options.map((option) => {
                const section = option.view.slots.get(slot)?.section;

                return (
                  <td key={option.key} className={columnClass(option)}>
                    {section?.name ?? "None"}
                    {section && (
                      <span className="block text-muted-foreground">
                        {meetingTimesLabel(section, term)}
                      </span>
                    )}
                  </td>
                );
              })}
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
