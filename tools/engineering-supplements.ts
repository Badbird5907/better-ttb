import { plain } from "../packages/shared/src/engineering-tables";
import type { DegreeProgram } from "../packages/shared/src/programs";

const registration = "https://undergrad.engineering.utoronto.ca/academics-registration/";
export const indexUrl = registration + "engineering-minors-certificates/";
export const electivesUrl = registration + "electives/";
export const sections = {
  minor: "https://engineering.calendar.utoronto.ca/section/Engineering-Minors",
  certificate: "https://engineering.calendar.utoronto.ca/section/Certificate-Programs",
};

// These apply across programs but are absent from individual JSON:API nodes.
export function sectionPolicy(type: keyof typeof sections, html: string) {
  const body = plain(html.split("Students wishing to pursue an Engineering " + type)[1]?.split("</ol>")[0] ?? "");
  const transfer = body.match(/No more than (\d+\.\d+) credits .*? from transfer credits/);
  const project = body.match(/In some .*? where indicated, .*?requires approval from the Cross-Disciplinary Programs Office\./)?.[0];
  const approval = body.match(/Students must secure approval from their home department .*?\./)?.[0];
  if (!transfer || !project || !approval ||
      !body.includes("one (half-year) course can also be a core course") ||
      !body.includes("No course that is counted for degree credit can be counted towards more than one minor or certificate"))
    throw new Error("Review general calendar rules for " + type);
  return { url: sections[type], coreCredits: 0.5, transferCredits: Number(transfer[1]), project, approval };
}

// Minors and JEDI have no program code in their heading. The calendar owns
// the IDs, even when the Faculty page prints a different one (Cybersecurity).
export const paths: Record<string, string> = {
  AEMINADVM: "advanced-manufacturing-minor",
  AEMINAIEN: "artificial-intelligence-engineering-minor",
  AEMINBIO: "bioengineering-minor",
  AEMINBUS: "engineering-business-minor",
  AEMINENV: "environmental-engineering-minor",
  AEMINGLOB: "global-leadership-minor",
  AEMINMUSP: "music-performance-minor",
  AEMINNANO: "nanoengineering-minor",
  AEMINRAM: "robotics-mechatronics-minor",
  AEMINENR: "sustainable-energy-minor",
  AECERAIEN: "artificial-intelligence-engineering-certificate",
  AECERCOM: "communication-certificate",
  AECERCYSE: "cybersecurity-certificate",
  AECEREVD: "electric-vehicle-design-certificate",
  AECERBUS: "engineering-business-certificate",
  AECERLEAD: "engineering-leadership-certificate",
  AECERENTR: "entrepreneurship-innovation-and-small-business-certificate",
  AECERFORE: "forensic-engineering-certificate",
  AECERGLOB: "global-engineering-certificate",
  AECERJEDI: "justice-equity-diversity-and-inclusion-in-engineering-certificate",
  AECERMINR: "mineral-resources-certificate",
  AECERMUST: "music-technology-certificate",
  AECERNMN: "neuromodulation-certificate",
  AECERNUC: "nuclear-engineering-certificate",
  AECERPHEN: "public-health-engineering-certificate",
  AECERPPGE: "public-policy-engineering-certificate",
  AECERRRE: "renewable-resources-engineering-certificate",
};

function lines(html: string) {
  return html
    .replace(/<(table|script|style)\b[^>]*>.*?<\/\1>/gis, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .split(/<\/?(?:br|li|div|p|h\d)\b[^>]*>/gi)
    .map(plain)
    .filter(Boolean);
}

export function parseOverview(html: string, electives: string) {
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!);
  const pages = new Set(links.filter((link) => link.startsWith(indexUrl) && /-(minor|certificate)\/$/.test(link)));
  for (const path of Object.values(paths)) {
    if (!pages.delete(indexUrl + path + "/")) throw new Error("Missing Faculty page: " + path);
  }
  if (pages.size) throw new Error("Unmapped Faculty pages: " + [...pages].join(", "));
  const rows = lines(html);
  function find(pattern: RegExp) {
    const line = rows.find((l) => pattern.test(l));
    if (!line) throw new Error("Review Faculty policy: " + pattern);
    return line;
  }
  find(/minimum of six half-courses/);
  find(/certificate must take three half-courses/);
  find(/Machine Intelligence Major are not eligible for the Artificial Intelligence Engineering Minor or Certificate/);
  if (!plain(electives).includes("HSS electives are a subset of Complementary Studies"))
    throw new Error("Review CS and HSS relationship");
  const academicYear = find(/\d{4}-\d{4} Minor Thesis Approval Form/).match(/\d{4}-\d{4}/)![0];
  return {
    academicYear,
    url: indexUrl,
    electivesUrl,
    sharing: find(/any given course can only count towards two programs/).replace(/^Absolutely! However, please note that any/, "Any"),
    business: find(/not eligible for the Engineering Business Minor/),
  };
}

