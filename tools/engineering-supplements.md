# Engineering credential data

Run `pnpm programs:engineering:supplements --audit` from the root with Node 24.
Omit `--audit` to skip the individual Timetable Builder lookups. Both modes read
the existing Engineering calendar and write only the supplement. Run the
calendar refresh separately when changing calendar years. Check the reported
differences and run
`pnpm --filter @better-ttb/web exec vitest run src/lib/degree/engineering-supplements.test.ts`.

## Scope and sources

The [Faculty index and FAQ](https://undergrad.engineering.utoronto.ca/academics-registration/engineering-minors-certificates/)
link to 10 Engineering minors and 17 certificates in 2026–27. The closed
Biomedical Engineering minor remains calendar-only. The Arts & Science minors
link is a separate faculty. Each entry keeps the individual Faculty URL and
the calendar URL. The [minor](https://engineering.calendar.utoronto.ca/section/Engineering-Minors)
and [certificate](https://engineering.calendar.utoronto.ca/section/Certificate-Programs)
section introductions supply the general core overlap, transfer credit,
project and home department approval rules omitted from individual records.

The calendar controls program IDs, required courses, automatic credit, weights,
and choice constraints. Faculty lists preserve their order and headings,
including grouped themes, introductory and advanced options, and lists A and B.
They are for discovery. Conditions and approvals still need review. A course
appearing in multiple groups cannot be used twice within a credential.
The FAQ allows a degree course to count toward one credential, and an Extra
course toward two, subject to program-specific exclusions.

## December 2026 reconciliation

- The [Business minor](https://undergrad.engineering.utoronto.ca/academics-registration/engineering-minors-certificates/engineering-business-minor/)
  agrees on the five current departmental economics choices, three required JRE
  courses and 25 designated electives. MIE258H1 appears only on Faculty pages.
  The FAQ excludes Mathematics, Statistics & Finance majors despite the general
  eligibility statement on the minor page.
- `additional` records nine Faculty choices absent by code from calendar clauses.
  Advanced Manufacturing lists [MSE455H1](https://engineering.calendar.utoronto.ca/course/mse455h1).
  Electric Vehicle Design lists [MSE543H1](https://engineering.calendar.utoronto.ca/course/mse543h1)
  where the program calendar prints MSE443H1. Music Performance names seven
  current MUS offerings under the open cultural/historical rule. Its MUS200H1
  title differs from [Arts & Science](https://artsci.calendar.utoronto.ca/course/mus200h1).
  The older Music Technology list, MUS214H1 exclusion and examples of projects
  requiring individual approval do not supply picker options.
- `calendarOnly` retains differences including former numbers. `review` records
  obsolete numbers and conflicting titles without offering the disputed codes.
  Forensic Engineering names AER372H1 for [AER373H1](https://engineering.calendar.utoronto.ca/course/aer373h1),
  and Nuclear Engineering names CHE468H1 for [CHE568H1](https://engineering.calendar.utoronto.ca/course/che568h1).
  The Cybersecurity heading reads AECERCYSC while the calendar uses AECERCYSE.
  Environmental Engineering repeats its second core choice as introductory
  electives. The calendar keeps those four courses in the core choice only.
- [Faculty elective guidance](https://undergrad.engineering.utoronto.ca/academics-registration/electives/)
  confirms that HSS is a subset of CS. The [combined approval report](https://portal.engineering.utoronto.ca/sites/hss/hss-approved-list.html)
  was offline for the holiday closure through January 5, 2027. This supplement
  covers explicit labels on the credential pages only. It adds no inferred NSC
  tags, technical approvals or subject-wide rules. Of 58 labelled CS courses
  (36 HSS), 46 had current timetable offerings with every expected tag and 12
  had no offering. Of the 46, four (PMU299Y1, TMU130H1, TMU131H1 and HMU111H1)
  are Music offerings outside the four divisions imported by the planner.
  The finder reports listed courses absent from the catalogue and links to
  the Faculty page. Timetable Builder additionally tagged GGR251H1 and
  GGR252H1 as HSS. Keep timetable tags and check current offerings independently.
