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
  dates remain visible and are omitted from calendar export.
- Search uses explicit Engineering elective tags, excludes zero-credit options
  and respects fractional weights. A conflicting breadth classification, such
  as VIC159H1, needs a manual choice.
- The scraper now rejects a short page before advancing the cursor. An
  interrupted refresh can retry that page without publishing a partial feed.

## Prerequisites and exclusions

Across 3,727 distinct course codes, the planner found 2,873 nonempty prerequisite
and corequisite fields. It could evaluate 1,731 automatically, up from 1,360. This measures whether the parser
could represent the rule. It does not establish eligibility.

ECE334H1 accepts either required pair. DTS402H1 retains its 14-credit minimum
alongside the named alternatives. CRI365H1 requires two of three half courses.
Waivers, some mixed-credit lists and conditional equivalents still need review.
Exclusion extraction found course references in 1,393 of 1,439 fields. An
explanatory note can mention a course without excluding it.

## Program calendars

The [Arts & Science feed](https://artsci.calendar.utoronto.ca/jsonapi/node/programs)
and [Engineering feed](https://engineering.calendar.utoronto.ca/jsonapi/node/programs)
matched all 458 program identities and official aliases.

- **Arts & Science** has 411 entries. The refresh changed 652 of 3,952 clauses
  across 223 programs without shifting checklist positions. Corrections include
  Psychology clusters, English elective lists, credit ranges and Biological
  Physics stream totals. A year or elective subtotal no longer supplies a guessed
  program total. The five shared focuses can be found by 25 parent-specific codes.
- Of 410 entries with completion text, 293 have structure in every required
  clause, 115 have partial structure and two History programs require manual
  checks. Only 52 have no residual prose. The Biological Physics umbrella has
  no completion text. Select the named stream for its requirements.
- **Engineering** has 47 entries and 187 source tables. Named choices, technical
  electives, minor electives and the ECE breadth and depth rules are matched with
  the lists on the same page. In 26 of the 28 minors and certificates, every row
  can be checked this way. Degrees and majors still ask students to confirm
  complementary studies and free electives, approvals, practical hours and
  their Mechanical Engineering cohort. The Music Technology core weights do not
  add up to its stated 1.5 credits, so the unweighted core course makes up the rest.
- The [archived calendars](https://artsci.calendar.utoronto.ca/archived-calendars)
  now include 19 additional shared focus records from 2021–22 through 2025–26.
  All 3,002 existing records were retained. PDF layout, uncoded headings and
  cross-references can still affect interpretation.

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
