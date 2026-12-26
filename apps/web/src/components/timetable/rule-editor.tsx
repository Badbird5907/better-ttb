import type { RuleConfig } from "@better-ttb/generator";
import type { DayNumber, DeliveryMode } from "@better-ttb/shared";
import { millisofdayToHHMM } from "@better-ttb/shared";
import { ChevronDown, Trash2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  DAY_OPTIONS,
  DELIVERY_MODE_OPTIONS,
  RULE_DESCRIPTIONS,
  RULE_KIND_ORDER,
  RULE_LABELS,
  createDefaultRule,
  minutesToMillis,
  removeRuleById,
  summarizeRule,
  updateRuleById,
  type RuleKind,
} from "@/lib/generator-prefs";
import { cn } from "@/lib/utils";

/**
 * The generator's rules, one line each. A rule opens in place to edit, and only
 * one is open at a time so the list stays scannable.
 */
export function RuleEditor({
  rules,
  onRulesChange,
}: {
  rules: RuleConfig[];
  onRulesChange: (rules: RuleConfig[]) => void;
}) {
  const [openRuleId, setOpenRuleId] = React.useState<string | null>(null);
  const remainingKinds = RULE_KIND_ORDER.filter(
    (kind) => !rules.some((rule) => rule.kind === kind),
  );

  function update(ruleId: string, updater: (rule: RuleConfig) => RuleConfig) {
    onRulesChange(updateRuleById(rules, ruleId, updater));
  }

  function addRule(kind: RuleKind) {
    const rule = createDefaultRule(kind);

    onRulesChange([...rules, rule]);
    setOpenRuleId(rule.id);
  }

  return (
    <div className="space-y-3">
      {rules.length > 0 && (
        <ul className="divide-y border-y">
          {rules.map((rule) => {
            const open = rule.id === openRuleId;
            const summary = summarizeRule(rule);
            const bodyId = `rule-${rule.id}`;

            return (
              <li key={rule.id}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={bodyId}
                  className="flex min-h-10 w-full items-center gap-2 rounded-sm py-2 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  onClick={() => setOpenRuleId(open ? null : rule.id)}
                >
                  <span className="shrink-0 font-medium">{RULE_LABELS[rule.kind]}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {summary}
                  </span>
                  {rule.mode === "hard" && (
                    <span className="shrink-0 text-xs text-muted-foreground">Required</span>
                  )}
                  <ChevronDown
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground transition-transform",
                      open && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </button>
                {open && (
                  <div id={bodyId} className="space-y-4 pt-1 pb-4">
                    <p className="text-xs text-muted-foreground">
                      {RULE_DESCRIPTIONS[rule.kind]}
                    </p>
                    <RuleParamControls
                      rule={rule}
                      onChange={(nextRule) => update(rule.id, () => nextRule)}
                    />
                    {rule.mode === "soft" && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>Importance</span>
                          <span className="tabular-nums">
                            {Math.round(rule.weight * 100)}%
                          </span>
                        </div>
                        <Slider
                          aria-label="Importance"
                          value={[rule.weight]}
                          min={0}
                          max={1}
                          step={0.05}
                          onValueChange={(value) =>
                            update(rule.id, (current) => ({
                              ...current,
                              weight: value[0] ?? current.weight,
                            }) as RuleConfig)
                          }
                        />
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs">
                        <Switch
                          size="sm"
                          checked={rule.mode === "hard"}
                          onCheckedChange={(checked) =>
                            update(rule.id, (current) => ({
                              ...current,
                              mode: checked ? "hard" : "soft",
                            }) as RuleConfig)
                          }
                        />
                        Required, never break this rule
                      </label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => onRulesChange(removeRuleById(rules, rule.id))}
                      >
                        <Trash2 />
                        <span className="sr-only">Remove {RULE_LABELS[rule.kind]}</span>
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {remainingKinds.length > 0 && (
        // Always empty: choosing an option adds that rule rather than setting a value.
        <Select value="" onValueChange={(value) => value && addRule(value as RuleKind)}>
          <SelectTrigger size="sm" className="w-full" aria-label="Add rule">
            <SelectValue placeholder="Add rule" />
          </SelectTrigger>
          <SelectContent>
            {remainingKinds.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {RULE_LABELS[kind]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

function RuleParamControls({
  rule,
  onChange,
}: {
  rule: RuleConfig;
  onChange: (rule: RuleConfig) => void;
}) {
  switch (rule.kind) {
    case "max-gap":
      return (
        <NumberSlider
          label="Max gap"
          value={rule.maxGapMinutes}
          min={0}
          max={240}
          step={15}
          suffix="min"
          onChange={(value) => onChange({ ...rule, maxGapMinutes: value })}
        />
      );
    case "max-walk":
      return (
        <NumberSlider
          label="Max walk"
          value={rule.maxWalkMinutes}
          min={0}
          max={30}
          step={1}
          suffix="min"
          onChange={(value) => onChange({ ...rule, maxWalkMinutes: value })}
        />
      );
    case "blocked-times":
      return (
        <p className="text-xs text-muted-foreground">
          Use Block out times to paint cells on the grid.
        </p>
      );
    case "earliest-start":
      return (
        <TimeSelect
          label="No starts before"
          value={rule.millisofday}
          onChange={(value) => onChange({ ...rule, millisofday: value })}
        />
      );
    case "latest-end":
      return (
        <TimeSelect
          label="No ends after"
          value={rule.millisofday}
          onChange={(value) => onChange({ ...rule, millisofday: value })}
        />
      );
    case "days-off":
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1">
            {DAY_OPTIONS.map((day) => {
              const active = rule.days?.includes(day.value) ?? false;

              return (
                <Button
                  key={day.value}
                  type="button"
                  variant={active ? "secondary" : "outline"}
                  size="xs"
                  aria-pressed={active}
                  onClick={() => {
                    const days = toggleValue(rule.days ?? [], day.value);
                    onChange(makeDaysOffRule(rule, days, rule.count ?? 1));
                  }}
                >
                  {day.label}
                </Button>
              );
            })}
          </div>
          {/* Named days replace the count, so only one of them applies. */}
          {!rule.days?.length && (
            <NumberSlider
              label="Or any free days"
              value={rule.count ?? 1}
              min={0}
              max={4}
              step={1}
              suffix="days"
              onChange={(value) => onChange(makeDaysOffRule(rule, [], value))}
            />
          )}
        </div>
      );
    case "compactness":
      return (
        <LabeledSelect
          label="Preference"
          value={rule.preference}
          options={[
            { value: "compact", label: "Compact" },
            { value: "spread", label: "Spread" },
          ]}
          onChange={(value) =>
            onChange({ ...rule, preference: value as "compact" | "spread" })
          }
        />
      );
    case "lunch-break":
      return (
        <div className="grid gap-2">
          <TimeSelect
            label="Lunch starts"
            value={rule.startMillis}
            onChange={(value) => onChange({ ...rule, startMillis: value })}
          />
          <TimeSelect
            label="Lunch ends"
            value={rule.endMillis}
            onChange={(value) => onChange({ ...rule, endMillis: value })}
          />
          <NumberSlider
            label="Minimum break"
            value={rule.minMinutes}
            min={15}
            max={90}
            step={15}
            suffix="min"
            onChange={(value) => onChange({ ...rule, minMinutes: value })}
          />
        </div>
      );
    case "avoid-full-sections":
    case "avoid-waitlist":
      return null;
    case "prefer-delivery":
      return (
        <div className="flex flex-wrap gap-1">
          {DELIVERY_MODE_OPTIONS.map((mode) => {
            const active = rule.modes.includes(mode.value);

            return (
              <Button
                key={mode.value}
                type="button"
                variant={active ? "secondary" : "outline"}
                size="xs"
                onClick={() =>
                  onChange({
                    ...rule,
                    modes: toggleValue(rule.modes, mode.value) as DeliveryMode[],
                  })
                }
              >
                {mode.label}
              </Button>
            );
          })}
        </div>
      );
    case "prefer-instructor":
      return (
        <Input
          value={rule.names.join(", ")}
          placeholder="Instructor names"
          onChange={(event) =>
            onChange({
              ...rule,
              names: event.target.value
                .split(",")
                .map((name) => name.trim())
                .filter(Boolean),
            })
          }
        />
      );
  }
}

function NumberSlider({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span>
          {value} {suffix}
        </span>
      </div>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(next) => onChange(next[0] ?? value)}
      />
    </div>
  );
}

function TimeSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const options = React.useMemo(() => buildTimeOptions(7, 22), []);

  return (
    <LabeledSelect
      label={label}
      value={String(value)}
      options={options.map((option) => ({
        value: String(option.value),
        label: option.label,
      }))}
      onChange={(next) => onChange(Number(next))}
    />
  );
}

function LabeledSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger size="sm" className="w-[120px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function buildTimeOptions(startHour: number, endHour: number): Array<{ value: number; label: string }> {
  const options: Array<{ value: number; label: string }> = [];

  for (let minutes = startHour * 60; minutes <= endHour * 60; minutes += 30) {
    const value = minutesToMillis(minutes);
    options.push({ value, label: millisofdayToHHMM(value) });
  }

  return options;
}

function toggleValue<T>(values: readonly T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((entry) => entry !== value)
    : [...values, value];
}

function makeDaysOffRule(
  rule: Extract<RuleConfig, { kind: "days-off" }>,
  days: DayNumber[],
  count: number,
): Extract<RuleConfig, { kind: "days-off" }> {
  const next: Extract<RuleConfig, { kind: "days-off" }> = {
    id: rule.id,
    kind: rule.kind,
    mode: rule.mode,
    weight: rule.weight,
  };

  if (days.length > 0) {
    next.days = days;
  } else {
    next.count = count;
  }

  return next;
}
