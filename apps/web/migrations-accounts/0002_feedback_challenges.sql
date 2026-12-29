-- Short-lived guest email checks. No report text or email addresses.
CREATE TABLE feedback_challenges (
  id TEXT PRIMARY KEY,
  digest BLOB NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts_left INTEGER NOT NULL
);
CREATE INDEX feedback_challenges_expiry ON feedback_challenges (expires_at);
