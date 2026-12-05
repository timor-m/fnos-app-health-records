import type { DatabaseSync } from 'node:sqlite';

export const indicatorViewsSchemaSql = `
CREATE TABLE IF NOT EXISTS indicator_views (
 id TEXT PRIMARY KEY,
 member_id TEXT NOT NULL REFERENCES health_members(id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 range_mode TEXT NOT NULL DEFAULT 'specified',
 source_ids_json TEXT NOT NULL DEFAULT '[]',
 version INTEGER NOT NULL DEFAULT 1,
 deleted_at TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS indicator_view_results (
 view_id TEXT NOT NULL REFERENCES indicator_views(id) ON DELETE CASCADE,
 observation_id TEXT NOT NULL,
 PRIMARY KEY(view_id, observation_id)
);
CREATE TABLE IF NOT EXISTS indicator_view_processes (
 view_id TEXT NOT NULL REFERENCES indicator_views(id) ON DELETE CASCADE,
 process_id TEXT NOT NULL REFERENCES health_record_processes(id) ON DELETE CASCADE,
 PRIMARY KEY(view_id, process_id)
);
CREATE INDEX IF NOT EXISTS indicator_views_member_idx ON indicator_views(member_id, deleted_at);
`;

function hasRangeColumns(db:DatabaseSync){return new Set(db.prepare('PRAGMA table_info(indicator_views)').all().map(row=>row.name));}
export function needsIndicatorViewsDraft(db: DatabaseSync) {
 return ['indicator_views','indicator_view_results','indicator_view_processes'].some(name =>
  !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)) || !hasRangeColumns(db).has('range_mode') || !hasRangeColumns(db).has('source_ids_json');
}
export function ensureIndicatorViewsDraft(db: DatabaseSync) {
 db.exec(indicatorViewsSchemaSql);
 const columns=hasRangeColumns(db);
 if(!columns.has("range_mode"))db.exec("ALTER TABLE indicator_views ADD COLUMN range_mode TEXT NOT NULL DEFAULT 'specified'");
 if(!columns.has("source_ids_json"))db.exec("ALTER TABLE indicator_views ADD COLUMN source_ids_json TEXT NOT NULL DEFAULT '[]'");
}
