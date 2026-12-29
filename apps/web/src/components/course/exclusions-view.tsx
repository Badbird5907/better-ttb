import * as React from "react";

import { isCourseNode, mapCourses, type ReqNode } from "@/lib/requisites/ast";
import { parseExclusions, type Exclusion } from "@/lib/requisites/exclusions";
import type { RequisiteGraph } from "@/lib/requisites/graph";
import { CourseChip, ReqNodeView, RequisiteSection } from "@/components/course/requisite-view";

interface ExclusionLinks {
  graph: RequisiteGraph | null;
  onOpenCourse?: ((code: string) => void) | undefined;
}

export function ExclusionsView({
  html,
  courseCode,
  ...links
}: ExclusionLinks & { html: string | null; courseCode: string }) {
  const exclusions = React.useMemo(() => parseExclusions(html, courseCode), [html, courseCode]);

  return (
    <RequisiteSection title="Exclusions" html={html} isEmpty={exclusions.length === 0}>
      <ExclusionList exclusions={exclusions} {...links} />
    </RequisiteSection>
  );
}

/** Single courses as chips, then pairs, whole subjects and limits in the calendar's words. */
export function ExclusionList({
  exclusions,
  graph,
  onOpenCourse,
}: ExclusionLinks & { exclusions: readonly Exclusion[] }) {
  const rules = exclusions.map(({ rule }) => rule);
  const courses = rules.filter(isCourseNode).flatMap(({ code }) => catalogCodes(code, graph));
  const others = rules.filter((rule) => !isCourseNode(rule));

  return (
    <div className="space-y-2">
      {courses.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {[...new Set(courses)].map((code) => (
            <CourseChip key={code} code={code} graph={graph} onOpenCourse={onOpenCourse} />
          ))}
        </div>
      )}
      {others.map((rule, index) => (
        <div key={index}>
          <ReqNodeView
            node={mapCourses(rule, ({ code }) => oneOf(catalogCodes(code, graph)))}
            graph={graph}
            onOpenCourse={onOpenCourse}
          />
        </div>
      ))}
    </div>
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
