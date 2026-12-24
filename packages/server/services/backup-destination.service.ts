import { accessSync, constants, existsSync, lstatSync, mkdirSync, unlinkSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createError } from 'h3';
import { getAppConfig } from '../utils/runtime-config';
import { getDeploymentIdentity } from '../utils/deployment-identity';
import { listLocalImportRoots } from './local-file-roots.service';
import { readBackupSetting, writeBackupSetting } from '../utils/backup-settings';
import type { BackupSummary } from './records.service';

export type BackupDestination = {rootId:string; root:string; directory:string; device:number; inode:number; token:string};
export type AutomaticBackup = BackupSummary & {path:string; destination:BackupDestination; owner:string; planId:string; verified:true};
function unavailable(): never { throw createError({statusCode:409,message:'备份目录不可用或已变化，请重新选择并检查挂载及写权限',data:{code:'BACKUP_DESTINATION_UNAVAILABLE'}}); }
const inside = (path:string,root:string) => path === root || path.startsWith(root+sep);
export function backupDestinationRoots() {
  const config=getAppConfig();
  const roots=listLocalImportRoots();
  if(config.authMode==='local' && existsSync('/backups') && !roots.some(r=>r.path==='/backups')) roots.push({id:'docker-backups',path:'/backups',label:'独立备份目录'});
  return [{id:'default',path:join(config.storageDir,'backups','full'),label:'默认备份目录'},...roots];
}
export function validateBackupDestination(destination: BackupDestination, writable=true) {
  try {
    const root=backupDestinationRoots().find(r=>r.id===destination.rootId);
    if(!root || realpathSync(root.path)!==destination.root) unavailable();
    const info=statSync(destination.root);
    if(info.dev!==destination.device || info.ino!==destination.inode) unavailable();
    if(lstatSync(destination.directory).isSymbolicLink() || realpathSync(destination.directory)!==destination.directory) unavailable();
    const expected=destination.rootId==='default'?destination.root:join(destination.root,`health-records-backups-${getDeploymentIdentity().id}`);
    const marker=join(expected,'.backup-destination');
    if(destination.directory!==expected || !lstatSync(marker).isFile() || lstatSync(marker).isSymbolicLink() || statSync(marker).size>100 || readFileSync(marker,'utf8')!==destination.token) unavailable();
    accessSync(expected,constants.R_OK|constants.X_OK|(writable?constants.W_OK:0));
    return expected;
  } catch { return unavailable(); }
}
export function prepareBackupDestination(rootId: string): BackupDestination {
  const root=backupDestinationRoots().find(r=>r.id===rootId); if(!root) unavailable();
  try {
    if(rootId==='default') mkdirSync(root.path,{recursive:true,mode:0o700});
    const path=realpathSync(root.path), storage=realpathSync(getAppConfig().storageDir);
    if(rootId!=='default' && (inside(path,storage)||inside(storage,path))) unavailable();
    const directory=rootId==='default'?path:join(path,`health-records-backups-${getDeploymentIdentity().id}`);
    // Never follow an administrator-created link into unrelated files.
    if(existsSync(directory) && lstatSync(directory).isSymbolicLink()) unavailable();
    mkdirSync(directory,{recursive:true,mode:0o700});
    const marker=join(directory,'.backup-destination');
    if(!existsSync(marker)) writeFileSync(marker,randomUUID(),{flag:'wx',mode:0o600});
    if(lstatSync(marker).isSymbolicLink() || !lstatSync(marker).isFile() || statSync(marker).size>100) unavailable();
    const info=statSync(path);
    const result={rootId,root:path,directory,device:info.dev,inode:info.ino,token:readFileSync(marker,'utf8')};
    validateBackupDestination(result);
    const probe=join(directory,`.probe-${randomUUID()}`);
    writeFileSync(probe,'',{flag:'wx',mode:0o600});
    unlinkSync(probe);
    return result;
  } catch { return unavailable(); }
}
export function automaticBackupCatalog(): AutomaticBackup[] { return readBackupSetting<AutomaticBackup[]>('catalog') || []; }
export function registerAutomaticBackup(backup: AutomaticBackup) {
  writeBackupSetting('catalog',[...automaticBackupCatalog().filter(b=>b.id!==backup.id),backup]);
}
export function resolveAutomaticBackup(id:string) {
  const backup=automaticBackupCatalog().find(b=>b.id===id); if(!backup) return null;
  validateBackupDestination(backup.destination,false);
  if(backup.path!==join(backup.destination.directory,backup.filename) || !/^backup_[a-f0-9]{32}$/.test(id) || !/^[a-zA-Z0-9._-]+\.tar\.gz$/.test(backup.filename)) unavailable();
  if(lstatSync(backup.path).isSymbolicLink() || !statSync(backup.path).isFile()) unavailable();
  return backup;
}
export function forgetAutomaticBackup(id:string) { writeBackupSetting('catalog',automaticBackupCatalog().filter(b=>b.id!==id)); }
