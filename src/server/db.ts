import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { config } from './config.js';
import type { Chunk } from './schema.js';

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
CREATE TABLE IF NOT EXISTS reports (
  experiment_id TEXT PRIMARY KEY REFERENCES experiments(id) ON DELETE CASCADE,
  report_json TEXT NOT NULL, created_at TEXT NOT NULL
);
`);

type Row = Record<string, unknown>;
export const now = () => new Date().toISOString();
export const id = () => crypto.randomUUID();
export const get = (sql: string, ...values: (string | number)[]) => db.prepare(sql).get(...values) as Row | undefined;
export const all = (sql: string, ...values: (string | number)[]) => db.prepare(sql).all(...values) as Row[];
export const run = (sql: string, ...values: (string | number | Buffer)[]) => db.prepare(sql).run(...values);

export function chunksForManual(manualId: string): Chunk[] {
  return all('SELECT id, manual_id, locator, content, embedding FROM chunks WHERE manual_id = ?', manualId).map(row => ({
    id: String(row.id), manualId: String(row.manual_id), locator: String(row.locator),
    content: String(row.content), embedding: row.embedding as Buffer,
  }));
}
