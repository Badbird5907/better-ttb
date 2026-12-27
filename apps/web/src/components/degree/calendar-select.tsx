import {
  CALENDAR_YEARS,
  CURRENT_CALENDAR,
  calendarLabel,
  programIntake,
  type CalendarYear,
} from "@/lib/degree/calendar";

export function DegreeExplorerLink() {
  return (
    <a
      href="https://www.acorn.utoronto.ca/degree-explorer/"
      target="_blank"
      rel="noreferrer"
      className="underline underline-offset-2 hover:text-foreground"
    >
      Degree Explorer
    </a>
  );
}

export function CalendarSelect({
  year,
  onChange,
  name,
  disabled,
}: {
  year: CalendarYear;
  onChange: (year: CalendarYear) => void;
  name?: string;
  disabled?: boolean;
}) {
  return (
    <label className="inline-flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
      {name ? "Requirements year" : "Browse calendar"}
      <select
        aria-label={name ? `Requirements year for ${name}` : "Browse calendar"}
        className="h-8 min-w-0 max-w-full rounded-md border border-input bg-background px-1.5 text-xs text-foreground tabular-nums focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
        value={year}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as CalendarYear)}
      >
        {CALENDAR_YEARS.map((value) => (
          <option key={value} value={value}>
            {calendarLabel(value)}
            {name ? ` · ${programIntake(value)} intake` : value === CURRENT_CALENDAR ? " (latest)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
