import * as React from "react";

import { CommandItem, CommandList } from "@/components/ui/command";
import {
  createCourseSearch,
  searchCourses,
  DEFAULT_SEARCH_FILTERS,
  type CourseSearchIndex,
} from "@/lib/search";
import { useCatalogStore } from "@/stores/catalog";
import {
  isValidCourseCode,
  useCompletedCoursesStore,
} from "@/stores/completed-courses";
import { CourseLabel } from "./course-label";

// cmdk chokes on rendering thousands of items, so we filter ourselves
// (shouldFilter={false}) and only ever render a small slice of the matches.
const RESULT_LIMIT = 50;

type Catalog = NonNullable<ReturnType<typeof useCatalogStore.getState>["catalog"]>;

// Indexing the catalog blocks for a moment, so it waits for the first search
// and is shared by the degree page and the dialog.
const searchIndexes = new WeakMap<Catalog, CourseSearchIndex>();

function searchIndexFor(catalog: Catalog): CourseSearchIndex {
  const index = searchIndexes.get(catalog) ?? createCourseSearch(catalog.courses);
  searchIndexes.set(catalog, index);

  return index;
}

/**
 * Courses matching the query. A complete course code that has no match can
 * still be added, which also covers the catalog being unavailable.
 */
export function SearchResults({
  query,
  onSelect,
}: {
  query: string;
  onSelect: (code: string) => void;
}) {
  const catalog = useCatalogStore((state) => state.catalog);
  const catalogStatus = useCatalogStore((state) => state.status);
  const completed = useCompletedCoursesStore((state) => state.courses);

  // The catalog has one entry per offering (F/S/Y); only the code matters here.
  const matches = React.useMemo(() => {
    const names = new Map<string, string>();

    if (catalog) {
      searchCourses(
        searchIndexFor(catalog),
        query,
        DEFAULT_SEARCH_FILTERS,
      ).forEach((course) => {
        if (!names.has(course.code) && isValidCourseCode(course.code)) {
          names.set(course.code, course.name);
        }
      });
    }

    return [...names];
  }, [catalog, query]);

  const typedCode = query.trim().toUpperCase();
  const offerTypedCode =
    isValidCourseCode(typedCode) && !matches.some(([code]) => code === typedCode);

  return (
    <CommandList
      label="Matching courses"
      className="-mx-2 max-h-none min-h-0 flex-1"
    >
      {offerTypedCode && (
        <ResultItem
          code={typedCode}
          name={
            catalog ? "Not in the current catalog. Add it anyway." : "Add this course"
          }
          added={typedCode in completed}
          onSelect={onSelect}
        />
      )}
      {matches.slice(0, RESULT_LIMIT).map(([code, name]) => (
        <ResultItem
          key={code}
          code={code}
          name={name}
          added={code in completed}
          onSelect={onSelect}
        />
      ))}
      {matches.length === 0 && !offerTypedCode && (
        <p className="px-2 py-2 text-sm text-muted-foreground">
          {catalog
            ? "No courses match."
            : catalogStatus === "loading"
              ? "Loading courses. You can type a full code, like MAT137Y1, in the meantime."
              : "Search isn't available right now. You can still type a full code, like MAT137Y1."}
        </p>
      )}
      {matches.length > RESULT_LIMIT && (
        <p className="px-2 py-2 text-xs text-muted-foreground">
          Showing {RESULT_LIMIT} of {matches.length}. Keep typing to narrow it down.
        </p>
      )}
    </CommandList>
  );
}

function ResultItem({
  code,
  name,
  added,
  onSelect,
}: {
  code: string;
  name: string;
  added: boolean;
  onSelect: (code: string) => void;
}) {
  return (
    <CommandItem
      value={code}
      className="items-start gap-3 rounded-md data-[selected=true]:**:text-accent-foreground pointer-coarse:py-2.5"
      onSelect={() => onSelect(code)}
    >
      <CourseLabel code={code} name={name} />
      {added && (
        <span className="shrink-0 text-xs leading-5 text-muted-foreground">
          Added
        </span>
      )}
    </CommandItem>
  );
}
