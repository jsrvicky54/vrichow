CREATE TABLE IF NOT EXISTS password_reset_requests (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at  TIMESTAMPTZ,
  resolved_by  INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS password_reset_requests_one_pending_per_user_idx
  ON password_reset_requests (user_id)
  WHERE resolved_at IS NULL;

CREATE INDEX IF NOT EXISTS password_reset_requests_pending_idx
  ON password_reset_requests (requested_at)
  WHERE resolved_at IS NULL;
