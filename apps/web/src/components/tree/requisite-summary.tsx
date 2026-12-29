import type { ReqEdge, RequisiteGraph } from "@/lib/requisites/graph";

/**
 * How many courses the requisites name, in both directions. Naming a course is
 * not requiring it: CSC207H1 lists four and asks for any one of them.
 */
export function RequisiteSummary({ graph, code }: { graph: RequisiteGraph; code: string }) {
  const listed = countCourses(graph.edgesTo.get(code), (edge) => edge.from);
  const listedBy = countCourses(graph.edgesFrom.get(code), (edge) => edge.to);

  return (
    <p className="text-xs text-muted-foreground">
      {`Lists ${listed} as prerequisites or corequisites · Listed by ${listedBy}`}
    </p>
  );
}

function countCourses(edges: readonly ReqEdge[] = [], course: (edge: ReqEdge) => string): string {
  const count = new Set(edges.filter((edge) => edge.kind !== "recprep").map(course)).size;
  return `${count} ${count === 1 ? "course" : "courses"}`;
}
