import {
  CALENDAR_YEARS,
  CURRENT_CALENDAR,
  calendarLabel,
  type CalendarYear,
} from "@/lib/degree/calendar";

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
    <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      Calendar
      <select
        aria-label={name ? `Calendar year for ${name}` : "Calendar year"}
        className="h-7 rounded-md border border-input bg-background px-1.5 text-xs text-foreground tabular-nums focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
        value={year}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as CalendarYear)}
      >
        {CALENDAR_YEARS.map((value) => (
          <option key={value} value={value}>
            {calendarLabel(value)}
            {value === CURRENT_CALENDAR ? " (current)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
