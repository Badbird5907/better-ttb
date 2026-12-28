-- A pre-0006 Worker always requests ARTSC. Make its UPDATE ... RETURNING
-- yield no lease (busy) on a combined run, even between chunks or after expiry.
ALTER TABLE scrape_runs ADD COLUMN lease_generation INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER guard_scrape_division_lease
BEFORE UPDATE OF lease_expires_at ON scrape_runs
WHEN OLD.divisions <> 'ARTSC' AND NEW.lease_expires_at IS NOT NULL
  AND NEW.lease_generation <> OLD.lease_generation + 1
BEGIN
  SELECT RAISE(IGNORE);
END;

-- A combined checkpoint from before the guard may already contain mixed pages.
-- Leave legacy ARTSC checkpoints and published snapshots intact.
UPDATE scrape_runs
SET status = 'abandoned', finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    lease_expires_at = NULL
WHERE status = 'running' AND divisions <> 'ARTSC';
