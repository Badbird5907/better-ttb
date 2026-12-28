import { ArrowUpRight, Download } from "lucide-react";

const TIMETABLE_URL = "https://acorn.utoronto.ca/sws/#/timetable-and-exams";

export function AcornGuide() {
  return (
    <section className="grid min-w-0 content-start gap-3">
      <h3 className="font-semibold">1. Export your timetable</h3>
      <p className="text-sm text-muted-foreground">
        In ACORN, open <strong className="font-medium text-foreground">Timetable &amp; Exams</strong> and
        select <strong className="font-medium text-foreground">Download Calendar Export</strong>.
      </p>
      <a
        href={TIMETABLE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="group grid gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        {/* A diagram of the relevant ACORN controls, without any account data. */}
        <div aria-hidden="true" className="overflow-hidden rounded-lg bg-[#e6e6e6] font-sans text-[#333] outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10">
          <div className="flex items-center gap-5 bg-[#043969] px-2.5 py-1.5 text-xs font-bold text-white">
            <img src="/uoft-logo.svg" alt="" width="65" height="24" className="h-6 w-auto" />
            ACORN
          </div>
          <div className="flex">
            <div className="w-[24%] min-w-[76px] shrink-0 bg-[#333] py-3 text-[9px] text-white">
              <div className="bg-[#287f90] px-2 py-1.5 font-bold tracking-wide">ACADEMICS</div>
              <div className="my-3 ml-2 h-1 w-2/3 rounded bg-white/25" />
              <div className="ml-1.5 border-l-2 border-[#48b4c3] px-1 font-semibold">Timetable &amp; Exams</div>
              <div className="mt-3 ml-2 h-1 w-1/2 rounded bg-white/25" />
            </div>
            <div className="min-w-0 flex-1 p-2 sm:p-3">
              <div className="mb-2 text-sm font-bold text-[#277e90]">Timetable &amp; Exams</div>
              <div className="bg-white px-3 pt-2.5 pb-4">
                <p className="text-xs font-bold">Export a Calendar of Your Courses</p>
                <div className="mt-2 h-1 rounded bg-black/15" />
                <div className="mt-1 mb-4 h-1 w-3/4 rounded bg-black/15" />
                <span className="inline-flex items-center gap-1 rounded bg-[#002a5c] px-2 py-1.5 text-[11px] font-medium text-white outline-2 outline-offset-4 outline-dotted outline-[#00788c] group-hover:bg-[#06457d]">
                  <Download className="size-3.5 shrink-0" /> Download Calendar Export
                </span>
              </div>
            </div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-sm font-medium underline-offset-4 group-hover:underline">
          Open ACORN <ArrowUpRight aria-hidden className="size-4" />
          <span className="sr-only">Timetable &amp; Exams in a new tab</span>
        </span>
      </a>
    </section>
  );
}
