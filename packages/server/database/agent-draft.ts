import type { DatabaseSync } from 'node:sqlite';
const transferColumns = ['subject_member_id','resource_kind','resource_id'];
function transferFields(db:DatabaseSync) {
  return new Set(db.prepare('PRAGMA table_info(agent_transfers)').all().map(row=>row.name));
}
export function needsAgentDraft(db: DatabaseSync) {
  const fields=transferFields(db);
  return transferColumns.some(name=>!fields.has(name)) || (db.prepare("SELECT 1 FROM sqlite_master WHERE name='agent_grants'").get()&&!db.prepare('PRAGMA table_info(agent_grants)').all().some(row=>row.name==='tools_json')) || (db.prepare("SELECT 1 FROM sqlite_master WHERE name='agent_audit'").get()&&!db.prepare('PRAGMA table_info(agent_audit)').all().some(row=>row.name==='details_json')) || ['agent_grants','agent_operations','agent_audit','agent_report_sources','agent_transfers'].some(name=>!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}
export const agentSchemaSql = `CREATE TABLE IF NOT EXISTS agent_grants (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
 token_hash TEXT NOT NULL UNIQUE, member_ids_json TEXT NOT NULL, scopes_json TEXT NOT NULL,
 direct_scopes_json TEXT NOT NULL, tools_json TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 revoked_at INTEGER, last_used_at INTEGER);
 CREATE TABLE IF NOT EXISTS agent_operations (
 id TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE, request_id TEXT NOT NULL,
 tool TEXT NOT NULL, args_json TEXT NOT NULL, digest TEXT NOT NULL, status TEXT NOT NULL,
 result_json TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 UNIQUE(grant_id, request_id));
 CREATE TABLE IF NOT EXISTS agent_audit (
 id INTEGER PRIMARY KEY AUTOINCREMENT, grant_id TEXT, tool TEXT NOT NULL, status TEXT NOT NULL,
 operation_id TEXT, occurred_at INTEGER NOT NULL, details_json TEXT NOT NULL DEFAULT '{}');
 CREATE TABLE IF NOT EXISTS agent_report_sources (
 report_id TEXT PRIMARY KEY REFERENCES reports(id) ON DELETE CASCADE,
 grant_id TEXT NOT NULL, imported_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS agent_transfers (
 id TEXT PRIMARY KEY,grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE,subject_member_id TEXT,
 resource_kind TEXT,resource_id TEXT,direction TEXT NOT NULL,token_hash TEXT NOT NULL,original_name TEXT NOT NULL,path TEXT NOT NULL,
 size INTEGER NOT NULL,complete INTEGER NOT NULL DEFAULT 0,expires_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS agent_audit_time ON agent_audit(occurred_at);`;
export function ensureAgentDraft(db:DatabaseSync){db.exec(agentSchemaSql);
 const fields=transferFields(db);
 if(transferColumns.some(name=>!fields.has(name))){
   for(const name of transferColumns)if(!fields.has(name))db.exec('ALTER TABLE agent_transfers ADD COLUMN '+name+' TEXT');
   if(fields.has('member_id'))db.exec('UPDATE agent_transfers SET subject_member_id=member_id WHERE subject_member_id IS NULL');
   // Legacy handles cannot prove their resource scope. Never delete the underlying original.
   db.exec('UPDATE agent_transfers SET expires_at=0');
 }
 if(!db.prepare('PRAGMA table_info(agent_audit)').all().some(row=>row.name==='details_json'))db.exec("ALTER TABLE agent_audit ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}'");if(!db.prepare('PRAGMA table_info(agent_grants)').all().some(row=>row.name==='tools_json'))db.exec("ALTER TABLE agent_grants ADD COLUMN tools_json TEXT NOT NULL DEFAULT '[]'");}
