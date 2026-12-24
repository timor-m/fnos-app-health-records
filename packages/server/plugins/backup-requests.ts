import { definePlugin } from 'nitro';
import { createError } from 'h3';
import { backupSnapshotActive, trackBackupMutation, finishBackupMutation } from '../utils/backup-state';
export default definePlugin(app => {
  app.hooks.hook('request', event => {
    const path=new URL(event.req.url).pathname;
    const lazyPreview=event.req.method==='GET' && /\/api\/reports\/[^/]+\/pages\/[^/]+\/preview$/.test(path);
    if (['GET','HEAD','OPTIONS'].includes(event.req.method) && !lazyPreview) return;
    if (backupSnapshotActive()) throw createError({statusCode:503,message:'正在准备完整备份快照，请稍后重试',data:{code:'BACKUP_SNAPSHOT_BUSY'}});
    // Queue endpoints must not wait for their own request while draining writers.
    if (!/\/api\/backups(?:\/schedule(?:\/run)?)?$/.test(path)) {
      trackBackupMutation(event.req);
      event.req.signal.addEventListener('abort',()=>finishBackupMutation(event.req),{once:true});
    }
  });
  app.hooks.hook('response', (_response,event) => finishBackupMutation(event.req));
});
