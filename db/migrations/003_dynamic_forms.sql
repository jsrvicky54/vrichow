CREATE TABLE IF NOT EXISTS form_templates (
  id          SERIAL PRIMARY KEY,
  department  VARCHAR(100) NOT NULL,
  title       VARCHAR(150) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  fields      JSONB NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS form_templates_department_idx
  ON form_templates (LOWER(BTRIM(department)), active);

CREATE TABLE IF NOT EXISTS form_submissions (
  id          SERIAL PRIMARY KEY,
  template_id INTEGER NOT NULL REFERENCES form_templates(id) ON DELETE RESTRICT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  data        JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS form_submissions_template_updated_idx
  ON form_submissions (template_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS form_submissions_user_updated_idx
  ON form_submissions (user_id, updated_at DESC);
