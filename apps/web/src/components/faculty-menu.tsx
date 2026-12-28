import { ChevronDown } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FACULTY_LABELS, type Faculty } from "@/stores/term";

interface FacultyMenuProps {
  value: Faculty;
  onChange: (faculty: Faculty) => void;
}

export function FacultyLabel({ faculty }: { faculty: Faculty }) {
  return (
    <>
      <span className="sr-only sm:not-sr-only">{FACULTY_LABELS[faculty]}</span>
      <span className="sm:hidden" aria-hidden="true">
        {faculty === "ARTSC" ? "A&S" : "Eng"}
      </span>
    </>
  );
}

export function FacultyOptions({ value, onChange }: FacultyMenuProps) {
  return (
    <DropdownMenuRadioGroup
      aria-label="Faculty"
      value={value}
      onValueChange={(next) => {
        if (next === "ARTSC" || next === "APSC") onChange(next);
      }}
    >
      {Object.entries(FACULTY_LABELS).map(([code, label]) => (
        <DropdownMenuRadioItem key={code} value={code}>{label}</DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** Only changes the courses being browsed. More → Faculty sets the home faculty. */
export function BrowseFacultyMenu({ value, onChange }: FacultyMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Browse courses by faculty, currently ${FACULTY_LABELS[value]}`}
          className="-my-1 inline-flex items-center gap-1 rounded-sm py-1 align-middle text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <FacultyLabel faculty={value} />
          <ChevronDown aria-hidden className="size-3.5 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <FacultyOptions value={value} onChange={onChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
