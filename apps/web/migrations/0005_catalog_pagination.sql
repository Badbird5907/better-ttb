CREATE INDEX IF NOT EXISTS idx_courses_run_page
  ON courses (session, scrape_run_id, code, section_code, id);
