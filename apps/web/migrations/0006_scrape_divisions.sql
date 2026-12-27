-- The division filter changes page boundaries. An in-flight Arts & Science
-- scrape must finish with its original filter, even across a Worker deploy.
ALTER TABLE scrape_runs ADD COLUMN divisions TEXT NOT NULL DEFAULT 'ARTSC';
