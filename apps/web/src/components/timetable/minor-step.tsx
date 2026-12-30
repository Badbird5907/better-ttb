import type { DegreeProgram } from "@better-ttb/shared";
import { Check, Plus, Search } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { facultyCatalog, programKey } from "@/lib/degree/calendar";
import { buildProgramIndex, filterPrograms } from "@/lib/degree/filter";
import { isMinor, minorConflict } from "@/lib/degree/minors";
import { loadProgramCatalog, useProgramCatalog } from "@/lib/degree/use-programs";
import { useDegreePlanStore } from "@/stores/degree";
import type { Faculty } from "@/stores/term";

/** An optional first step. Minors are kept in the degree plan, like any program. */
export function MinorStep({ faculty, programs, onDone }: {
  faculty: Faculty;
  /** The student's programs, minors included. */
  programs: readonly DegreeProgram[];
  onDone: (hasMinor: boolean) => void;
}) {
  const edition = facultyCatalog(faculty);
  const { status, catalog } = useProgramCatalog(edition);
  const addProgram = useDegreePlanStore((state) => state.addProgram);
  const removeProgram = useDegreePlanStore((state) => state.removeProgram);
  const [query, setQuery] = React.useState("");
  const index = React.useMemo(() => buildProgramIndex((catalog?.programs ?? []).filter(isMinor)), [catalog]);
  const { matches } = React.useMemo(() => filterPrograms(index, query, "all", Infinity), [index, query]);
  const minors = programs.filter(isMinor);
  const selected = new Map(minors.map((program) => [programKey(program.id), program.id]));

  return (
    <div className="space-y-3 p-4 sm:p-5">
      <div>
        <h3 className="text-sm font-medium">Are you doing a minor or certificate?</h3>
        <p className="text-xs text-muted-foreground">
          Optional. Its courses are added to your options, and it’s saved to your degree plan.
        </p>
      </div>
      {minors.length > 0 && (
        <ul aria-label="Your minors and certificates" className="divide-y rounded-md border">
          {minors.map((program) => (
            <li key={program.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <Check className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
              <span className="min-w-0 flex-1">{program.name}</span>
              <Button
                type="button" variant="ghost" size="xs"
                aria-label={`Remove ${program.name}`}
                onClick={() => removeProgram(program.id)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
        <Input
          type="search"
          aria-label="Search minors and certificates"
          placeholder="Search minors and certificates"
          className="pl-9"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="max-h-[45dvh] overflow-y-auto rounded-md border">
        {status === "ready" ? (
          <ul className="divide-y">
            {matches.map((program) => {
              const saved = selected.has(programKey(program.id));
              const conflict = saved ? null : minorConflict(program, programs);
              return (
                <li key={program.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className={conflict ? "text-muted-foreground" : undefined}>{program.name}</span>
                    {conflict && <span className="block text-xs text-muted-foreground">{conflict}</span>}
                  </span>
                  {saved ? (
                    <span className="text-xs text-muted-foreground">Added</span>
                  ) : !conflict && (
                    <Button
                      type="button" variant="ghost" size="xs"
                      aria-label={`Add ${program.name}`}
                      onClick={() => addProgram(program.id)}
                    >
                      <Plus /> Add
                    </Button>
                  )}
                </li>
              );
            })}
            {!matches.length && <li className="px-3 py-2 text-xs text-muted-foreground">No minors match “{query}”.</li>}
          </ul>
        ) : status === "error" ? (
          <p className="p-3 text-xs text-muted-foreground">
            Couldn’t load the list.{" "}
            <button type="button" className="underline underline-offset-2" onClick={() => void loadProgramCatalog(edition).catch(() => {})}>
              Try again
            </button>
          </p>
        ) : (
          <p role="status" className="p-3 text-xs text-muted-foreground">Loading minors…</p>
        )}
      </div>
      <div className="flex justify-end">
        <Button type="button" size="sm" variant={minors.length ? "default" : "outline"} onClick={() => onDone(minors.length > 0)}>
          {minors.length ? "See electives" : "Skip, no minor"}
        </Button>
      </div>
    </div>
  );
}
