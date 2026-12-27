import {
  inferProgramType,
  parseCompletionRequirements,
  parseProgramCode,
  parseProgramTitle,
  type DegreeProgram,
  type ProgramCatalog,
  type ProgramCompletion,
} from "@better-ttb/shared";
import * as React from "react";

import {
  CALENDAR_YEARS,
  CURRENT_CALENDAR,
  programInYear,
  type CalendarYear,
} from "./calendar";

interface ArchiveEntry {
  code: string;
  title: string;
  page: number;
  completionHtml: string;
  enrolmentHtml: string | null;
}

type Catalog = Pick<ProgramCatalog, "source" | "programs">;

function archivedProgram(
  entry: ArchiveEntry,
  year: CalendarYear,
  source: string,
): DegreeProgram {
  const { code, title, page, completionHtml, enrolmentHtml } = entry;
  const type = parseProgramCode(code)?.type ?? inferProgramType(title);
  if (!type || !Number.isInteger(page) || page < 1 || !completionHtml) {
    throw new Error(`Invalid archived program in ${year}: ${code}`);
  }

  // Only parse entries that are displayed. A single saved major shouldn't
  // require evaluating hundreds of archived programs on page load.
  let completion: ProgramCompletion | undefined;
  let codes: string[] | undefined;
  const getCompletion = () =>
    (completion ??= parseCompletionRequirements(completionHtml));
  return {
    id: programInYear(code, year),
    code,
    title,
    ...parseProgramTitle(title),
    type,
    slug: code.toLowerCase(),
    sections: [],
    changed: "",
    url: `${source}#page=${page}`,
    enrolmentRawHtml: enrolmentHtml,
    get completion() {
      return getCompletion();
    },
    get courseCodes() {
      return (codes ??= [
        ...new Set(
          getCompletion().sections.flatMap((section) =>
            section.clauses.flatMap((clause) => clause.courses),
          ),
        ),
      ].sort());
    },
  };
}

async function fetchCatalog(year: CalendarYear): Promise<Catalog> {
  if (!CALENDAR_YEARS.includes(year)) throw new Error("Unsupported calendar year");
  const current = year === CURRENT_CALENDAR;
  const response = await fetch(current ? "/programs.json" : `/programs/${year}.json`);
  if (!response.ok) throw new Error(`Calendar request failed (${response.status})`);
  const data = (await response.json()) as
    ProgramCatalog | { year: string; source: string; programs: ArchiveEntry[] };
  if (!Array.isArray(data?.programs) || !data.programs.length) {
    throw new Error("Invalid program catalogue");
  }
  if (current && "version" in data && data.version === 1) return data;
  if (
    !current &&
    "year" in data &&
    data.year === year &&
    /^https:\/\/artsci\.calendar\.utoronto\.ca\/[^#]+\.pdf$/i.test(data.source)
  ) {
    return {
      source: data.source,
      programs: data.programs.map((entry: ArchiveEntry) =>
        archivedProgram(entry, year, data.source),
      ),
    };
  }
  throw new Error("Unexpected program catalogue edition");
}

type CatalogState =
  { status: "loading" | "error"; catalog: null } | { status: "ready"; catalog: Catalog };

const loading = { status: "loading", catalog: null } as const;
const empty = new Map<CalendarYear, CatalogState>();
let catalogs = empty;
const requests = new Map<CalendarYear, Promise<Catalog>>();
const listeners = new Set<() => void>();

function publish(year: CalendarYear, state: CatalogState) {
  catalogs = new Map(catalogs).set(year, state);
  listeners.forEach((notify) => notify());
}

/** Each edition is a separate static asset. Coalesce simultaneous requests and
 * keep failed downloads retryable without losing other years' programs. */
export function loadProgramCatalog(
  year: CalendarYear = CURRENT_CALENDAR,
): Promise<Catalog> {
  const existing = requests.get(year);
  if (existing) return existing;
  const request = fetchCatalog(year).then(
    (catalog) => {
      publish(year, { status: "ready", catalog });
      return catalog;
    },
    (error: unknown) => {
      requests.delete(year);
      publish(year, { status: "error", catalog: null });
      throw error;
    },
  );
  requests.set(year, request);
  if (catalogs.has(year)) publish(year, loading);
  return request;
}

export function resetProgramCatalogCache(): void {
  catalogs = empty;
  requests.clear();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useProgramCatalogs(years: readonly CalendarYear[]) {
  const snapshot = React.useSyncExternalStore(
    subscribe,
    () => catalogs,
    () => empty,
  );
  const key = CALENDAR_YEARS.filter((year) => years.includes(year)).join(",");
  React.useEffect(() => {
    for (const year of CALENDAR_YEARS) {
      if (key.includes(year)) void loadProgramCatalog(year).catch(() => {});
    }
  }, [key]);
  return snapshot;
}

export function useProgramCatalog(year: CalendarYear = CURRENT_CALENDAR): CatalogState {
  return useProgramCatalogs([year]).get(year) ?? loading;
}
