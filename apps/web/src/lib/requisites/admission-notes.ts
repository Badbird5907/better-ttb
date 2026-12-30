import { isGroupNode, mapCourses, type ReqNode } from "./ast";
import { CODE } from "./codes";
import { parseRequisite } from "./parse";
import { REQUIREMENT_CODE } from "./patterns";

const PLACEMENT = new RegExp(
  `^you may enroll? in (${CODE}) if you have successfully completed (${CODE}) or its equivalent, or if you place in \\1 via the .+ placement test\\b`, "i",
);
const SCHOOL_SUBSTITUTE = new RegExp(
  `^students (?:that|who) have not taken (.+?) must enroll? and successfully pass (${CODE}) before enrolling in (${CODE})\\.?$`, "i",
);
const EXTRA_AFTER = new RegExp(
  `^.+? students who have completed (${CODE})(?: after [A-Za-z]+ [0-9]{4})? or (${CODE}) are required to take ${CODE} as extra before enrolling (?:themselves )?in(?:to)? (${CODE})\\.?$`, "i",
);
const PROGRAM_COMPANION = new RegExp(
  `^(students enrolled in .+?) may take (${REQUIREMENT_CODE}) and (${REQUIREMENT_CODE}) concurrently in the same term\\.?$`, "i",
);
const PROGRAM_PAIR = new RegExp(
  `^(${CODE}) and (${CODE}) are prerequisites only for (students enrolled in .+)$`, "i",
);
const DIRECTOR = /^(?:step \d+: )?meet with the (.+? director) to obtain permission to enroll? in this course\.?$/i;
const OPEN_WITH_PERMISSION = /^it is open to (students enrolled in .+?) as well as all other students by (permission of .+)$/i;
const ADMISSION = /^(?:\d+\. )?students who have completed:? (\[[^\]]+\]) or (\[.+\]) may be admitted with the (permission of .+)$/i;

export type AdmissionNote =
  | { kind: "alternative" | "mandatory"; rule: ReqNode }
  | { kind: "companion"; code: string; audience: string }
  | { kind: "pair"; first: string; second: string; audience: string };

function text(value: string): ReqNode {
  return { type: "text", text: value };
}

/** Match the named host or the exact rule being supplemented. Never turn a
 * department-wide notice or an enrolment priority into an admission route. */
export function admissionNote(sentence: string, host: string, prerequisite: string): AdmissionNote | null {
  // A transcript does not establish program membership, date or Extra status.
  const extra = sentence.match(EXTRA_AFTER);
  if (extra && extra[3] === host) {
    return { kind: "mandatory", rule: {
      type: "text", text: sentence, condition: "review", ifTaken: [extra[1]!, extra[2]!],
    } };
  }
  const placement = sentence.match(PLACEMENT);
  const original = prerequisite.replace(/\.$/, "");
  if (placement && placement[1] === host && placement[2] === original) {
    return { kind: "alternative", rule: text(sentence) };
  }
  const substitute = sentence.match(SCHOOL_SUBSTITUTE);
  if (substitute && substitute[3] === host && substitute[1] === original) {
    return { kind: "alternative", rule: { type: "course", code: substitute[2]! } };
  }
  const companion = sentence.match(PROGRAM_COMPANION);
  if (companion && companion[2] === host) {
    return { kind: "companion", code: companion[3]!, audience: companion[1]! };
  }
  const pair = sentence.match(PROGRAM_PAIR);
  if (pair) return { kind: "pair", first: pair[1]!, second: pair[2]!, audience: pair[3]! };

  const director = sentence.match(DIRECTOR);
  if (director) return { kind: "mandatory", rule: text(`Permission of the ${director[1]}`) };
  const open = sentence.match(OPEN_WITH_PERMISSION);
  if (open) return { kind: "mandatory", rule: { type: "or", children: [text(open[1]!), text(open[2]!)] } };

  const admission = sentence.match(ADMISSION);
  if (admission) {
    const first = parseRequisite(admission[1]).root;
    const second = parseRequisite(admission[2]).root;
    if (!first || !second) return null;
    // The second bracket may share courses from the first. Check its stated
    // courses, but leave that interpretation open even after permission.
    const uncertain: ReqNode = { type: "and", children: [second, text("Confirm whether the second course combination is sufficient.")] };
    const choices: ReqNode = { type: "or", children: [first, uncertain] };
    return { kind: "alternative", rule: { type: "and", children: [choices, text(admission[3]!)] } };
  }
  return null;
}

/** Program membership is unknown. It qualifies only the named option. */
export function scopeProgram(root: ReqNode, note: Extract<AdmissionNote, { audience: string }>): ReqNode {
  const audience = text(`Only for ${note.audience.replace(/^Students /, "students ")}`);
  if (note.kind === "companion") {
    return mapCourses(root, (item) => item.code !== note.code ? item : {
      type: "or", children: [item, { type: "and", children: [{ ...item, timing: "concurrent" }, audience] }],
    });
  }
  if (!isGroupNode(root)) return root;
  if (root.type === "and" && root.children.length === 2 &&
      root.children.every((item) => item.type === "course" && (item.code === note.first || item.code === note.second))) {
    return { ...root, children: [...root.children, audience] };
  }
  return { ...root, children: root.children.map((child) => scopeProgram(child, note)) };
}
