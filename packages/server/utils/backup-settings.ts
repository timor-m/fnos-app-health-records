import { getDatabase } from '../database/client';
export function readBackupSetting<T>(key: string): T | null {
  const row = getDatabase().prepare('SELECT value_json FROM app_settings WHERE setting_key=?').get(`backup.${key}`);
  return row ? JSON.parse(String(row.value_json)) as T : null;
}
export function writeBackupSetting(key: string, value: unknown) {
  getDatabase().prepare(`INSERT INTO app_settings(setting_key,value_json,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at=CURRENT_TIMESTAMP`)
    .run(`backup.${key}`, JSON.stringify(value));
}
