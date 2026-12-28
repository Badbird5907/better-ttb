-- Completing the owning run and making its combined snapshot visible must
-- be one conditional write. KV stores only the immutable compressed payload.
ALTER TABLE scrape_runs ADD COLUMN catalog_manifest TEXT;

CREATE INDEX idx_scrape_runs_published
  ON scrape_runs (sessions, id DESC)
  WHERE status = 'complete' AND catalog_manifest IS NOT NULL;
