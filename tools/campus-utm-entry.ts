export function plain(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&#8203;|\u200b/g, "")
    .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

interface Condition {
  label: string;
  year: number;
  basis: "program" | "admission" | "start";
  total?: string;
}

function entryCondition(html: string, later: boolean): Condition | undefined {
  const text = plain(html).replace(/\s*:\s*$/, "").replace(/\s+\)/g, ")");
  const date = text.match(/\b(20\d\d)[-/](\d\d(?:\d\d)?)\b/);
  if (!date) return;
  const year = Number(date[1]);
  const end = String(year + 1);
  if (date[2] !== end && date[2] !== end.slice(-2)) return;
  const session = year + "-" + end.slice(-2);
  const heading = text.replace(date[0], session);

  const program = later ? "(and beyond)" : "(and earlier)";
  if (heading === `For students entering the program in ${session} ${program}`) {
    const label = later ? `entering ${session} or later` : `entered ${session} or earlier`;
    return { basis: "program", label, year };
  }
  if (!later && heading === `For students admitted to UTM in the Fall/Winter ${session} session (or earlier)`) {
    return { basis: "admission", label: `admitted to UTM in Fall/Winter ${session} or earlier`, year };
  }
  if (later && heading === `For students admitted to UTM in the Year 1 Computer Science (CMP1) admission category after Fall/Winter ${session}`) {
    return { basis: "admission", label: `admitted to UTM in CMP1 after Fall/Winter ${session}`, year: year + 1 };
  }
  const start = later ? "are starting" : "started";
  const enroll = later ? "enroll" : "enrolled";
  const onward = later ? " or later" : "";
  const total = heading.match(/, (\d+(?:\.\d+)? credits are required)$/)?.[1];
  const post = `Fall ${end}${onward}`;
  if (total && heading === `For students who ${start} at UTM in ${session}${onward} and ${enroll} in the Specialist Subject POSt with a start date of ${post}, ${total}`) {
    const label = later
      ? `starting at UTM in ${session} or later, POSt starting ${post}`
      : `started at UTM in ${session}, POSt started ${post}`;
    return { basis: "start", label, year, total };
  }
}

export interface UtmEntry {
  suffix: string;
  condition: string;
  other: string;
  html: string;
  source: string;
}

// Both sets follow the same layout, from one inline First Year paragraph
// to a complete sequence of year headings and lists. Everything after the
// matching last block (upper years, restrictions, notes) applies to both.
function sharedTail(earlier: string, later: string): string | undefined {
  const blocks = /<(ol|ul|p)\b[^>]*>[\s\S]*?<\/\1>/gi;
  const first = [...earlier.matchAll(blocks)];
  const second = [...later.matchAll(blocks)];
  if (!first.length || plain(earlier.replace(blocks, ""))) return;
  for (const [index, block] of first.entries()) {
    const peer = second[index];
    if (!peer || peer[1] !== block[1]) return;
    if (block[1] === "p" && plain(block[0]).split(":")[0] !== plain(peer[0]).split(":")[0]) return;
  }
  const last = second[first.length - 1]!;
  return later.slice(last.index! + last[0].length);
}

/** Undefined for an ordinary page, null for a page that needs review. */
export function utmEntries(raw: string): UtmEntry[] | null | undefined {
  const headings = [...raw.matchAll(/<(p|h[1-6])\b[^>]*>[\s\S]*?<\/\1>/gi)]
    .filter(([html]) => /^(?:For students\b|(?!\d+\.)[^.]*\b20\d\d[-/]\d{2,4}\b)/i.test(plain(html)));
  if (!headings.length) return;
  const [older, newer] = headings;
  if (headings.length !== 2 || !older || !newer) return null;
  const early = entryCondition(older[0], false);
  const late = entryCondition(newer[0], true);
  if (!early || !late || early.basis !== late.basis || early.year + 1 !== late.year) return null;

  const prefix = raw.slice(0, older.index);
  const before = raw.slice(older.index! + older[0].length, newer.index);
  const after = raw.slice(newer.index! + newer[0].length);
  const tail = sharedTail(before, after);
  if (tail === undefined) return null;

  function entry(own: Condition, other: Condition, heading: string, body: string, suffix: string): UtmEntry {
    const summary = own.total ? `<p>${own.total}.</p>` : "";
    return {
      condition: own.label, other: other.label, suffix,
      html: prefix + summary + body,
      source: prefix + heading + body,
    };
  }
  // A calendar @year would collapse both ids to the same saved program.
  return [
    entry(early, late, older[0], before + tail, ""),
    entry(late, early, newer[0], after, "-ENTRY" + late.year),
  ];
}
