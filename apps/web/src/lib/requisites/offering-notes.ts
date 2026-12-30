import type { Course } from "@better-ttb/shared";

import { admissionNote, type AdmissionNote } from "./admission-notes";
import type { RequisiteKind } from "./ast";
import { CODE, CODE_LIST } from "./codes";
import { splitSentences } from "./statements";
import { htmlToLines } from "./text";

interface Extra {
  rules: string[];
  source: string[];
  replaces: boolean;
}

const HEADING = /(?:^|[.?!]\s+)(?:mandatory )?(pre-?requisites?|co-?requisites?|recommended(?: preparation)?)(?:\s*:\s*| (?=\d+\.\d+ credits?))/i;
const PREPARATION = new RegExp(`^Only during (\\d{4})[-–](\\d{2}): (${CODE_LIST}) recommended as preparation\\.`, "i");
const PLACEHOLDER = /^(?:appropriate\b.*pre-?requisite|pre-?requisites? will be)\b.*\b(?:available|posted)\b/i;
const OFFERING = /\b(?:recognized )?pre-?requisites? for this offering (?:will be|are) (?:either )?(.+)/i;
const COREQUISITE = /must be concurrently enrolled in (?:at least )?one of the following co-?requisites?:?\s*\[(.+?)\]/i;
const ALONGSIDE = new RegExp(`\\b(${CODE}) (?:will be accepted|may be taken|can be taken) as a co-?requisite\\b`, "i");
const MUST_COMPLETE = new RegExp(`^(?:all )?students (?:must|are required to) (?:also )?(?:have completed|complete|pass) (${CODE_LIST})\\.?$`, "i");
const PERMISSION = /^(?:permission|consent|approval) (?:(?:of|from) .+? (?:is )?required|must be obtained\b)|^students must (?:first )?(?:obtain|have) (?:permission|consent|approval)\b/i;
const PROGRAM = /\b(?:(?:restricted|limited) to students|must be enrolled in (?:\w+ )*(?:major|specialist|program))\b/i;
const ACADEMIC = /\b(?:must (?:already )?have (?:a good command|mastered)|(?:less than|no more than) [\d.]+ (?:degree )?credits|year standing)\b/i;
const GPA = /\b(?:must meet additional cumulative GPA|(?:required to have|minimum|must have) (?:a )?(?:minimum )?(?:[ac]?gpa|cumulative (?:gpa|grade point average)))\b/i;
const APPLICATION = /\bmust (?:apply to|(?:send|submit) an application|complete and submit)\b/i;

// UTSC repeats the same department notice on B-, C- and D-level offerings.
// Use only the bullet for this level. A program exemption remains possible.
const CSC_HEADER = "Students who do not require this course for their program must meet additional Cumulative GPA (CGPA) requirements:";

function cscRestriction(code: string, heading: string, lines: string[]): string | undefined {
  if (!/^CSC[BCD]\d\d[HY]3$/.test(code) || code === "CSCB20H3" || heading !== CSC_HEADER) return;
  const level = code[3] === "B"
    ? "B- level CSC course, with exception of CSCB20H3."
    : "C- or D-level CSC course.";
  const relevant = lines.filter((line) => line.endsWith(level));
  if (relevant.length === 1 && /\bCGPA\b/i.test(relevant[0]!)) return heading + " " + relevant[0];
}

export function cscGpaOption(text: string): string | undefined {
  if (!text.startsWith(CSC_HEADER)) return;
  return text.slice(CSC_HEADER.length).trim()
    .match(/^\* A student who is not in a CSC program and does not have a (CGPA of at least [\d.]+) may not take any (?:B- level CSC course, with exception of CSCB20H3|C- or D-level CSC course)\.$/i)?.[1];
}

const TEST_REQUIRED = new RegExp(
  "^the placement test(?: \\(?https?://\\S+\\)?)? is mandatory for students who have not completed (" + CODE + ")\\.?$", "i",
);
const WITHOUT_COURSE = new RegExp(
  "^(?:note: )?if you have not completed (" + CODE + "), you must take the (?:\\w+ )?placement test" +
    "(?: at https?://\\S+)?(?: prior to enrolling in this course)?\\.?$", "i",
);

export function placementExemption(text: string): string | undefined {
  return (text.match(TEST_REQUIRED) ?? text.match(WITHOUT_COURSE))?.[1];
}

const SAME_OR_EARLIER = new RegExp(
  `^(${CODE})\\. \\(Students must take the co-?requisite, \\1 in the same term as [A-Z0-9]+, or in a term before taking (${CODE})\\.\\)$`, "i",
);
const SAME_TERM = new RegExp(
  `^(${CODE})(?: \\(can be taken at the same time as (${CODE})\\)|;? ?Note: Students may also take (?:it )?\\1 with (${CODE}) to fulfill the prerequisite)`,
  "i",
);

function empty(): Extra {
  return { rules: [], source: [], replaces: false };
}

/** Only carry academic requirements across from notes. Section scheduling,
 * priority windows, exclusions and descriptions are separate from the rules. */
