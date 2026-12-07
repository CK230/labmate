import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { config } from './config.js';

export const db = new DatabaseSync(join(config.dataDir, 'labmate.sqlite'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS manuals (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY, manual_id TEXT NOT NULL REFERENCES manuals(id) ON DELETE CASCADE,
  locator TEXT NOT NULL, content TEXT NOT NULL, embedding BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY, manual_id TEXT NOT NULL REFERENCES manuals(id), title TEXT NOT NULL,
  environment TEXT NOT NULL, current_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, built_in INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS experiment_courses (
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  course_id TEXT NOT NULL REFERENCES courses(id),
  PRIMARY KEY (experiment_id, course_id)
);
CREATE TABLE IF NOT EXISTS course_documents (
  id TEXT PRIMARY KEY, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS course_documents_by_course ON course_documents(course_id);
CREATE TABLE IF NOT EXISTS course_chunks (
  id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES course_documents(id) ON DELETE CASCADE,
  locator TEXT NOT NULL, content TEXT NOT NULL, embedding BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS course_chunks_by_document ON course_chunks(document_id);
CREATE TABLE IF NOT EXISTS course_builtin_vectors (
  course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL, version TEXT NOT NULL, embedding BLOB NOT NULL,
  PRIMARY KEY (course_id, card_id)
);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY, experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  number INTEGER NOT NULL, plan_json TEXT NOT NULL, rationale TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(experiment_id, number)
);
CREATE TABLE IF NOT EXISTS step_progress (
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL, PRIMARY KEY(experiment_id, step_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, question TEXT NOT NULL, code TEXT NOT NULL, error_log TEXT NOT NULL,
  answer_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS revisions (
  id TEXT PRIMARY KEY, experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  base_version INTEGER NOT NULL, plan_json TEXT NOT NULL, rationale TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS revision_course_references (
  revision_id TEXT PRIMARY KEY REFERENCES revisions(id) ON DELETE CASCADE,
  references_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  experiment_id TEXT PRIMARY KEY REFERENCES experiments(id) ON DELETE CASCADE,
  report_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS code_analyses (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  workspace_path TEXT NOT NULL,
  question TEXT NOT NULL,
  files_json TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);

type SqlValue = string | number | Uint8Array | null;
type Row = Record<string, SqlValue>;
export const now = () => new Date().toISOString();
export const id = () => crypto.randomUUID();
export const get = <T extends Row = Row>(sql: string, ...values: SqlValue[]) => db.prepare(sql).get(...values) as T | undefined;
export const all = <T extends Row = Row>(sql: string, ...values: SqlValue[]) => db.prepare(sql).all(...values) as T[];
export const run = (sql: string, ...values: SqlValue[]) => db.prepare(sql).run(...values);

export function transaction<T>(write: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = write();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
