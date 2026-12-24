import { createError } from 'h3';

// One application process owns the SQLite/archive store. Never persist a lock that
// could leave writes disabled after a crash; execution records are durable instead.
let owner: symbol | null = null;
let snapshot = false;
const mutations = new Set<object>();
export function backupOperationActive() { return owner !== null; }
export function backupSnapshotActive() { return snapshot; }
export function acquireBackupOperation() {
  if (owner) throw createError({statusCode:409,message:'已有备份正在执行，请稍后重试'});
  const token = Symbol('backup'); owner = token;
  return {
    snapshot(value: boolean) { if (owner === token) snapshot = value; },
    release() { if (owner === token) { snapshot = false; owner = null; } }
  };
}
export function trackBackupMutation(request: object) { mutations.add(request); }
export function finishBackupMutation(request: object) { mutations.delete(request); }
export function activeBackupMutations() { return mutations.size; }
