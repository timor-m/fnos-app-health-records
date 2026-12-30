import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { getDatabase } from '../database/client';
import { getAppConfig } from '../utils/runtime-config';
import { cancelAgentGrantTransfers } from './agent-transfer-state';
import { cleanupAgentReceipts } from './agent-receipt.service';

export function cleanupAgentTransfers(now = Date.now()) {
  const db = getDatabase();
  const rows = db.prepare(`SELECT id,path,direction FROM agent_transfers WHERE expires_at<=?
    OR grant_id IN (SELECT id FROM agent_grants WHERE revoked_at IS NOT NULL OR expires_at<=?)`).all(now,now);
  for (const row of rows) {
    // Never unlink a legacy download, a restored path from another NAS, or an original.
    if (row.direction === 'upload' && /^transfer_[a-f0-9]{32}$/.test(String(row.id))
      && row.path === join(getAppConfig().storageDir,'upload-staging','mcp',String(row.id))) {
      try { rmSync(row.path,{force:true}); } catch { continue; } // retry during maintenance
    }
    db.prepare('DELETE FROM agent_transfers WHERE id=?').run(row.id);
  }
}

// Preserve idempotency and status, even if a grant is later expanded again.
export function invalidateAgentPayloads(grantId:string) {
  const db = getDatabase();
  db.prepare(`UPDATE agent_operations SET args_json='{}',result_json=NULL,
    status=CASE WHEN status='pending' THEN 'expired' ELSE status END WHERE grant_id=?`).run(grantId);
  db.prepare('UPDATE agent_transfers SET expires_at=0 WHERE grant_id=?').run(grantId);
  cancelAgentGrantTransfers(grantId);
}

export function invalidateMemberPayloads(memberId:string, userId?:string) {
  const db=getDatabase();
  const grants=db.prepare(`SELECT id FROM agent_grants WHERE revoked_at IS NULL AND (? IS NULL OR user_id=?)
    AND EXISTS(SELECT 1 FROM json_each(member_ids_json) WHERE value=?)`).all(userId??null,userId??null,memberId);
  for(const grant of grants)invalidateAgentPayloads(String(grant.id));
}

export function cleanupAgentOperations(now = Date.now()) {
  const db = getDatabase();
  // Pre-policy requests cannot prove which members were authorized when they were created.
  db.prepare(`UPDATE agent_operations SET args_json='{}',result_json=NULL,
    status=CASE WHEN status='pending' THEN 'expired' ELSE status END
    WHERE (status='pending' OR result_json IS NOT NULL OR args_json<>'{}') AND (
      (status='pending' AND expires_at<=?) OR created_at<?
      OR CASE WHEN json_valid(result_json) THEN json_extract(result_json,'$.policy') IS NULL ELSE 1 END
      OR grant_id IN (SELECT id FROM agent_grants WHERE revoked_at IS NOT NULL OR expires_at<=?)
    )`).run(now,now-30*86400000,now);
  cleanupAgentReceipts(now);
}
