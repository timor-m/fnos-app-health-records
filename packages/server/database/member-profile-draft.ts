import type {DatabaseSync} from 'node:sqlite';

export function needsMemberProfileDraft(db:DatabaseSync) {
  return !db.prepare('PRAGMA table_info(health_members)').all().some(column=>column.name==='notes');
}

export function ensureMemberProfileDraft(db:DatabaseSync) {
  if(needsMemberProfileDraft(db))db.exec('ALTER TABLE health_members ADD COLUMN notes TEXT');
}
