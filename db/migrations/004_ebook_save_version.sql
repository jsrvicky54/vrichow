ALTER TABLE department_ebooks
  ADD COLUMN IF NOT EXISTS save_version INTEGER NOT NULL DEFAULT 0
  CHECK (save_version >= 0);
