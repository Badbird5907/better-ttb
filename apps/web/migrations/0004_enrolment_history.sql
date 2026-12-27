-- Session is the academic cycle (20269 for Fall 2026 through Winter 2027,
-- 20265 for Summer 2026). section_code distinguishes F/S/Y within a cycle.
-- Keep a whole offering together so a midday section change can't mix rosters.
CREATE TABLE IF NOT EXISTS enrolment_snapshots (
  code TEXT NOT NULL,
  session TEXT NOT NULL,
  section_code TEXT NOT NULL,
  day TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  -- Primary section name -> [enrolled, waitlist, capacity]
  sections_json TEXT NOT NULL CHECK (json_valid(sections_json)),
  PRIMARY KEY (code, session, section_code, day)
) WITHOUT ROWID;

-- One compact, immutable-source series per offering. No fabricated days,
-- waitlist splits, or historical capacities. All timestamps are Unix seconds.
CREATE TABLE IF NOT EXISTS enrolment_archive (
  code TEXT NOT NULL,
  session TEXT NOT NULL,
  section_code TEXT NOT NULL,
  waitlist_closed_at INTEGER NOT NULL,
  enrolment_end_at INTEGER NOT NULL,
  -- Toronto day -> [observed_at, {primary section name: count}]
  days_json TEXT NOT NULL CHECK (json_valid(days_json)),
  PRIMARY KEY (code, session, section_code)
) WITHOUT ROWID;

-- Filter by code when reading. Our own observation wins for the entire day.
CREATE VIEW IF NOT EXISTS enrolment_history AS
SELECT s.code, s.session, s.section_code, s.day, s.observed_at,
       m.key AS section_name, m.value ->> 0 AS enrolled,
       m.value ->> 1 AS waitlist, m.value ->> 2 AS capacity,
       NULL AS combined_count, 'ttb' AS source
FROM enrolment_snapshots s, json_each(s.sections_json) m
UNION ALL
SELECT a.code, a.session, a.section_code, d.key, d.value ->> 0,
       m.key, CASE WHEN (d.value ->> 0) > a.waitlist_closed_at THEN m.value END,
       NULL, NULL,
       CASE WHEN (d.value ->> 0) <= a.waitlist_closed_at THEN m.value END, 'archive'
FROM enrolment_archive a, json_each(a.days_json) d, json_each(d.value, '$[1]') m
WHERE NOT EXISTS (
  SELECT 1 FROM enrolment_snapshots s
  WHERE s.code = a.code AND s.session = a.session AND s.section_code = a.section_code
    AND s.day = d.key
);