const unique = (codes: string[]) => [...new Set(codes)];

// Only course rows, not course references in eligibility, examples, former
// numbers, exclusions, or projects that require a particular approved topic.
function candidates(line: string) {
  if (/^(?:Departmental (?:Engineering )?economics course|\(CHE 249|.*? theme: |Additional eligible Bioengineering elective courses:)/i.test(line))
    return (line.match(/[A-Z]{3} ?\d{3}[HY]\d/g) ?? []).map((code) => code.replace(" ", ""));
  // Combined row in Advanced Manufacturing, sharing the final suffix.
  if (/^(?:[A-Z]{3} \d{3}\/)+[A-Z]{3} \d{3} H1/.test(line))
    return line.match(/[A-Z]{3} \d{3}/g)!.map((code) => code.replace(" ", "") + "H1");
  return line.split(/\s+OR\s+/).flatMap((part) => {
    const match = part.match(/^([A-Z]{3}) ?([A-Z]?\d{2,3}[HY]\d)(?:[FSY]|H[FS])?(?=[: */]|$)/);
    if (match) return [match[1]! + match[2]!];
    // Only these two incomplete codes have a matching calendar row.
    const short = part.match(/^(DMU 111H|ECE520H):/);
    return short ? [short[1]!.replace(" ", "") + "1"] : [];
  });
}

type List = { label: string; codes: string[] };
const headings = [
  /^(?:Mandatory|Choose\b|(?:One|Two) of|One public[- ]health|Two other electives|If needed, choose)/i,
  /^(?:Introductory |Advanced |List [AB]|Theme \d|Equity and Justice|Technology and Society|Ethics and Broader)/i,
  /^(?:.*?— (?:choose |one of)|Students in the .*minimum of three|A minimum of three courses from)/i,
];
const conditions = [
  /approval|approved|case-by-case|thesis|capstone design/i,
  /only available|only eligible|restricted|except |exception of|engsci only|not eligible|excluding vocal/i,
  /only receive credit|can only be counted|exclusions|core course|non-FASE/i,
  /at least (?:two|2|one elective|1\.0 FCE)|same department code|requires both|Two courses from one of the following themes/i,
  /minimum GPA|conditional on|Be entering second year|requires a supplementary application/i,
];

// Differences reviewed against the current course calendars. Keep the source
// discrepancy visible without offering an obsolete number or a different course.
const unconfirmed: Record<string, string> = {
  MIE258H1: "The Faculty lists MIE258H1 for economics. It is absent from the current calendar.",
  MIE335H1: "The Faculty lists MIE335H1, which is outside the current calendar.",
  MIE364H1: "The Faculty lists MIE364H1, which is outside the current calendar.",
  CHM325H1: "The Faculty lists CHM325H1, which is outside the current Arts & Science calendar.",
  CHE468H1: "The Faculty lists CHE468H1 for Nuclear Engineering. The calendar uses CHE568H1.",
  AER372H1: "The Faculty lists AER372H1 for Mechanics of Solids and Structures. The calendar uses AER373H1.",
};

// Fail on a partial scrape. These are calendar-only rows, including former
// course numbers and courses missing from the Faculty lists. Keep them in
// the calendar, separate from the Faculty's own lists.
const knownGaps: Record<string, string[]> = {
  AEMINBIO: ["MIE343H1", "PHL281Y1"],
  AEMINENV: ["GGR222H1"],
  AEMINENR: ["JGE347H1", "JGE348H1"],
  AEMINMUSP: ["DMU319H1", "DMU330H1"],
  AEMINNANO: ["MSE543H1", "CHE452H1"],
  AECEREVD: ["MSE443H1"],
  AECERFORE: ["AER373H1"],
  AECERGLOB: ["ANT204Y1", "UNI268H1"],
  AECERMUST: ["DMU319H1", "DMU330H1"],
  AECERNUC: ["CHE568H1"],
};

export function parseCredential(program: DegreeProgram, html: string, academicYear: string) {
  const { id, completion } = program;
  const clauses = completion?.sections[0]?.clauses;
  if (!paths[id] || !clauses || !completion?.totalCredits) throw new Error("Missing calendar requirements: " + id);
  const rows = lines(html.slice(html.indexOf("<h1")));
  const start = rows.indexOf("Requirements");
  const end = rows.indexOf("Minors & Certificates", start);
  const printed = rows[0]?.match(/AE(?:MIN|CER)[A-Z]+/)?.[0];
  if (start < 1 || end < start || !rows[0]?.toLowerCase().includes(program.type) ||
      (printed && printed !== id && !(id === "AECERCYSE" && printed === "AECERCYSC")))
    throw new Error("Review Faculty page: " + id);

  const stated = id === "AEMINGLOB" ? /completion of (\d+\.\d+) credits/ : /minimum total of (\d+\.\d+) FCE/;
  const credits = Number(rows.slice(start, end).join(" ").match(stated)?.[1] ?? (program.type === "minor" ? 3 : 1.5));
  if (credits !== completion.totalCredits) throw new Error("Review Faculty credit total: " + id);

  const notes: string[] = [];
  if (printed && printed !== id) notes.push(`The Faculty page says ${printed}. The calendar uses ${id}. Confirm the code before enrolling.`);
  // Only interpret typography if the page explicitly defines it. The
  // calendar and Faculty annotate different subsets of restricted options.
  const restricted = completion.sections.slice(1).flatMap((s) => s.clauses)
    .filter((c) => /Restricted to Engineering Science students:|may be only used towards the Minor by Engineering Science/.test(c.text))
    .flatMap((c) => c.text.match(/[A-Z]{3}\d{3}[HY]\d/g) ?? []);
  if (rows.some((line) => line.includes("courses in italics are Engineering Science courses"))) {
    const italic = [...html.matchAll(/<(i|em)\b[^>]*>(.*?)<\/\1>/gis)].flatMap((m) => candidates(plain(m[2]!)));
    if (!italic.length) throw new Error("Missing restricted courses: " + id);
    restricted.push(...italic);
  }
  const lists: List[] = [];
  const cs: string[] = [];
  const hss: string[] = [];
  let list: List = { label: "Required", codes: [] };
  let skipMusic = false;
  for (const [i, line] of rows.slice(0, end).entries()) {
    if (i > start && /^Note for electives:.*MUS courses/.test(line)) {
      skipMusic = !line.includes(academicYear);
      if (!skipMusic) list = { label: academicYear + " MUS electives", codes: [] };
      continue;
    }
    if (i > start && headings.some((pattern) => pattern.test(line))) list = { label: line, codes: [] };
    if (i > start && /^Departmental (?:Engineering )?economics course/i.test(line))
      list = { label: "Departmental economics (one course)", codes: [] };
    const codes = i > start && !skipMusic ? candidates(line) : [];
    if (codes.length) {
      if (list.label.startsWith("Departmental") && list.codes.length)
        list = { label: "Required", codes: [] };
      if (id === "AECERPPGE") list = { label: codes.length > 1 ? "One of" : "Required", codes: [] };
      if (!list.codes.length) lists.push(list);
      list.codes.push(...codes);
      // A designation belongs only to the course beside it, not a second
      // option on the same line (e.g. MUN202H1 OR MUN220H1).
      const first = line.split(/\s+OR\s+/)[0]!;
      if (/\((?:0\.5 FCE, )?HSS(?: elective)?\)/i.test(first) || /^List B .*HSS/.test(list.label))
        hss.push(codes[0]!);
      if (/\((?:0\.5 FCE, )?CS(?: elective)?\)/i.test(first)) cs.push(codes[0]!);
    }
    if (/only available to Engineering Science|EngSci only/i.test(line)) restricted.push(...codes);
    const restriction = line.match(/(BME\d{3}(?:H1)?) is (?:only available|restricted).*Engineering Science/);
    if (restriction) {
      restricted.push(restriction[1]!.length === 6 ? restriction[1] + "H1" : restriction[1]!);
      continue;
    }
    if (!codes.length && conditions.some((pattern) => pattern.test(line))) {
      const note = line
        .replace(/^.*?Note: students may only receive credit/i, "Students may only receive credit")
        .replace(/^[a-c]\. |^#+ |^\*+ /, "")
        .replace("Director.c. ", "Director. ")
        .replace(/^.*courses in italics are Engineering Science courses for Engineering Science students only; /, "")
        .replace(/; courses requiring special approval/, ". Courses requiring special approval")
        .replace(/home department\)\.$/, "home department.");
      // The AI minor page calls itself a certificate in this sentence.
      // Its exclusion is independently confirmed in the Faculty FAQ.
      notes.push(id === "AEMINAIEN" ? note.replace("in this certificate.", "in this minor.") : note);
    }
  }

  if (id === "AEMINBUS" && !rows.includes("All Engineering undergraduates may enrol."))
    throw new Error("Recheck Business eligibility against the FAQ");
  if (id === "AECERMUST" && clauses.some((c) => c.credits === 0 && c.courses.includes("DMU111H1")) &&
      rows.some((line) => line.includes("Each course listed has a course weight of 0.5")))
    notes.push("The Faculty lists DMU111H1 at 0.5 FCE. The calendar prints 0.00. Confirm the weight with the program.");
  const calendar = new Set(clauses.flatMap((c) => c.courses));
  const listed = new Set(lists.flatMap((l) => l.codes));
  const required = clauses.flatMap((c) => c.req?.kind === "course" ? [c.req.code] : []);
  const engineeringScienceOnly = unique(restricted.filter((code) => listed.has(code)));
  if (engineeringScienceOnly.length)
    notes.push("Restricted to Engineering Science students: " + engineeringScienceOnly.join(", "));
  if (id === "AEMINENV") {
    const intro = lists.find((l) => l.label.startsWith("Introductory"));
    const core = clauses[1]!.courses.filter((code) => intro?.codes.includes(code) && !clauses[2]!.courses.includes(code));
    if (core.length)
      notes.push(`The Faculty also lists ${core.join(", ")} as introductory electives. The calendar only names them in the second core choice. Confirm any additional use.`);
  }
  const pageOnly = [...listed].filter((code) => !calendar.has(code));
  const calendarOnly = [...calendar].filter((code) => !listed.has(code));
  if (!listed.size || required.some((code) => !listed.has(code)))
    throw new Error("Missing required courses: " + id);
  const missing = calendarOnly.filter((code) => !knownGaps[id]?.includes(code));
  if (missing.length) throw new Error(`Review missing Faculty rows for ${id}: ${missing.join(", ")}`);
  const review = pageOnly.filter((code) => unconfirmed[code]);
  for (const code of review) notes.push(unconfirmed[code]!);
  const additional = pageOnly.filter((code) => !review.includes(code));
  if (id === "AECEREVD" && additional.includes("MSE543H1") && calendarOnly.includes("MSE443H1"))
    notes.push("The calendar lists MSE443H1 for Composite Materials Engineering. The Faculty page and course catalogue use MSE543H1.");
  if (id === "AEMINMUSP" && additional.includes("MUS200H1") && rows.some((line) => /MUS200H1.*Beethoven/.test(line)))
    notes.push("The Faculty page names Beethoven for MUS200H1. Arts & Science lists Music of the World’s Peoples. Confirm the offering.");
  const unexpected = additional.filter((code) =>
    !(id === "AEMINADVM" && code === "MSE455H1") &&
    !(id === "AECEREVD" && code === "MSE543H1") &&
    !(id === "AEMINMUSP" && code !== "MUS214H1" && /^MUS\d{3}H1$/.test(code) &&
      lists.some((l) => l.label === academicYear + " MUS electives" && l.codes.includes(code))));
  if (unexpected.length) throw new Error(`Review new Faculty options for ${id}: ${unexpected.join(", ")}`);
  if (additional.length && id !== "AECEREVD") notes.push(`The Faculty lists ${additional.join(", ")}. Confirm credit with the program because the calendar does not name ${additional.length === 1 ? "this option" : "these options"}.`);
  return {
    url: indexUrl + paths[id] + "/",
    calendarUrl: program.url,
    credits,
    required,
    engineeringScienceOnly,
    lists: lists.map(({ label, codes }) => ({ label, codes: unique(codes.filter((code) => !review.includes(code))) })),
    notes: unique(notes),
    cs: unique(cs.filter((code) => !review.includes(code))),
    hss: unique(hss.filter((code) => !review.includes(code))),
    additional,
    calendarOnly,
    review,
  };
}
