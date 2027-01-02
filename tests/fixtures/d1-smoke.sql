-- Append to migration 0001 to model a D1 export that still needs migration 0002.
CREATE TABLE d1_migrations (
  id INTEGER PRIMARY KEY,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO d1_migrations (name) VALUES ('0001_preview_builds.sql');
INSERT INTO preview_builds (
  id, run_id, run_attempt, event, status, commit_sha, branch, actor, run_url,
  repository, source_repository, metadata_json, created_at, published_at, expires_at
) VALUES (
  '1:1', 1, 1, 'push', 'ready', 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', 'main', 'fixture',
  'https://example.test/run/1', 'fixture/repo', 'fixture/repo', '{}',
  unixepoch(), unixepoch(), unixepoch() + 86400
);
