import type { Course, DegreeProgram, ProgramClause, SectionCode } from "@better-ttb/shared";

import type { PinnedCourse } from "@/stores/plan";

// These labels come from tools/refresh-engineering.ts. "Years 3 and 4 · Course
// options" and the notes section are deliberately outside the curriculum.
const yearLabel =
  /^Year (\d)(?: or (\d))?(?: · (Fall|Winter|Additional choice))?( \(old curriculum\))?$/;

function curriculum(program: DegreeProgram) {
  return (program.completion?.sections ?? []).flatMap(({ label, clauses }) => {
    const match = label?.match(yearLabel);
    if (!match) return [];
    const years = match[2] ? [Number(match[1]), Number(match[2])] : [Number(match[1])];
    const term: SectionCode | undefined =
      match[3] === "Fall" ? "F" : match[3] === "Winter" ? "S" : undefined;
    return [{ years, term, old: !!match[4], clauses }];
  });
}

export function curriculumYears(program: DegreeProgram): number[] {
  return [...new Set(curriculum(program).flatMap((section) => section.years))].sort((a, b) => a - b);
}

function plain(html: string) {
  return html.replace(/<[^>]+>|&nbsp;|[\u200b\ufeff]/g, " ").replace(/\s+/g, " ").trim();
}

// The structured clauses decide what's required. The source tables preserve
// the session and weight columns, and elective catalogues omitted from the clauses.
export function calendarTables(program: DegreeProgram) {
  const html = program.completion?.rawHtml ?? "";
  let end = 0;
  return [...html.matchAll(/<table\b[^>]*>(.*?)<\/table>/gis)].map((table) => {
    const before = plain(html.slice(end, table.index));
    end = table.index! + table[0].length;
    const [header, ...rows] = [...table[0].matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gis)].map((row) => {
      const cells = [...row[0].matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/gis)].map((cell) =>
        plain(cell[0]),
      );
      const name = cells[0] ?? "";
      const weight = cells[5] ?? "";
      return {
        name,
        session: cells[1] ?? "",
        code: name.match(/^\*?\s*([A-Z]{3,4}\d{2,3}[HY]\d)/)?.[1],
        former: [...name.matchAll(/formerly ([A-Z]{3,4}\d{2,3}[HY]\d)/gi)].map((match) => match[1]!),
        credits: /^\d+(?:\.\d+)?$/.test(weight) ? Number(weight) : null,
      };
    });
    return { before, label: header?.name ?? "", rows };
  });
}

function courseTerms(program: DegreeProgram, year: number) {
  const terms = new Map<string, SectionCode>();
  for (const { label, rows, before } of calendarTables(program)) {
    const tableYear = label.match(
      /^(?:(?:(?:Fall|Winter) Session|Required Course)\s*[-–]\s*)?Year (\d)$/i,
    )?.[1];
    const core = label === "Core Courses" && /year 4/i.test(before) && year === 4;
    if (!core && Number(tableYear) !== year) continue;
    for (const { code, session } of rows) {
      // ESC301H1 runs all year. CHE430Y1 runs only in Fall. The code's
      // credit-weight letter cannot tell us which offering to pin.
      if (code && !terms.has(code) && (session === "F" || session === "S" || session === "Y")) {
        terms.set(code, session);
      }
    }
  }
  return terms;
}

const termName = { F: "Fall", S: "Winter", Y: "Full year" };
const courseCode = /\b[A-Z]{3,4}\d{2,3}[HY]\d\b/g;
/** A required row with a condition starts with its own course: "CIV401H1: … in place of CIV401H1". */
const leadCode = /^(?:\d\) )?([A-Z]{3,4}\d{2,3}[HY]\d)(?=:| -)/;

