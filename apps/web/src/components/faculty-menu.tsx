import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isFaculty, FACULTY_LABELS, type Faculty } from "@/stores/term";

interface FacultyMenuProps {
  value: Faculty;
  onChange: (faculty: Faculty) => void;
}

export function FacultyLabel({ faculty }: { faculty: Faculty }) {
  return (
    <>
      <span className="sr-only sm:not-sr-only">{FACULTY_LABELS[faculty]}</span>
      <span className="sm:hidden" aria-hidden="true">
        {faculty === "ARTSC" ? "A&S" : faculty === "APSC" ? "Eng" : FACULTY_LABELS[faculty]}
      </span>
    </>
  );
}

export function FacultyOptions({ value, onChange }: FacultyMenuProps) {
  return (
    <DropdownMenuRadioGroup
      aria-label="Campus or faculty"
      value={value}
      onValueChange={(next) => {
        if (isFaculty(next)) onChange(next);
      }}
    >
      {Object.entries(FACULTY_LABELS).map(([code, label]) => (
        <DropdownMenuRadioItem key={code} value={code}>{label}</DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/** Only changes the courses being browsed. More → Campus or faculty sets the home faculty. */
export function BrowseFacultyMenu({ value, onChange }: FacultyMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          aria-label={`Browse courses by campus or faculty, currently ${FACULTY_LABELS[value]}`}
          className="gap-1 text-foreground has-[>svg]:px-2"
        >
          <FacultyLabel faculty={value} />
          <ChevronDown aria-hidden className="size-3.5 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <FacultyOptions value={value} onChange={onChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
