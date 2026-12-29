import * as React from "react";

import { collectCourseCodes, isCourseNode, mapCourses, type ReqNode } from "@/lib/requisites/ast";
import { parseExclusions, type Exclusion } from "@/lib/requisites/exclusions";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { usePassedCourses } from "@/lib/use-passed-courses";
import { CourseChip, RequisiteTree } from "./requisite-tree";
import { RequisiteSection } from "@/components/course/requisite-view";

interface ExclusionLinks {
  graph: RequisiteGraph | null;
  onOpenCourse?: ((code: string) => void) | undefined;
}

export function ExclusionsView({
  html,
  courseCode,
  courseName,
  ...links
}: ExclusionLinks & { html: string | null; courseCode: string; courseName?: string | undefined }) {
  const exclusions = React.useMemo(
    () => parseExclusions(html, { code: courseCode, name: courseName }),
    [html, courseCode, courseName],
  );

  return (
    <RequisiteSection title="Exclusions" html={html} isEmpty={exclusions.length === 0}>
      <ExclusionList exclusions={exclusions} {...links} />
    </RequisiteSection>
  );
}

const ORDERS = [undefined, "before", "before or with"] as const;

/** The plain exclusions, then the ones that only count in one order. */
export function ExclusionList({ exclusions, ...links }: ExclusionLinks & { exclusions: readonly Exclusion[] }) {
  return (
    <div className="space-y-2">
      {ORDERS.map((order) => {
        const group = exclusions.filter((exclusion) => exclusion.order === order);
        return (
          group.length > 0 && (
            <React.Fragment key={order ?? "any"}>
              {order && <p className="text-xs text-muted-foreground">If taken {order} this course:</p>}
              <ExclusionGroup exclusions={group} {...links} />
            </React.Fragment>
          )
        );
      })}
    </div>
  );
}

/** Single courses as chips, then courses with a title, pairs, whole subjects and limits. */
function ExclusionGroup({ exclusions, graph, onOpenCourse }: ExclusionLinks & { exclusions: readonly Exclusion[] }) {
  const completed = usePassedCourses();
  const isChip = ({ rule, note }: Exclusion) => isCourseNode(rule) && note === undefined;
  const courses = exclusions
    .filter(isChip)
    .flatMap(({ rule }) => collectCourseCodes(rule))
    .flatMap((code) => catalogCodes(code, graph));

  return (
    <>
      {courses.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {[...new Set(courses)].map((code) => (
            <CourseChip completed={completed} key={code} code={code} graph={graph} onOpenCourse={onOpenCourse} />
          ))}
        </div>
      )}
      {exclusions
        .filter((exclusion) => !isChip(exclusion))
        .map(({ rule, note }, index) => (
          <div key={index} className={note && "flex flex-wrap items-center gap-1.5"}>
            <RequisiteTree
              path={[]}
              completed={completed}
              node={mapCourses(rule, ({ code }) => oneOf(catalogCodes(code, graph)))}
              graph={graph}
              onOpenCourse={onOpenCourse}
            />
            {note && <span className="text-xs text-muted-foreground">{note}</span>}
          </div>
        ))}
    </>
  );
}

/** "CSC108H" as the courses it can mean, or as written when none is in the catalog. */
function catalogCodes(written: string, graph: RequisiteGraph | null): string[] {
  const codes = ["", "1", "3", "5", "H3", "Y3"]
    .map((ending) => written + ending)
    .filter((code) => graph?.nodes.get(code)?.inCatalog);
  return codes.length > 0 ? codes : [written];
}

function oneOf(codes: readonly string[]): ReqNode {
  const children = codes.map((code): ReqNode => ({ type: "course", code }));
  return children.length === 1 ? children[0]! : { type: "or", children };
}