function decision(text: string) {
  if (/^CAPSTONE REQUIREMENT/i.test(text)) {
    return "Check capstone eligibility before choosing ECE496Y1, APS490Y1 or BME498Y1.";
  }
  if (/^three courses in:/i.test(text)) {
    return "Choose three courses from the Aerospace list and check the thesis requirement.";
  }
  if (/^choose two technical electives/i.test(text)) {
    return "Choose two technical electives from the calendar list.";
  }
  if (/^technical electives? \(choose/i.test(text)) return text.split(":")[0]!;
  return text;
}

/** The terms the timetable offers a course in. */
function offeredTerms(courses: readonly Course[], code: string): Set<SectionCode> {
  return new Set(
    courses
      .filter(
        (course) =>
          course.code === code &&
          course.cancelInd !== "Y" &&
          (!course.sections.length || course.sections.some((s) => s.cancelInd !== "Y")),
      )
      .map((course) => course.sectionCode),
  );
}

/**
 * What a student has to decide about one clause, under the term it belongs to.
 * `printed` has the session the calendar gives each course.
 */
function decisions(
  { text, req }: ProgramClause,
  sectionTerm: SectionCode | undefined,
  printed: ReadonlyMap<string, SectionCode>,
  courses: readonly Course[],
): string[] {
  // "Fall: Choose two … . Winter: Choose two …" is one clause for two terms.
  if (text.startsWith("Fall: ")) {
    return text
      .split(/(?:^|\. )(?=(?:Fall|Winter): )/)
      .filter(Boolean)
      .map((part) => part.replace(/^(\w+): (.*)$/s, (_, term, rest) => `${term} · ${decision(rest)}`));
  }
  const message = decision(text);
  const lead = text.match(leadCode)?.[1];
  const named = lead ? [lead] : (text.match(courseCode) ?? []);
  const sessions = new Set(named.flatMap((code) => printed.get(code) ?? []));
  const term = sectionTerm ?? (sessions.size === 1 ? [...sessions][0] : undefined);
  const prefix = term ? termName[term] + " · " : "";
  if (message !== text || !named.length) return [prefix + message];

  // Not every option runs in the row's term, and a substitute has no term of its own.
  const options = text.replace(courseCode, (code, offset) => {
    if (lead && offset > 0) return code;
    const session = printed.get(code) ?? term;
    const offered = offeredTerms(courses, code);
    if (!offered.size) return `${code} (no current offering)`;
    if (session && !offered.has(session)) {
      const others = [...offered].map((t) => (t === "Y" ? "full year" : `in ${termName[t]}`));
      return `${code} (offered ${others.join(" and ")})`;
    }
    return session && !term ? `${code} (${termName[session]})` : code;
  });
  return [prefix + (req?.kind === "oneOf" && !text.includes(":") ? `Choose ${options}.` : options)];
}

export function buildCurriculumPlan(
  program: DegreeProgram,
  year: number,
  courses: readonly Course[],
): { pins: PinnedCourse[]; warnings: string[] } {
  const sections = curriculum(program).filter((section) => section.years.includes(year));
  if (!sections.length) {
    return { pins: [], warnings: [`No Year ${year} curriculum for ${program.name}.`] };
  }

  const pins: PinnedCourse[] = [];
  const warnings = new Set<string>();
  const terms = courseTerms(program, year);
  const seen = new Set<string>();
  for (const { years, term, old, clauses } of sections) {
    if (old) {
      warnings.add("The calendar shows the old curriculum. Check your cohort’s Year 4 requirements.");
      // Name the rows, but leave it to the student whether they apply.
      for (const { text } of clauses) {
        const row = text.replace(/^Old curriculum only: /, "");
        const session = terms.get(row.match(leadCode)?.[1] ?? "") ?? term;
        warnings.add(`${session ? termName[session] + " · " : ""}Old curriculum: ${row}`);
      }
      continue;
    }
    const open = new Map<string, number>();
    for (const clause of clauses) {
      if (clause.advisory) continue;
      if (clause.req?.kind !== "course") {
        for (const message of decisions(clause, term, terms, courses))
          open.set(message, (open.get(message) ?? 0) + 1);
        continue;
      }
      const { code } = clause.req;
      if (years.length > 1) {
        warnings.add(`Choose when to take ${code} in Year ${years.join(" or ")}.`);
        continue;
      }
      if (seen.has(code)) continue;
      seen.add(code);
      const session = terms.get(code) ?? term;
      if (/\(not offered in/i.test(clause.text)) {
        warnings.add(`${session ? termName[session] + " · " : ""}${clause.text}`);
        continue;
      }
      const available = [...offeredTerms(courses, code)].filter((t) => !session || t === session);
      const [sectionCode] = available;
      if (!sectionCode) {
        const when = session ? ` (${termName[session]})` : "";
        warnings.add(`No matching offering for ${code}${when}.`);
      } else if (available.length > 1) {
        warnings.add(`Choose a term for ${code}.`);
      } else {
        pins.push({ courseCode: code, sectionCode, chosen: {} });
      }
    }
    for (const [message, count] of open) {
      warnings.add(count > 1 ? message.replace(/^(?:Fall · |Winter · )?/, `$&${count} × `) : message);
    }
  }
  // The importer keeps these combined targets outside individual term tables.
  if (year >= 3 && (program.id === "AECPEBASC" || program.id === "AEELEBASC")) {
    warnings.add(
      "Across Years 3 and 4, choose four kernel courses for breadth, four courses for depth, one math/science course, three technical electives, one free elective and four complementary studies courses.",
    );
  }
  if (year >= 3 && program.id === "AECHEBASC") {
    warnings.add(
      "Across Years 3 and 4, choose six technical electives (or four and the CHE499Y1 thesis), four CS/HSS electives and one free elective.",
    );
  }
  if (year === 4 && program.id === "AEMECBASC") {
    warnings.add(
      "Old curriculum: four technical electives, including a design course marked with an asterisk. Your two stream courses follow the streams you took in Year 3 Winter.",
    );
  }
  if (year === 4 && program.id === "AELMEBASC") {
    warnings.add("Choose two technical electives, two CS/HSS electives and one free elective.");
  }
  return { pins, warnings: [...warnings] };
}

/** Named options for discovery only. Approval, cohort and group rules still apply. */
export function programElectiveCodes(program: DegreeProgram): Set<string> {
  const options = new Set<string>();
  const core = new Set<string>();
  const tables = calendarTables(program);
  for (const { label, clauses } of program.completion?.sections ?? []) {
    for (const clause of clauses) {
      const lead = clause.text.match(leadCode)?.[1];
      if (clause.req?.kind === "course") {
        core.add(clause.req.code);
      } else if (lead && !clause.advisory) {
        core.add(lead);
      } else if (
        label === "Years 3 and 4 · Course options" ||
        label === "Elective options" ||
        (label === "Course requirements" &&
          !clause.advisory &&
          (clause.req?.kind === "oneOf" || clause.req?.kind === "chooseCredits"))
      ) {
        // ECE kernel, technical and science/math groups are advisory in the
        // evaluator because students allocate these courses across targets.
        for (const code of clause.courses) options.add(code);
      } else if (
        !clause.advisory &&
        /^(?:Fall: )?(?:(?:at least )?(?:one|two) of:|three courses in:|choose two technical electives|technical electives? \(choose)/i.test(
          clause.text,
        )
      ) {
        for (const code of clause.courses) {
          // Physics expands each choice to "course or permitted substitute".
          if (!clause.text.includes(` or ${code}`)) options.add(code);
        }
      }
    }
  }

  // Read only the leading code of each option row. Footnotes, former codes,
  // sample timetables and Chemical's separate substitutes table are excluded.
  for (const { before, label, rows } of tables) {
    let inList =
      /^(?:technical|ECE|group [AB]) electives$/i.test(label) ||
      /^electives [-–] (?:fall|winter) term$/i.test(label) ||
      /^(?:thesis electives|.+ theme) [-–] year [34]$/i.test(label) ||
      (label === "Course Code" && /pre-approved technical electives$/i.test(before)) ||
      (program.id === "AEESCBASEJ" && /^(Fall|Winter) Session [-–] Year 4$/i.test(label)) ||
      (program.id === "AEESCBASET" && /^(Fall|Winter) Session$/i.test(label));
    for (const { name, code } of rows) {
      if (
        /^(?:and one of|stream courses \(two of\)|(?:choose from this list of )?technical electives(?: \(see note\))?):$/i.test(
          name,
        )
      ) {
        inList = true;
      } else if (/^(?:core required|complementary studies)/i.test(name)) {
        inList = false;
      } else if (inList && code) {
        options.add(code);
      }
    }
  }
  const former = tables.flatMap(({ rows }) => rows.flatMap((row) => row.former));
  for (const code of [...core, ...former]) options.delete(code);
  return options;
}
