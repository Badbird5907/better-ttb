# Scraper rollout and recovery

Apply catalog migrations through `0008_catalog_manifest.sql` before deploying
the new Worker. Resumed runs keep their original division filter through completion.
Migration 0007 abandons any in-progress combined run because earlier pages may
already be mixed. Fresh runs start at page 1 with ARTSC, APSC, ERIN and SCAR.

Combined runs upload a unique compressed blob per attempt. Migration 0008 lets
the Worker activate its manifest in D1 in the same update that completes the
leased run. A late upload cannot replace a newer publication. Readers try the
active and previous combined versions, then the Arts & Science KV manifest
and its fallback, then the legacy raw snapshot. Before the first D1 publication
the Worker can also read the earlier combined KV manifest.

Keep the migration on rollback. Older Workers return `busy` on combined runs
even after lease expiry. Restore the guarded Worker to resume. If an ARTSC-only
rollback must continue scraping, drain the newer Worker first and use the reset
below once on the ARTSC Worker. The old Worker will serve the ARTSC snapshot until the guarded Worker returns.

**Immediately after restoring the guarded Worker following an ARTSC-only
rollback, run the manual rebuild in step 3 and verify steps 1 and 2.** The
restored Worker prefers the last combined snapshot even when the rollback
published newer Arts & Science data. A recent ARTSC completion can delay the
next scheduled pass by up to four hours. A pass returns `abandoned` if the feed
shrinks past a checkpoint, or if an annual snapshot has the wrong distinct
offering count or lacks a requested term in any division.
The previous snapshot stays active. Post `{}` to restart at page 1.

## Verify or rebuild a snapshot

1. With the same sessions throughout, use authenticated `GET /api/admin/scrape`
   (bearer `ADMIN_TOKEN`). Match `manifest.active.etag` (`catalog-<id>`) to a
   completed run in `recent`. For a fresh run, expect
   `divisions = ARTSC,APSC,ERIN,SCAR` and `lease_generation > 0`. Older combined
   checkpoints can still report `divisions = ARTSC,APSC`. Rebuild in step 3
   if you need all four divisions immediately.
2. Fetch `GET /api/catalog` with decompression. Check that the ETag matches
   the active version and that `courses[].faculty.code` includes every division
   requested by the run. For a fresh run, verify ARTSC, APSC, ERIN and SCAR.
   The distinct course ID count, array length, `total` and manifest total must
   agree. Counts alone cannot prove coverage. If a pre-guard combined run
   overlapped a rollback, compare its IDs with the same sessions from each
   requested division or rebuild it even if the counts match.
3. To rebuild, restore the guarded Worker and send authenticated
   `POST /api/admin/scrape` with `{"reset":true}` once. On HTTP 409 wait for the
   lease to clear and retry the reset. After acceptance, POST `{}` until
   `complete`. Verify the new run ID and catalog as above. A second clean
   pass rotates a suspect version out of `manifest.previous`, the KV fallback.