export function offeringNotes(course: Course) {
  const info = course.cmCourseInfo;
  const extra = { prereq: empty(), coreq: empty(), recprep: empty() };
  const alongside = new Map<string, string>();
  const concurrentOnly = new Set<string>();
  const admissions: AdmissionNote[] = [];
  const mandatory: string[] = [];
  const alternatives: string[] = [];
  const notes = [typeof info?.note === "string" ? info.note : "", ...(course.notes ?? []).map((note) => note.content)];
  const result = { ...extra, mandatory, alternatives, alongside, concurrentOnly, admissions };
  // A corequisite can explicitly permit taking that same prerequisite alongside.
  for (const line of htmlToLines(info?.corequisitesText)) {
    const sameTerm = line.match(SAME_TERM) ?? line.match(SAME_OR_EARLIER);
    if (sameTerm && (sameTerm[2] ?? sameTerm[3]) === course.code) alongside.set(sameTerm[1]!, line);
  }
  if (!notes.some(Boolean)) return result;
  const original = {
    prereq: htmlToLines(info?.prerequisitesText).join(" "),
    coreq: htmlToLines(info?.corequisitesText).join(" "),
    recprep: htmlToLines(info?.recommendedPreparation).join(" "),
  };

  function add(kind: RequisiteKind, rule: string, source: string, replaces = false) {
    const field = extra[kind];
    field.source.push(source);
    if (!rule || original[kind].replace(/\.$/, "") === rule.replace(/\.$/, "")) return;
    field.rules.push(rule);
    field.replaces ||= replaces || PLACEHOLDER.test(original[kind]);
  }

  for (const html of notes) {
    const lines = htmlToLines(html);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const offering = line.match(OFFERING);
      if (offering) {
        add("prereq", offering[1]!.replace(/, plus /i, "; "), line, true);
        continue;
      }
      const preparation = line.match(PREPARATION);
      if (preparation) {
        const year = Number(preparation[1]);
        const sessions = [year + "9", (year + 1) + "1"];
        if (String(year + 1).endsWith(preparation[2]!) && course.sessions?.some((session) => sessions.includes(session))) {
          add("recprep", preparation[3]!, preparation[0]);
        }
      }
      const heading = line.match(HEADING);
      if (heading) {
        const kind = /^pre/i.test(heading[1]!) ? "prereq" : /^co/i.test(heading[1]!) ? "coreq" : "recprep";
        let rule = line.slice(heading.index! + heading[0].length);
        if (!rule && lines[i + 1] && !HEADING.test(lines[i + 1]!)) rule = lines[++i]!;
        let source = line.endsWith(":") && rule ? line + " " + rule : line;
        if (/one of the following:$/i.test(rule)) {
          const options: string[] = [];
          while (lines[i + 1] && !/^(?:exclusion|recommended|[a-z ]+:)/i.test(lines[i + 1]!)) {
            options.push(lines[++i]!);
          }
          if (options.length) {
            rule = rule.replace(/one of the following:$/i, "(" + options.map((item) => "(" + item + ")").join(" or ") + ")");
            source += " " + options.join(" ");
          }
        }
        // A timetable reminder may restate just one of the full calendar's marks.
        const reminder = rule.match(/^students must pass (\w+) and have a minimum grade of (\d+)%/i);
        if (reminder && original[kind].includes(reminder[1]!) && original[kind].includes(reminder[2]! + "%")) {
          extra[kind].source.push(source);
        } else {
          add(kind, rule, source, /\bmandatory pre-?requisite:/i.test(line));
        }
        continue;
      }

      for (const sentence of splitSentences(line)) {
        const mustComplete = sentence.match(MUST_COMPLETE);
        const coreq = sentence.match(COREQUISITE);
        const concurrent = sentence.match(ALONGSIDE);
        const admission = admissionNote(sentence, course.code, original.prereq);
        if (admission) {
          admissions.push(admission);
          extra.prereq.source.push(sentence);
        } else if (mustComplete && !mustComplete[1]!.includes(course.code)) {
          add("prereq", mustComplete[1]!, sentence);
        } else if (coreq) {
          add("coreq", "one of " + coreq[1], sentence);
          for (const code of coreq[1]!.match(new RegExp(CODE, "g")) ?? []) concurrentOnly.add(code);
        } else if (concurrent && original.prereq.includes(concurrent[1]!)) {
          alongside.set(concurrent[1]!, sentence);
          extra.prereq.source.push(sentence);
        } else if (/\bother courses may meet the prerequisite|mandatory for students who do not have the prerequisites/i.test(sentence)) {
          alternatives.push(sentence);
          extra.prereq.source.push(sentence);
        } else if (placementExemption(sentence)) {
          mandatory.push(sentence);
          extra.prereq.source.push(sentence);
        } else if (/^you must complete the (?:\w+ )?language placement test\b/i.test(sentence)) {
          // The preceding sentence can qualify this instruction by school grade.
          mandatory.push(line);
          extra.prereq.source.push(line);
        } else if ([PERMISSION, PROGRAM, ACADEMIC, GPA, APPLICATION].some((pattern) => pattern.test(sentence))) {
          if (/\b(?:initially restricted|priority|not included in|will become|no longer satisfy|recommended|encouraged|not required)\b/i.test(sentence)) {
            continue;
          }
          // Department-wide notices may list other courses, not this one.
          const list = sentence.match(/if they want to enroll? in (.+)/i)?.[1];
          if (list && !list.includes(course.code)) continue;
          extra.prereq.source.push(sentence);
          if (/additional cumulative GPA/i.test(sentence)) {
            extra.prereq.source.push(...lines.filter((other) => other !== line && /\b[ac]?GPA\b/i.test(other)));
            mandatory.push(cscRestriction(course.code, sentence, lines) ?? sentence);
          } else mandatory.push(sentence);
        }
      }
    }
  }
  return result;
}
