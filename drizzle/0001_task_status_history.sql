CREATE TABLE task_status_history (
  task_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 1),
  old_status TEXT NOT NULL,
  new_status TEXT NOT NULL CHECK (new_status <> old_status),
  saved_at TEXT NOT NULL,
  PRIMARY KEY (task_id, revision)
);
