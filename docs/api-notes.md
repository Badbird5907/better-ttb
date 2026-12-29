# API Notes

These notes document reverse-engineered, unofficial APIs used by better-ttb for maintenance purposes.

## TTB access model

The University of Toronto Timetable Builder API is available server-side at `https://api.easi.utoronto.ca/ttb` without auth or cookies, but it is not usable directly from the browser. CORS is locked to `https://ttb.utoronto.ca`; other origins can receive HTTP 200 with an empty body and no CORS headers. better-ttb therefore needs a server proxy for live reads and a scheduled scraper for catalog data.

## Pagination and scraping

`POST /getPageableCourses` has a server-side `pageSize` hard cap of 20. A combined ARTSC and APSC Fall-Winter scrape for `20269`, `20271`, and `20269-20271` is about 4,285 offerings, or 215 page requests. Each run keeps the same division filter across pages.

Engineering elective tags are in `breadths` under `org.code === "APSC"` with `breadthTypes[].kind === "ELECTIVE"`. They apply across teaching faculties. For scheduling, the client groups simultaneous Engineering room bookings and displays one full-year pin for the two unscheduled PEY400Y1 rows. Enrolment predictions and program suggestions remain Arts & Science only.

The [Engineering Calendar program feed](https://engineering.calendar.utoronto.ca/jsonapi/node/programs) is separate from the timetable API. The degree importer reads the curriculum tables in `field_completion_req` and identifies programs by `field_post_code`. Students can keep both faculties’ programs in one workspace.

UTM distribution and UTSC breadth come from `cmCourseInfo` in the timetable, then from the campus's tag in `breadths`. Only completed codes absent from the timetable use the local [UTM](https://utm.calendar.utoronto.ca/jsonapi/node/courses) and [UTSC](https://utsc.calendar.utoronto.ca/jsonapi/node/courses) calendar index. Run `node tools/refresh-campus-credits.mjs` from the repo root to refresh `apps/web/src/lib/degree/campus-categories.json`. The tool follows both feeds’ pagination before replacing the file. The browser makes no calendar requests.

The index groups courses by `field_distribution_requirements` or `field_breadth_requirements`, matching UTSC’s “and” to the timetable’s “&”. UTM’s `field_credit` must agree with the H/Y weight. UTSC has no credit field, so we use H/Y and exclude co-op and the two zero-credit biology projects listed in [SCMAJ0215](https://utsc.calendar.utoronto.ca/major-program-human-biology-science-scmaj0215). Explicit zero credit or “None” earns nothing. Students place courses with multiple categories, missing data or unrecognized labels by hand. A saved choice for a missing course takes precedence over the current calendar category, which may differ from the year the student took it.

The scraper runs in D1-backed chunks:

- Store progress, leases, failures, and timestamps in `scrape_runs`; only one running row is allowed per session set.
- Process at most 25 TTB pages and 45 upstream attempts per invocation, leaving room below Cloudflare's external-subrequest ceiling.
- Resume from cron or `POST /api/admin/scrape`; `reset` abandons the active run and starts from page 1.
- Detect completion when a page returns fewer than 20 courses, or when the known `total` has been consumed.
- Commit each page's course upserts and progress update in one D1 batch transaction.

No rate limit was observed in testing, but bursts should stay modest. Avoid proxying bulk user traffic live when a nightly artifact is enough.

The Cloudflare cron trigger is declared in `alchemy.run.ts` and handled by `apps/web/src/server.ts`. It resumes active work every 10 minutes. The next pass is eligible four hours after the previous successful pass started.

## Catalog publication and deltas

Complete artifacts are gzip-compressed and stored under versioned KV blob keys.
A small manifest points to the active and previous versions so readers can fall
back while KV changes propagate. The legacy uncompressed key remains readable
during rollout. Catalog responses use a weak ETag and accept both weak and
strong `If-None-Match` forms.

Every scraper page updates complete course JSON in D1. `GET
/api/catalog/updates` exposes rows newer than a `(updated_at, id)` cursor in
pages of up to 500. Both the delta feed and catalog publication stop each D1
query at 8 MB of serialized course data. Publication pages by
`(code, section_code, id)` inside a single scrape run and streams the pages into
gzip. Clients use deltas to refresh offerings already in their catalog and
persist the updates in IndexedDB. New offerings appear with a complete snapshot
or preview supplement, so an interrupted scrape cannot add a partial campus.

`POST /api/course/{code}` performs a shared durable refresh. It replaces the
entire course payload—including rooms, times, instructors, section topology,
requisites, notes, enrolment controls, and seat/waitlist state—while preserving
the row's scrape-run ownership. Refreshes have a per-course 30-minute freshness
window. Fresh cached reads bypass the per-IP limiter; only the request that wins
the refresh claim and contacts TTB consumes rate-limit capacity.

## Enrolment history

Each leased page transaction saves one snapshot per course offering and
Toronto day, including unchanged counts. The first observation wins. Only
active primary sections count. The key uses the academic cycle (e.g. `20269`
for fall 2026 and winter 2027, `20265` for summer 2026), course code and
F/S/Y section code. A whole offering is stored together to avoid mixing
different rosters on the same day. Failed or skipped days are never interpolated.

`readEnrolmentPage` in `apps/web/src/server/enrolment-history.ts` returns up to
100 daily totals for one offering. Pass its non-null `nextDay` as the next
`afterDay`. For section-level analysis, filter the `enrolment_history` view by
code, session and section code before reading. The view prefers our snapshots
over archive data for overlapping days. All observation times are Unix seconds.

### Historical import

Download the [Enrollment-Data archive](https://github.com/ICPRplshelp/Enrollment-Data)
over HTTPS, following the maintainer's request to avoid Git. Extract the
tarball and pass the directory containing the session folders. The repository
has no explicit licence. Keep the downloaded files outside the project.

```sh
pnpm enrolment:backfill /path/to/Enrollment-Data-master
# After catalog migrations, with Alchemy credentials for better-ttb-db
pnpm enrolment:backfill /path/to/Enrollment-Data-master --remote --account "$CLOUDFLARE_ACCOUNT_ID" --database "$CATALOG_DB_ID"
```

The default destination is the development catalog at
`apps/web/.wrangler/local-catalog.sqlite`. Remote imports also accept
`--profile`. Replays can add missing days and preserve existing observations.
Each series records the archive's ARTSC waitlist and enrolment deadlines.
Unknown faculty codes are included only when another archive record confirms
the course as ARTSC. The importer skips cancelled lectures, ambiguous log
lengths, pre-creation padding and invalid measurements.

The [archive collector](https://github.com/ICPRplshelp/Enrollment-Data/blob/master/retriever_updater.py)
can combine waitlists and enrolments before the waitlist cutoff. Those values
appear only as `combined_count`. Separate historic capacity and waitlist counts
are unknown. For drop estimates use comparable observations after enrolment
closes, check section changes, and report missing baselines as unavailable.
Net enrolment change cannot identify individual withdrawals.

### Course details

`GET /api/course-history?code=CSC108H1&term=S` returns a list of offerings
and daily totals for one offering, or `null` if no history exists. The default
prefers a matching fall, winter or full-year offering after enrolment closes.
Pass `offering=20259F` to select a specific cycle and term. The server pages
through the selected offering in 100-day batches. The graph distinguishes
archive counts that include the waitlist from enrolled-only counts.

The estimated drop rate is the net decrease divided by the starting count.
The window runs from the day after enrolment ends through the late withdrawal
deadline, or today for an ongoing term. Both endpoints require observations
within seven days. Missing data, changes in lecture roster and net increases
suppress the estimate. Update the ARTSC windows in `server/course-history.ts`
for new cycles.

`GET /api/waitlist-history?code=CSC108H1` returns historical changes in
combined enrolment and waitlist counts. The browser keeps the student's
position local. For Winter 2027 the [ARTSC calendar](https://csb.utoronto.ca/events/?mo=1&yr=2027)
lists January 20 as the final waitlist day and January 24 as the final day
to enrol. Update `lib/waitlist-outlook.ts` and the accompanying UI copy for
future terms.

The comparison aligns earlier winters by days until waitlist closure, using
a starting observation within three days (less near closure) and a final
observation within two days before closure. It excludes the queue purge.
Starting demand must be within 25% of the chosen lecture's current total.
At least three sections across two winters must qualify. The result counts
sections whose net demand fell by at least the entered position. The archive
doesn't record individual promotions, departures or new arrivals, so this
frequency cannot establish the probability of getting a seat.

The UI turns that frequency into a rough rating. High means at least 3 in 4
sections, low means 1 in 4 or fewer, and medium is anything between. These
We chose these cutoffs as a rule of thumb. With three or four sections,
one result moves the share by 25 points or more, so the UI says "Not enough
history" and shows the counts only under "How this works".

## TTB semantics

No results use HTTP 404 with the internal 4404 shape:

```json
{"payload":null,"status":[{"code":4404}]}
```

The search term should be sent in both `courseCodeAndTitleProps.courseCode` and `courseCodeAndTitleProps.courseTitle`, matching the official SPA. `page` is 1-indexed.

Session codes use `{year}{month}`:

- `20269`: Fall 2026
- `20271`: Winter 2027
- `20269-20271`: Fall-Winter 2026-2027 year-long

Future terms should be configured from `GET /reference-data`, not guessed from the calendar alone. Meeting `day` values are `1=Monday` through `7=Sunday`; `millisofday` is milliseconds since midnight.

## Buildings

### Doors

`apps/web/src/data/building-doors.json` holds the doors that OpenStreetMap maps for each building.
Routing from a building's middle leaves by whichever path is nearest, which can be the wrong side:
McLennan to Myhal went around McLennan and took twice as long. Building the walk matrix picks the
quickest pair of starting points with `apps/web/src/lib/walk-doors.ts`, counting the straight-line
walk from the middle to the door. It records the doors in `apps/web/src/data/walk-doors.json`, and
`/api/walk-route` draws the route between them.

`tools/refresh-building-doors.mjs` asks Overpass for building outlines and `entrance=*` nodes and
writes a review artifact to `tools/building-doors.refreshed.json`. It keeps public doors that sit on
the outline around the building's point, and skips emergency exits, garages, loading docks and
private doors. To fix a wrong door, correct it in OpenStreetMap and refresh. `OVERPASS_URL` and
`OVERPASS_USER_AGENT` can be overridden.

### Locations

The primary buildings dataset is vendored rather than loaded from any upstream service at runtime.
The app reads `apps/web/src/data/buildings.json`; its map, generator, walk connector, and
`/api/walk-route` validation all resolve building codes from that file.

Maintenance provenance and resolution order:

- `cobalt-uoft/datasets`, filtered to UTSG buildings.
- TTB meeting `buildingUrl` IDs joined to the Concept3D locations API.
- Reviewed overrides in `tools/building-overrides.json` for known code/source gaps.
- The LSM classroom directory for supplemental building codes, names, and addresses.
- OpenStreetMap Nominatim for new LSM buildings that lack Concept3D IDs.

`tools/refresh-buildings.mjs` writes a review artifact to
`tools/buildings.refreshed.json`; it never changes the app dataset directly. The refresh fails
before publishing the artifact when a geographic code cannot be resolved. Known non-geographic
TTB encodings, currently `ON` + `LINE`, are reported separately and excluded from the geographic
dataset.

LSM is a useful but incomplete source: it lists centrally managed classroom buildings and rooms,
not every UTSG location, and it does not provide coordinates. The refresh only fetches an LSM
building detail page when a new code needs metadata for geocoding.

Nominatim is maintenance-only and is never called by the application. The script:

- sends an identifying `better-ttb-building-refresh` User-Agent;
- uses a Canada-only, UTSG-bounded search;
- accepts only one strong building-name match and fails ambiguous results for review;
- runs requests sequentially with at least 1.1 seconds between cache misses;
- stores responses in `tools/nominatim-cache.json`, retaining positive results and retrying
  negative results only after 30 days; and
- allows the provider base URL to be changed with `NOMINATIM_BASE_URL`.

The public Nominatim service is capacity-constrained. Keep this as a manually invoked, cached
maintenance task and follow the current policy at
`https://operations.osmfoundation.org/policies/nominatim/`. Nominatim/OpenStreetMap data is ODbL
licensed and requires OpenStreetMap attribution.

Maintenance sequence:

1. Run `pnpm buildings:refresh`.
2. Review `tools/buildings.refreshed.json` and the printed resolution report.
3. Copy the reviewed file to `apps/web/src/data/buildings.json`.
4. Run `pnpm buildings:doors`, review the printed changes, and copy
   `tools/building-doors.refreshed.json` to `apps/web/src/data/building-doors.json`.
5. Run `pnpm buildings:matrix`. It takes a few minutes.
6. Review and copy `tools/walk-matrix.json` and `tools/walk-doors.json` to `apps/web/src/data/`.
7. Run tests, typecheck, and build; the data tests require the building and matrix code lists to
   match exactly.

Concept3D's observed public embedded key is `0001085cc708b9cef47080f064612ca5`. Treat it as unofficial and unstable.
