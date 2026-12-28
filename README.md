# better-ttb

UofT timetable builder monorepo.

A keyboard-friendly timetable builder for Arts & Science and Engineering at
the University of Toronto (St. George), running on Cloudflare Workers.

## Features

- On your first visit, choose a faculty, search for a program and decide how
  to build your timetable. Use **Back** to revise a choice. **Submit**
  sets your home faculty and adds the program to **Degree**. The **×** skips
  setup. The wizard stays closed on future visits in this browser. To run it
  again, choose **More → Reopen setup wizard**.
- **Import from ACORN** works during setup and from the plan menu for both
  faculties. Open [Timetable & Exams](https://acorn.utoronto.ca/sws/#/timetable-and-exams)
  in ACORN and select **Download Calendar Export**. Choose or drop the saved
  `.ics` file into Better TTB, or paste lines such as `ECE244H1 F LEC0101 PRA0101`. Review the
  matches and warnings before creating a separate plan. The file stays local.
  Generate preserves the selected sections and fills in Auto choices.
- **Start from curriculum** lets Engineering students pick a program and year.
  Review required courses and choose any substitutes, streams or electives
  yourself. Both starting options are also available during setup.
- A fall/winter switch in the header sets the term for every page and is
  remembered between visits.
- **Builder** (`/`) — searchable course catalog with rich filters, a course
  detail sheet, and per-plan course pinning with section selection and conflict
  detection. Choose Arts & Science or Engineering under **More → Faculty**.
  Use the faculty dropdown beside the result count to browse the other
  faculty, or type to search both.
  Engineering students can filter electives from either faculty by CS, HSS or NSC.
- **Schedule → Fits my schedule** checks a complete combination of sections against the
  sections you've chosen. Select your assigned ACORN sections first. Auto choices
  remain flexible. Check enrolment restrictions and program eligibility separately.
- **Timetable** (`/timetable`) — week grid for the chosen term and a schedule generator
  with a rule editor, candidate gallery, and preview/apply. In Engineering,
  **Find electives** previews compatible combinations from both faculties.
  **Add as new variation** keeps the original schedule intact.
- **Map** (`/map`) — Leaflet campus map with day-by-day walking routes and tight
  transfer warnings.
- **Degree Planner** (`/degree`) — switch faculties to see each set of saved programs.
  The timetable and completed courses are shared. Arts & Science programs support
  individual calendar years. Engineering uses the current calendar with
  checklists for degrees, Engineering Science majors, minors and certificates.
- **Shared plans** (`/p/$id`) — read-only view of a shared plan.
- Share links, plan files (JSON), and calendar (ICS) export from the header.
- Optional accounts that sync plans, completed courses and programs between
  devices. Signed out, everything stays in the browser.
- Light / dark / system theme with no-flash startup.

## Developer tools

Press **↑ ↑ ↓ ↓ ← → ← →** or add `?devtools=1` to any page URL to reveal
the wrench in the lower right for this tab. Use `&devtools=1` if the URL already
has a query string. The shortcut works while course search has focus. Choose
**Hide wrench** to hide it again after leaving Demo Mode.

**Demo Mode** reloads the tab with sample plans, courses, grades and programs.
It uses a simulated timetable catalog, the public program calendars and campus
map, and separate tab storage. Account sync and link sharing are disabled.
Turn it off to return to your own plans. You can resume the demo in the same
tab, reset its sample data, or start with an empty demo to test onboarding.

## Setup

This repo uses pnpm (pinned via the `packageManager` field). If pnpm isn't on
your PATH, run `corepack enable` once — modern Node ships with Corepack.

```sh
pnpm install
```

## Commands

```sh
pnpm dev
pnpm typecheck
pnpm test
pnpm build
pnpm alchemy
```

`apps/web` is a TanStack Start app targeting Cloudflare Workers through Alchemy. The build script uses plain `vite build`; Alchemy resource deployment is handled by `pnpm alchemy`.

The Alchemy Vite plugin requires Alchemy's generated `.alchemy/local/wrangler.jsonc`. Standalone `pnpm build` skips that plugin; `pnpm alchemy` enables it through Alchemy's build environment.

## Deploy

Deployment provisions the Worker, D1 database, and KV namespace via Alchemy.

One-time setup: `pnpm exec alchemy configure` (select Cloudflare, OAuth login), then
create a root `.env` (gitignored) with:

```
ADMIN_TOKEN=<secret>        # guards the scrape endpoint
ALCHEMY_PASSWORD=<secret>   # encrypts secrets in Alchemy state — keep stable across deploys
```

Then:

```sh
set -a && source .env && set +a && pnpm run deploy
```

(Use `pnpm run deploy`, not `pnpm deploy` — the latter is pnpm's built-in
deploy command, not this script.)

Note: deploy must go through the `alchemy` CLI (the pnpm script does), not plain
`tsx alchemy.run.ts` — the CLI generates `.alchemy/local/wrangler.jsonc`, which
the Alchemy Vite plugin requires during the build.

Apply migrations through `0008_catalog_manifest.sql` before deploying this
Worker. An in-progress Arts & Science scrape finishes with its original
filter. The next fresh run requests both faculties. Older Workers cannot
resume a combined checkpoint. See [scraper rollout and recovery](docs/scraper-rollout.md)
for snapshot verification and rollback steps.

After the first deploy the catalog is empty — populate it by calling the admin
scrape endpoint. The cron resumes a leased D1 scrape every 15 minutes. A new
pass can start four hours after the previous pass started. To start one manually, run

```sh
curl -X POST https://<your-worker>/api/admin/scrape \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

The endpoint processes at most 25 pages per call. If the response has
`"status":"running"`, repeat the request until it returns `"status":"complete"`.
Use `{"reset":true}` once after migrating from the legacy KV cursor. Inspect
the active run, recent failures, and compressed catalog manifest with:

```sh
curl https://<your-worker>/api/admin/scrape \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

`GET /api/health` returns HTTP 503 when the catalog is older than 36 hours or
an active scrape has not progressed for two hours.

### Enrolment history

The scraper saves the first observation of each offering per Toronto day in
the catalog database. This runs alongside normal catalog refreshes without
additional TTB requests. The [API notes](docs/api-notes.md#enrolment-history)
describe coverage, waitlists, pagination and the archive import.

### Accounts

Accounts use [Better Auth](https://www.better-auth.com) and their own D1
database, `better-ttb-accounts-enam`, in Eastern North America. Until these variables
are set, the app has no sign-in and works from the browser alone:

- `BETTER_AUTH_SECRET` turns accounts on. Generate it with
  `openssl rand -base64 32` and keep it stable. It must be set along with at
  least one of the two below.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` add Google. Create a web OAuth
  client with `https://ttb.evanyu.dev/api/auth/callback/google` as an authorized
  redirect URI.
- `AUTH_EMAIL_FROM` (such as `login@evanyu.dev`) adds email codes and passwords.
  First onboard its domain under Compute > Email Service > Email Sending in the
  Cloudflare dashboard. Sending to anyone needs the Workers Paid plan.

In `pnpm dev`, accounts live in `apps/web/.wrangler/local-accounts.sqlite` and
sign-in codes are printed in the terminal.

### Ridge browser identification (optional)

Use the same **Live** environment for both [Ridge keys](https://useridge.dev/dashboard/api-keys).
Allow `https://ttb.evanyu.dev` in [Projects](https://useridge.dev/dashboard/projects).
This is the frontend origin configured by `AUTH_URL` in Alchemy. Both SDKs use
`https://edge.useridge.dev`.

- `VITE_PUBLIC_RIDGE_PUBLISHABLE_KEY` is the browser key with **Identify browsers**.
  Set it in the Workers Builds environment at build time. The ignored local file
  is `apps/web/.env.local`.
- `RIDGE_SECRET_KEY` is the server key with **Verify proofs** and **Link accounts**.
  Store it as an encrypted deploy secret for Alchemy, or in the ignored root
  `.env` for a local Alchemy deployment. Alchemy binds it as a Worker secret.
  Never put it in a Vite variable.

After the first successful account check on each page load, guests produce an
identification event only. Signed-in visits and subsequent sign-ins each get a
fresh proof. The app posts only the proof and event ID to `/api/link-browser`.
The Worker checks the existing Better Auth session, verifies the proof once
against the configured origin and rejects replays. It sends the verified email
from that session to Ridge as `accountId`. Ridge owners and admins can see
the address in the identity graph. Links previously made with internal IDs
may remain separate. Unverified addresses and addresses longer than Ridge's
128-character limit are skipped. Browser recognition never grants account access.
The demo, local development server and previews skip identification.

After deployment, open **Events** in the same Live environment to check the
new identification. After signing in, check **Identities → Linked accounts**
for the account association. The [Ridge quickstart](https://docs.useridge.dev/quickstart.md)
describes permissions and troubleshooting.

### Feedback and bug reports

**More → Feedback & bug reports** sends through the Cloudflare Email Sending
binding from `feedback@evanyu.dev` (override with `FEEDBACK_EMAIL_FROM`).
Onboard the sender domain in Cloudflare Email Sending. Reports go to
`contact@evanyu.dev` with the submitter in both CC and Reply-To. Email sign-in
can stay disabled.

The Worker uses a matching verified account address, or emails a guest a
six-digit code. Apply `0002_feedback_challenges.sql` to the **accounts** D1
database with the other Alchemy migrations. Codes expire after ten minutes or
five wrong attempts. Only a digest and challenge metadata go into D1. Local
development prints verification codes in the terminal and simulates delivery.
PR previews open a draft in the user's email app because they have no email or
account bindings.

### Pull request previews

Workers Builds runs `pnpm deploy:preview` for every branch other than `main`,
which deploys a Worker preview with the `cf` CLI and
`apps/web/cloudflare.config.ts`. Previews use the **live** database and KV
namespace, and have no accounts. Until the production catalog includes APSC,
the preview build adds a static Engineering snapshot. Previews can refresh
those courses through the read-only TTB lookup before their D1 rows exist.
Use Alchemy, not `cf deploy`, for production.

`apps/web` depends on v2 of `@cloudflare/vite-plugin` for `cf`, while Alchemy
needs v1. Alchemy is therefore only installed at the workspace root, next to v1.

## Architecture

Turborepo workspace: a TanStack Start (React 19 + Tailwind v4 + shadcn/ui) app
in `apps/web` with server routes on Cloudflare Workers (D1 + KV), sharing
`@better-ttb/shared` types and the `@better-ttb/generator` scheduling engine.
Complete catalogs are stored as versioned gzip blobs in KV. Per-course live
refreshes and completed scrape pages are stored in D1 and delivered as catalog
deltas, so updated rooms, meeting times, instructors, requisites, and enrolment
data survive reload before the next complete catalog publication.

### Syncing accounts

Each account is one row in `library`: a JSON document and a revision number.
D1 runs one query at a time, so saves are kept small and rare:

- Edits go to localStorage right away and to the account 1.5 seconds after the
  last one, as a single indexed write.
- A save names the revision it was based on and only applies if that is still
  current. Otherwise the server returns the newer version, the browser merges
  the two against the last version they shared (`apps/web/src/lib/sync/library.ts`),
  and it saves again.
- Pages check for other devices' changes when they come into view and every 30
  seconds while visible.

The first sign-in in a browser adds what was already there to the account.
Signing out clears the browser's copy.

### Degree program calendars

See the [2026–27 catalog audit](docs/catalog-audit.md) for coverage, examples
of parser corrections and rules that still need a manual check.

Run `pnpm programs:engineering` to rebuild `apps/web/public/programs/engineering.json`
from the [Engineering Calendar](https://engineering.calendar.utoronto.ca/).
The importer reads 2026–27 curriculum tables and keeps program-specific rules
such as approval conditions and elective allocations available for manual review.
Manual Engineering checks follow unchanged requirements across row reordering.
Changed requirements and checks saved by row number in earlier previews need
reconfirmation. Check updated tables and the calendar tests before publishing
a new edition.

The current 2026–27 Arts & Science calendar uses `apps/web/public/programs.json`
(`pnpm programs:refresh`). The planner loads earlier editions from individual
files under `apps/web/public/programs/` as needed. Existing program IDs keep
their original storage keys. An archived ID includes the year, for example
`ASMAJ1165@2025-26`. The calendar selection only affects program requirements.
Course availability and prerequisites still follow the active timetable.

To rebuild an archive, download the matching [U of T calendar PDF](https://artsci.calendar.utoronto.ca/archived-calendars)
and install Poppler. Use a filename beginning with the academic year.

```sh
node tools/extract-program-archives.mjs 2025-26_ARTSCI_Calendar.pdf
```

The 2019–20 PDF requires a font mapping step documented in the extractor.
When adding a year, update `CALENDAR_YEARS` in `apps/web/src/lib/degree/calendar.ts`
and run `pnpm test`. The extractor uses printed program codes and completion
headings. Uncoded entries may be missing, and PDF line breaks and conditional
exceptions can affect interpretation. Each archived card links to its PDF page.

### Walking distances and routes

Back-to-back class walkability uses real pedestrian durations rather than
straight-line estimates:

- `apps/web/src/data/buildings.json` is the runtime source of truth for building
  names and coordinates. It is maintained offline from the original Cobalt
  dataset, TTB-linked Concept3D locations, reviewed overrides, and the LSM
  classroom directory. New LSM-only buildings are geocoded through a cached,
  bounded Nominatim maintenance lookup; the deployed app does not contact these
  sources.
- `apps/web/src/data/building-doors.json` lists the doors OpenStreetMap has mapped
  for each building. A walk uses the quickest pair of doors, counting the walk
  from the middle of each building to its door (`apps/web/src/lib/walk-doors.ts`).
  Buildings without mapped doors start from their middle.
- `tools/walk-matrix.json` (vendored to `apps/web/src/data/walk-matrix.json`) is
  a precomputed `codes × codes` matrix of foot-profile walking seconds between
  every UTSG building, generated from the OSRM foot profile at
  `routing.openstreetmap.de` (FOSSGIS). The web app flattens the relevant pairs
  into the generator's `walkSeconds` config; the `@better-ttb/generator` package
  stays data-free and falls back to a haversine estimate for unknown pairs.
- The `/api/walk-route` worker route fetches live walking geometry from the same OSRM
  service on demand and caches it permanently in KV
  (`route:<building data version>:<from>:<to>`); the
  `/map` view draws these routes and falls back to a dashed straight line on
  failure.
- UofT classes start 10 minutes after their listed time
  (`UOFT_TRANSFER_GRACE_MINUTES` in `@better-ttb/shared`), so transfer
  feasibility is judged against `(next listed start + 10 min) − prev listed end`.

Routing and matrix data derive from OpenStreetMap (© OpenStreetMap
contributors, ODbL) via OSRM. Coordinates resolved through Nominatim carry the
same OpenStreetMap attribution. Detailed source precedence, caching policy, and
the refresh procedure are documented in `docs/api-notes.md`.
