export function plain(html: string) {
  return html
    .replace(/<\/?(?:br|p|li|h\d|tr|td|th)\b[^>]*>/gi, " ")
    .replace(/<[^>]+>|[\u200b\ufeff]/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface Row {
  name: string;
  code: string | undefined;
  /** Codes the course had before, from "CDN268H1 (formerly UNI268H1)". */
  former: string[];
  session?: string;
  engineering?: boolean;
  credits: number | null;
}

export interface Table {
  before: string;
  label: string;
  rows: Row[];
}

/** Six-column curriculum and elective tables from the Engineering calendar. */
export function parseEngineeringTables(html: string) {
  const tables: Table[] = [];
  let start = 0;
  for (const table of html.matchAll(/<table\b[^>]*>(.*?)<\/table>/gis)) {
    const cells = [...table[0].matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gis)].map((row) =>
      [...row[0].matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/gis)].map((cell) => cell[0]),
    );
    const label = plain(cells.shift()?.[0] ?? "");
    const rows = cells
      .map((raw) => {
        const cells = raw.map(plain);
        const name = cells[0] ?? "";
        const weight = cells[5] ?? "";
        const code = name.match(/^\*?\s*([A-Z]{3,4}\d{2,3}[HY]\d)/)?.[1];
        // A shortened former number in the same row inherits the listed suffix.
        const former = [...name.matchAll(/formerly ([A-Z]{3,4}\d{2,3})([HY]\d)?\b/gi)]
          .map((m) => m[1]! + (m[2] ?? code?.slice(-2) ?? ""))
          .filter((name) => /[HY]\d$/.test(name));
        return {
          name,
          code,
          former,
          session: cells[1] ?? "",
          engineering: !!code && raw[0]!.toUpperCase().includes(`HREF="/COURSE/${code}"`),
          credits: /^\d+(?:\.\d+)?$/.test(weight) ? Number(weight) : null,
        };
      })
      .filter((row) => row.name);
    tables.push({ before: plain(html.slice(start, table.index)), label, rows });
    start = table.index + table[0].length;
  }
  return tables;
}
