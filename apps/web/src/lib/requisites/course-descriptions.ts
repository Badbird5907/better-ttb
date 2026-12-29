import { courseLevel, courseSubject, type Course } from "@better-ttb/shared";

import { accepts, type CreditPool } from "./credits";
import type { RequisiteGraph } from "./graph";
import type { CompletedCourses, ReqStatus } from "./satisfies";

export const FIRST_YEAR_CALCULUS = /^(?:any )?first[- ]year calculus\.?$/i;

// A course description can rule out an impossible level without establishing
// that the course belongs to a particular group or covers a particular topic.
function requiredPool(text: string): CreditPool | undefined {
  const pertinent = text.match(/^(?:any|a) pertinent ([A-Z]{3}) course at the (\d00)\+ level\.?$/);
  if (pertinent) return { subjects: [pertinent[1]!], minLevel: Number(pertinent[2]) };
  if (/(?:^| requirement and )any third level IDENT course\.?$/i.test(text)) return { levels: [300] };

  // This calendar also prints "200/300-levek" for the methods course.
  const methods = text.match(/^completion of a (\d00)\/(\d00)-leve[lk] quantitative methods course(?: and enrolment in .+)?\.?$/i);
  if (methods) return { levels: [Number(methods[1]), Number(methods[2])] };

  const level = text.match(/^(?:completion of )?(?:a|any) (\d00)-level(?: or (\d00)-level)? [a-z]+(?: [a-z]+)? course(?: with a minimum grade of [A-D][+-]?)?\.?$/i);
  if (level) return { levels: level.slice(1).filter(Boolean).map(Number) };
}

/** A single half course might suffice. Only a published sequence proves the full year. */
function calculus(codes: string[], host: Course, graph: RequisiteGraph): ReqStatus {
  const first = new Set<string>();
  const second = new Set<string>();
  let possible = false;
  for (const code of codes) {
    if (courseLevel(code) !== 100) continue;
    const offerings = graph.nodes.get(code)?.offerings;
    const title = offerings?.[0]?.name;
    if (!title || !offerings?.every((item) => item.name === title && item.maxCredit === 0.5 &&
        item.faculty?.code === host.faculty?.code) ||
        !code.endsWith(host.code.slice(-1))) {
      possible = true;
      continue;
    }
    if (courseSubject(code) !== "MAT" && !/\b(?:calculus|analysis|topics)\b/i.test(title)) continue;
    possible = true;
    const part = title.match(/^(?:(Differential|Integral) Calculus|Calculus (II?))((?: for| with) .+)?$/i);
    if (!part) continue;
    const series = [courseSubject(code), part[1] ? "differential/integral" : "I/II", part[3]].join(":");
    if (/^(?:Differential|I)$/i.test(part[1] ?? part[2]!)) first.add(series);
    else second.add(series);
  }
  if ([...first].some((series) => second.has(series))) return "met";
  return possible ? "unknown" : "unmet";
}

export function descriptionStatus(text: string, completed: CompletedCourses, host: Course, graph: RequisiteGraph): ReqStatus {
  if (FIRST_YEAR_CALCULUS.test(text)) return calculus(Object.keys(completed), host, graph);
  const alternatives = text.split(/ or (?=(?:a|any) \d00-level )/i);
  for (const option of alternatives) {
    const pool = requiredPool(option);
    if (!pool || Object.keys(completed).some((code) => accepts(pool, code))) return "unknown";
  }
  return "unmet";
}
