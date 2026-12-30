# better-ttb

[Better TTB](https://ttb.evanyu.dev) helps U of T students at the St. George, Mississauga and Scarborough campuses plan their timetables and track degree requirements.

Import an ACORN timetable or start from scratch. Generate conflict-free schedules, check walking times between classes, and share a read-only link or export your plan as JSON or iCalendar.

## Local setup

Use Node.js 24 and pnpm 11.21.0. From the repository root, install dependencies, build the shared package, and start Vite.

```sh
pnpm install
pnpm --filter @better-ttb/shared build
pnpm dev
```

No Cloudflare credentials or `.env` file are required. The dev server uses SQLite for D1, keeps KV in memory, and prints sign-in and feedback codes in the terminal. Report delivery is simulated.

The local catalog starts empty.

- **Sample data** — Open [localhost:5173/?devtools=1](http://localhost:5173/?devtools=1), click the wrench, and enable **Demo Mode**. Sample plans stay in that tab.
- **Live data** — Run the request below in another terminal. Repeat while the status is `running`, then reload the app when it returns `complete`. Restarting Vite clears the catalog snapshot.

```sh
curl -X POST http://localhost:5173/api/admin/scrape \
  -H 'Authorization: Bearer dev-admin-token'
```

To check the workspace, run `pnpm typecheck`, `pnpm test`, and `pnpm build`.

## Stack and architecture

The TypeScript monorepo uses pnpm workspaces, Turborepo, Vite, and Vitest.

| Directory | Responsibility |
| --- | --- |
| [apps/web](apps/web) | TanStack Start UI and API on Cloudflare Workers. Uses React 19, Tailwind CSS 4, Zustand, and Leaflet. |
| [packages/generator](packages/generator) | Rejects conflicting section combinations and ranks schedules by preference. |
| [packages/shared](packages/shared) | Defines course types, linked section rules, and helpers for dates and walking times. |
| [tools](tools) | Updates program calendars, building locations, walking times, and enrolment history. |

## Key decisions

- **Schedule generation runs in a Web Worker** so the UI stays responsive. The engine tries courses with the fewest section choices first to rule out conflicts early.
- **The browser caches the catalog in IndexedDB.** A scheduled Worker fetches U of T course data and publishes compressed snapshots to KV. Between snapshots, the API serves only changed courses from D1.
- **Plans save locally first.** Optional Better Auth accounts sync edits across devices. A separate D1 database keeps catalog imports from delaying saves. Revision checks let the browser detect and merge concurrent edits.
- **Walking times are precomputed** so the generator can compare schedules without network requests. The map fetches routes on demand from OSRM using [OpenStreetMap data](https://www.openstreetmap.org/copyright) (© OpenStreetMap contributors, ODbL).

## Deployment

[Alchemy](alchemy.run.ts) provisions the Worker, D1 databases, KV, and scrape schedule, and applies migrations. Check the production domain and resource names before deploying elsewhere.

1. Run `pnpm exec alchemy configure` and select Cloudflare.
2. Copy [.env.example](.env.example) to `.env`. Set `ALCHEMY_PASSWORD`, `ALCHEMY_STATE_TOKEN`, `ADMIN_TOKEN`, and the PostHog CLI credentials for source map uploads. Keep the Alchemy values consistent across deployments.
3. Run `pnpm run deploy`. Follow the [scraper guide](docs/scraper-rollout.md) to verify or rebuild the catalog.

For accounts, set `BETTER_AUTH_SECRET` and configure Google OAuth or a Cloudflare email sender.

**More → Feedback & bug reports** sends mail from `feedback@evanyu.dev` (override with `FEEDBACK_EMAIL_FROM`). Enable Cloudflare Email Sending for the sender domain. Reports go to `contact@evanyu.dev` with the submitter in CC and Reply-To. Previews open a draft in the user's email app.

Guests and anyone using a different address from their verified account receive a six-digit code. It expires after ten minutes or five wrong attempts. Alchemy applies `0002_feedback_challenges.sql` to the accounts database, which stores the code digest and challenge metadata only.

**`pnpm deploy:preview` reads and writes the live catalog database and KV.** Previews disable accounts and scheduled scrapes.

## Degree program calendars

Run `pnpm programs:refresh` for Arts & Science, `pnpm programs:engineering` for Engineering, or `pnpm programs:campuses` for UTM and UTSC. To rebuild an Arts & Science archive, install Poppler and run `node tools/extract-program-archives.mjs 2025-26_ARTSCI_Calendar.pdf` with the matching [calendar PDF](https://artsci.calendar.utoronto.ca/archived-calendars).

Manual checks are saved by row, so `programs:refresh` compares the new catalogue with the committed `programs.json` and keeps each check on its requirement. A reworded requirement needs checking again.

To add the next Arts & Science calendar:

1. Copy `apps/web/public/programs.json` to `apps/web/public/programs/2026-27.json`. Rebuilding that year from its PDF would move the rows that students have checked.
2. Add the year to the top of [`CALENDAR_YEARS`](apps/web/src/lib/degree/calendar-years.ts). Programs saved without a year stay on 2026–27.
3. Run `pnpm programs:refresh` and `pnpm programs:engineering`. Engineering programs are labelled with the newest year, so wait until both faculties have published it.
4. Run `pnpm --filter @better-ttb/web test`. Update the tests that name the newest year or expect every past year to link to a PDF.

The [catalog audit](docs/catalog-audit.md) covers known limitations. The [API notes](docs/api-notes.md) document data sources and refresh procedures.
