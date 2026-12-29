# Catalog audit for 2026–27

The audit compared both timetable feeds and program calendars with the data used
by Better TTB. The counts below describe one snapshot. Course availability,
enrolment and later calendar revisions can change.

## Course inventory and scheduling

The [timetable](https://ttb.utoronto.ca/) supplied 3,779 Arts & Science and 506
Engineering offerings. All 4,285 source IDs were accounted for. The planner shows
4,284 entries because it combines the two sessions of PEY400Y1. Multiple rooms for
the same time slot are retained together.

- The generator now checks the actual session of each full-year meeting. This
  cleared 802 false conflicts in the comparison. Explicit locks are preserved
  while automatic generation skips closed sections.
- Missing times are marked TBA unless the source specifies asynchronous delivery.
  The audit found 612 untimed sections that had been treated as asynchronous.
  The UI identifies 326 alternating-week sections. Nine meetings with manual
  dates remain visible and are omitted from calendar export. The CHM136H1
  make-up lab has a date but no confirmed time. Export omits the cancelled
  Friday meeting and flags the make-up date for the student.
- Search uses explicit Engineering elective tags, excludes zero-credit options
  and respects fractional weights. A conflicting breadth classification, such
  as VIC159H1, needs a manual choice.
- The scraper now rejects a short page before advancing the cursor. An
  interrupted refresh can retry that page without publishing a partial feed.

## Prerequisites and exclusions

The offline audit evaluated all 4,285 Arts & Science and Engineering offerings.
It kept the rules for each section separate, even when the course code matched.
The source was unavailable for 34 offerings. Those checks need review.

| Requirement | Full parse | Partial parse | Unsupported | None listed | Missing source |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prerequisite | 2,328 | 574 | 215 | 1,134 | 34 |
| Corequisite | 191 | 17 | 2 | 4,041 | 34 |
| Recommended preparation | 655 | 71 | 81 | 3,444 | 34 |

A full parse measures how much of the wording the parser can represent.
A student's faculty, completed courses, marks and planned terms can still
change the result. For example, ESC180H1 alone satisfies the Engineering
route to CSC309H1. A student in Arts & Science needs the ordinary route,
and a student who hasn't selected a faculty sees a request to check it.
The audit checked 22 example histories against fixed wording and repeated
them on seven matching offerings, for 28 checks of the actual snapshot.

ECE334H1 accepts either required pair. DTS402H1 retains its 14-credit minimum
alongside the named alternatives. CRI365H1 requires two of three half courses.
Waivers, some mixed-credit lists and conditional equivalents still need review.
Exclusions depend on the selected offering and sometimes on course order.
An explanatory note can mention a course without excluding it.

### Repeat the course requirement audit offline

From the repository root with the workspace dependencies installed, supply a
local JSON array of timetable `Course` records or an object containing `courses`.
Use the original offerings, including their IDs, section codes and
`cmCourseInfo`. Keep the catalogue and reports outside the repository. No
network, account or student records are needed.

```sh
pnpm audit:requisites /tmp/courses.json --output /tmp/before.json
pnpm audit:requisites /tmp/courses.json --previous /tmp/before.json --output /tmp/after.json
pnpm --filter @better-ttb/web exec vitest run src/lib/requisites/catalog-audit.test.ts
```

With `--output`, the terminal shows the summary and any changes. Omit it for
the full JSON on standard output. The report uses `code:sectionCode:id` to
distinguish offerings, including separate sessions of a full-year course.
Duplicate keys are rejected. An ID change appears as a removal and an addition.

- `summary.fields` counts prerequisites, corequisites and recommended preparation
  separately. `missing` means the calendar source was unavailable. `noneListed`
  means the source was available and the parser found no rule. Other fields
  are `full`, `partial` or `unsupported` (parser confidence `none`).
- `commonPatterns` lists up to 20 frequent fragments from partial or unsupported
  fields, counting a phrase once per field and replacing course codes with
  `<course>`. Use the example key to inspect the parse. `bindingNotes` and
  `facultyWording` flag wording for review, even on full parses. They can miss
  conditions or flag advice. Compare them with `facultyBranches`, which records
  where the parser actually applied faculty restrictions.
- `offerings` includes the parsed trees and eligibility results. Each offering
  gets a synthetic empty, complete history with unknown faculty. Courses in
  the [fixture](../apps/web/src/lib/requisites/__fixtures__/eligibility-cases.ts)
  also get their named profiles. `changes` lists additions, removals, changed
  wording by SHA-256, changed parses and changed results including reasons and
  options. Use the same input twice to isolate code changes.
- `regression` runs the fixture independently on fixed 2026–27 wording, even
  when a course is absent from the input. It compares actual eligibility
  statuses with hand-written expectations. A mismatch writes the report and
  exits with status 1. Catalogue differences alone do not fail the command.
  Neither parse coverage nor passing examples establish eligibility to enrol.

**Backlog** — Future AI proposals would need human review and would expire
when calendar wording changes.

## Program calendars

The [Arts & Science feed](https://artsci.calendar.utoronto.ca/jsonapi/node/programs)
and [Engineering feed](https://engineering.calendar.utoronto.ca/jsonapi/node/programs)
matched all 458 program identities and official aliases.

- **Arts & Science** has 411 entries, 410 with completion text. For the
  Biological Physics umbrella, select the named stream. The five shared
  focuses can be found by 25 parent-specific codes. A subject prefix alone
  does not establish transfer credit. Named cross-campus options still count.
- **Engineering** has 47 entries and 187 source tables. The planner uses named
  lists, Engineering elective tags, and ECE breadth and depth rules where
  available. Check approvals, practical hours and cohort rules against the
  calendar. The Music Technology core weights do not add up to the stated
  1.5 credits, so the unweighted core course makes up the rest.
- Of the 623 original Engineering checklist entries, 599 retained their saved
  keys and wording. Eight became advisory and 16 no longer matched an
  active rule. Check the current wording before confirming replacements. In Arts
  & Science, if manual checks leave a shortfall against a published total, the
  planner asks for a separate confirmation after all other rules are met.
- The [archived calendars](https://artsci.calendar.utoronto.ca/archived-calendars)
  now include 19 additional shared focus records from 2021–22 through 2025–26.
  The audit checked all 3,021 entries against the previous parser. Every
  original row kept its wording and position. New checks appear at the end.
  PDF layout, uncoded headings and cross-references can still affect interpretation.

## Planning checks

Across 53 Engineering program and year combinations, 47 produced at least one
unambiguous course and six required manual choices throughout. The curriculum
starter leaves sections on Auto. It does not infer an assigned timetable.

The import check selected one compatible combination for each of 3,606
offerings. All 4,840 pasted section selections matched. All 4,810 selections
with exported events matched after calendar re-import. The other 30 had no
exported event. These checks used generated schedules and example calendar
formats. A private ACORN export was unavailable. Review the proposed matches
before saving, especially for a different academic year.

Run `pnpm typecheck`, `pnpm test` and `pnpm build` for the regression suite and
build checks. The [calendar refresh instructions](../README.md#degree-program-calendars)
cover regenerating source data. Snapshot counts are separate from the offline
test suite.
