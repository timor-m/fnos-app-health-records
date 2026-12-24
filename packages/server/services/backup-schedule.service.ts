import { awaitBackupWorker } from './backup-worker-lifecycle';
import { notifyBackup as notify, backupErrorText } from './backup-notifications.service';
export { listBackupNotifications, updateBackupNotification } from './backup-notifications.service';
import { isTrendSnapshotActive } from './trend-snapshot-runner.service';
import { Worker } from 'node:worker_threads';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, lstatSync, readdirSync, openSync, closeSync, fsyncSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createError } from 'h3';
import { isAdministrator, type RequestUser } from '../domain/request-user';
import { getDatabase, runInTransaction } from '../database/client';
import { getAppConfig } from '../utils/runtime-config';
import { getDeploymentIdentity } from '../utils/deployment-identity';
import { atomicStorageJson, storageMigrationPaused } from '../utils/storage-migration-state';
import { acquireBackupOperation, backupOperationActive, activeBackupMutations } from '../utils/backup-state';
import { readBackupSetting, writeBackupSetting } from '../utils/backup-settings';
import { isStorageJobActive } from './job-runner.service';
import { isStorageMaintenanceActive } from './maintenance-runner.service';
import { isStorageNormalizationActive, kickIndicatorNormalizationTaskRunner } from './indicator-normalization-task.service';
import { prepareBackgroundBackup, validateBackupArchivePath, ensureBackupValidationPassed, isStorageExportActive, type CreatedBackup, type BackgroundBackupSnapshot } from './records.service';
import { automaticBackupCatalog, backupDestinationRoots, prepareBackupDestination, validateBackupDestination, registerAutomaticBackup, resolveAutomaticBackup, forgetAutomaticBackup, type BackupDestination } from './backup-destination.service';
import { backupScheduleTime, type BackupTiming } from './backup-clock';

export type BackupSchedule = BackupTiming & {enabled:boolean;retain:3|7|14|30;rootId:string};
type StoredSchedule = BackupSchedule & {id:string;revision:string;owner:string;destination:BackupDestination;nextAt:number|null;lastKey:string|null;createdAt:number};
export type BackupTask = {id:string;key:string;trigger:'scheduled'|'run_once'|'manual';status:'waiting'|'running'|'succeeded'|'failed'|'interrupted'|'skipped';phase:string;createdAt:number;startedAt:number|null;finishedAt:number|null;attempts:number;retryAt:number;errorCode:string|null;backupId:string|null;sizeBytes:number|null;filename:string|null;plan:StoredSchedule|null;actorId:string|null;snapshot?:BackgroundBackupSnapshot;result?:CreatedBackup};
const defaults:BackupSchedule={enabled:false,frequency:'daily',weekday:0,time:'02:00',timeZone:'Asia/Shanghai',retain:7,rootId:'default'};
const activeTasks=new Set<string>();
let timer:ReturnType<typeof setInterval>|null=null;
let ticking=false;
export function requireBackupAdmin(user:RequestUser) {if(!user.authenticated||!isAdministrator(user))throw createError({statusCode:403,message:'仅管理员可管理完整备份'});}
function busy() {return getAppConfig().storageError || storageMigrationPaused() || backupOperationActive() || isStorageJobActive() || isStorageMaintenanceActive() || isStorageNormalizationActive() || isStorageExportActive() || isTrendSnapshotActive() || activeBackupMutations()>0;}
function tasks() {return readBackupSetting<BackupTask[]>('tasks')||[];}
function saveTask(task:BackupTask) {
  const all=tasks().filter(t=>t.id!==task.id);
  const retained=[task,...all].sort((a,b)=>b.createdAt-a.createdAt);
  // Keep all unfinished tasks; bound terminal history. Snapshot paths are private server state.
  writeBackupSetting('tasks',retained.filter((t,i)=>i<100||['waiting','running'].includes(t.status)));
}
function safeTask(task:BackupTask|null) {if(!task)return null;const {snapshot:_snapshot,result:_result,plan:_plan,actorId:_actor,key:_key,...safe}=task;return safe;}
function schedule() {const plan=readBackupSetting<StoredSchedule>('schedule');return plan?.owner===getDeploymentIdentity().id?plan:null;}
export function getBackupSchedule(user:RequestUser) {
  requireBackupAdmin(user);const plan=schedule();const history=tasks();
  return {settings:plan?Object.fromEntries(Object.keys(defaults).map(key=>[key,plan[key as keyof BackupSchedule]])) as BackupSchedule:{...defaults},
    nextAt:plan?.enabled?plan.nextAt:null,directory:plan?.destination.directory||join(getAppConfig().storageDir,'backups','full'),
    roots:backupDestinationRoots(),deployment:getAppConfig().authMode==='fnos'?'fnos':'docker',
    latest:safeTask(history[0]||null),lastSuccess:safeTask(history.find(t=>t.status==='succeeded'&&t.trigger!=='manual')||null),busy:backupOperationActive()};
}
export function saveBackupSchedule(user:RequestUser,input:unknown,now=Date.now()) {
  requireBackupAdmin(user);const value=input as BackupSchedule;
  if(!value || typeof value.enabled!=='boolean'||!['daily','weekly'].includes(value.frequency)||!Number.isInteger(value.weekday)||value.weekday<0||value.weekday>6
    || typeof value.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)||typeof value.timeZone!=='string'||value.timeZone.length>100
    || ![3,7,14,30].includes(value.retain)||typeof value.rootId!=='string') throw createError({statusCode:400,message:'请检查备份频率、时间、时区和保留份数'});
  try {new Intl.DateTimeFormat('en',{timeZone:value.timeZone});}catch{throw createError({statusCode:400,message:'请选择有效的 IANA 时区'});}
  const previous=schedule();
  // Disabling must remain possible even while the destination is offline.
  const destination=!value.enabled&&previous?.rootId===value.rootId?previous.destination:prepareBackupDestination(value.rootId);
  const plan:StoredSchedule={...Object.fromEntries(Object.keys(defaults).map(key=>[key,value[key as keyof BackupSchedule]])) as BackupSchedule,
    id:previous?.id||randomUUID(),revision:randomUUID(),owner:getDeploymentIdentity().id,destination,nextAt:value.enabled?backupScheduleTime(value,now).at:null,lastKey:null,createdAt:previous?.enabled&&value.enabled?previous.createdAt:now};
  writeBackupSetting('schedule',plan);
  for(const task of tasks().filter(t=>t.status==='waiting'&&t.trigger!=='manual')) {
    task.status='skipped';task.phase='plan_changed';task.finishedAt=now;task.errorCode=null;saveTask(task);
  }
  getDatabase().prepare(`INSERT INTO audit_logs(id,actor_user_id,action,target_type,target_id,detail_json) VALUES(?,?,'backup.schedule','backup',?,?)`).run(`audit_${randomUUID().replaceAll('-','')}`,user.id,plan.id,JSON.stringify({enabled:plan.enabled,frequency:plan.frequency,retain:plan.retain}));
  return getBackupSchedule(user);
}
function newTask(trigger:BackupTask['trigger'],plan:StoredSchedule|null,key:string,actorId:string|null,now:number):BackupTask {
  return {id:randomUUID(),key,trigger,status:'waiting',phase:'waiting',createdAt:now,startedAt:null,finishedAt:null,attempts:0,retryAt:now,errorCode:null,backupId:null,sizeBytes:null,filename:null,plan,actorId};
}
export function runBackupScheduleOnce(user:RequestUser,now=Date.now()) {
  requireBackupAdmin(user);const plan=schedule();
  if(!plan)throw createError({statusCode:409,message:'请先保存自动备份设置'});
  const pending=tasks().find(t=>t.trigger!=='manual'&&['waiting','running'].includes(t.status));
  if(pending)return safeTask(pending);
  validateBackupDestination(plan.destination);
  const task=newTask('run_once',plan,randomUUID(),user.id,now);saveTask(task);void tickBackupSchedule();return safeTask(task);
}
export function getBackupTask(user:RequestUser,id:string) {requireBackupAdmin(user);const task=tasks().find(t=>t.id===id);if(!task)throw createError({statusCode:404,message:'备份任务不存在'});return safeTask(task);}
function sourceBytes(path:string):number {
  if(!existsSync(path))return 0;const info=lstatSync(path);if(info.isSymbolicLink())return 0;
  return info.isDirectory()?readdirSync(path).reduce((sum,name)=>sum+sourceBytes(join(path,name)),0):info.size;
}
function checkCapacity(directory:string) {
  const config=getAppConfig();const size=['db','reports','report-notes','thumbnails','config','secrets'].reduce((sum,name)=>sum+sourceBytes(join(config.storageDir,name)),0);
  const source=statfsSync(config.storageDir),target=statfsSync(directory);const margin=32*1024*1024;
  const same=statSync(config.storageDir).dev===statSync(directory).dev;
  if(source.bavail*source.bsize<size*(same?3:2)+margin||target.bavail*target.bsize<size+margin)throw Object.assign(new Error('ENOSPC'),{code:'ENOSPC'});
}
function runWorker(snapshot:BackgroundBackupSnapshot,copied:()=>void,phase:(value:string)=>void):Promise<CreatedBackup> {
  const candidates=[join(process.env.TRIM_APPDEST||process.cwd(),'server/server/backup-worker.mjs'),resolve('.server-dist/server/backup-worker.mjs')];
  const source=resolve('packages/server/workers/backup.ts');
  const bootstrap=`import('tsx/esm/api').then(({tsImport})=>tsImport(${JSON.stringify(pathToFileURL(source).href)},${JSON.stringify(pathToFileURL(resolve('package.json')).href)}));`;
  const worker=existsSync(source)&&process.env.NODE_ENV!=='production'
    ? new Worker(bootstrap,{eval:true,workerData:snapshot})
    :new Worker(candidates.find(path=>existsSync(path))||candidates[0],{workerData:snapshot});
  return awaitBackupWorker(worker,copied,phase);
}
export function pruneAutomaticBackups(plan:StoredSchedule) {
  const owned=automaticBackupCatalog().filter(b=>b.verified&&b.owner===plan.owner&&b.planId===plan.id).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  for(const entry of owned.slice(plan.retain)) {
    let backup;
    try {backup=resolveAutomaticBackup(entry.id);}
    catch(error) {
      // A prior cleanup may have removed the archive before its metadata commit.
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      validateBackupDestination(entry.destination);
      rmSync(join(entry.destination.directory,`${entry.id}.metadata.json`),{force:true});forgetAutomaticBackup(entry.id);continue;
    }
    if(!backup)continue;
    rmSync(backup.path);rmSync(join(backup.destination.directory,`${backup.id}.metadata.json`),{force:true});forgetAutomaticBackup(backup.id);
  }
}
function flushFile(path:string) {const fd=openSync(path,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}
function publish(task:BackupTask,result:CreatedBackup) {
  const destination=task.plan?.destination;if(destination)validateBackupDestination(destination);
  const temporary=join(dirname(result.path),`.${result.id}.partial`);
  if(existsSync(temporary)) {flushFile(temporary);renameSync(temporary,result.path);flushFile(dirname(result.path));}
  if(!existsSync(result.path))throw Object.assign(new Error('ENOENT'),{code:'ENOENT'});
  atomicStorageJson(join(dirname(result.path),`${result.id}.metadata.json`),result);
  const completedTask:BackupTask={...task,status:'succeeded',phase:'completed',finishedAt:Date.now(),backupId:result.id,sizeBytes:result.sizeBytes,filename:result.filename,errorCode:null,snapshot:undefined,result:undefined};
  runInTransaction(getDatabase(),()=>{
    if(task.plan) registerAutomaticBackup({...result,destination:task.plan.destination,owner:task.plan.owner,planId:task.plan.id,verified:true});
    getDatabase().prepare(`INSERT INTO audit_logs(id,actor_user_id,action,target_type,target_id,detail_json)
      VALUES(?,(SELECT id FROM users WHERE id=?),'backup.create','backup',?,?)`)
      .run(`audit_${randomUUID().replaceAll('-','')}`,task.actorId,result.id,JSON.stringify({reason:task.trigger==='manual'?'manual':'scheduled',sizeBytes:result.sizeBytes,taskId:task.id}));
    saveTask(completedTask);
  });
  Object.assign(task,completedTask);
  if(task.plan) {
    try {notify(null);} catch { /* A committed backup remains successful if notification persistence fails. */ }
    try{pruneAutomaticBackups(task.plan);}catch{try{notify('BACKUP_CLEANUP_FAILED');}catch{/* database unavailable */}}
  }
}
async function execute(task:BackupTask):Promise<CreatedBackup|null> {
  if(busy())return null;
  const operation=acquireBackupOperation();activeTasks.add(task.id);
  try {
    task.status='running';task.phase='snapshot';task.startedAt=Date.now();task.attempts++;saveTask(task);
    const directory=task.plan?validateBackupDestination(task.plan.destination):join(getAppConfig().storageDir,'backups','full');
    mkdirSync(directory,{recursive:true,mode:0o700});
    operation.snapshot(true);checkCapacity(directory);
    const snapshot=prepareBackgroundBackup(task.trigger==='manual'?'manual':'scheduled',directory,task.plan?.destination);
    task.snapshot=snapshot;saveTask(task);
    const result=await runWorker(snapshot,()=>operation.snapshot(false),phase=>{task.phase=phase;saveTask(task);});
    task.result=result;task.phase='publishing';saveTask(task);
    publish(task,result);return result;
  } catch(error) {
    const code=String((error as {data?:{code?:string};code?:string}).data?.code||(error as NodeJS.ErrnoException).code||'BACKUP_FAILED');
    task.errorCode=code in backupErrorText?code:'BACKUP_FAILED';task.status='failed';task.phase='failed';task.finishedAt=Date.now();
    if(task.snapshot) {try{rmSync(task.snapshot.stagingRoot,{recursive:true,force:true});rmSync(join(task.snapshot.directory,`.${task.snapshot.id}.partial`),{force:true});}catch{/* cleanup only this task */}}
    // A verified, published file survives database/audit errors and can be reconciled on restart.
    if(!task.result)delete task.snapshot;
    if(task.trigger!=='manual'&&['EIO'].includes(code)&&task.attempts<=3&&!task.result){task.status='waiting';task.phase='retrying';task.retryAt=Date.now()+[10,30,60][task.attempts-1]*60000;}
    saveTask(task);if(task.trigger!=='manual')notify(task.errorCode);return null;
  } finally {
    operation.release();activeTasks.delete(task.id);
    if(process.env.DISABLE_JOB_RUNNER!=='true'&&!storageMigrationPaused())kickIndicatorNormalizationTaskRunner();
  }
}
export async function createManualBackgroundBackup(user:RequestUser) {
  requireBackupAdmin(user);
  if(busy())throw createError({statusCode:409,message:'仍有写入或后台任务正在执行，请稍后重试备份'});
  const task=newTask('manual',null,randomUUID(),user.id,Date.now());saveTask(task);
  const result=await execute(task);
  if(!result)throw createError({statusCode:503,message:backupErrorText[task.errorCode||'BACKUP_FAILED']});
  return result;
}
export function recoverBackupTasks() {
  for(const task of tasks()) {
    if(activeTasks.has(task.id))continue;
    if(task.result && task.status!=='succeeded') {
      try{const path=existsSync(task.result.path)?task.result.path:join(dirname(task.result.path),`.${task.result.id}.partial`);ensureBackupValidationPassed(validateBackupArchivePath(path));publish(task,task.result);continue;}catch{/* disk offline: do not publish success */}
    }
    if(task.status!=='running')continue;
    if(task.snapshot) {try{rmSync(task.snapshot.stagingRoot,{recursive:true,force:true});rmSync(join(task.snapshot.directory,`.${task.snapshot.id}.partial`),{force:true});}catch{/* unavailable disk remains untouched */}}
    task.status='interrupted';task.phase='interrupted';task.errorCode='BACKUP_INTERRUPTED';task.finishedAt=Date.now();delete task.snapshot;saveTask(task);if(task.trigger!=='manual')notify('BACKUP_INTERRUPTED');
  }
}
export async function tickBackupSchedule(now=Date.now()) {
  if(ticking||getAppConfig().storageError||storageMigrationPaused())return;
  ticking=true;
  try {
    const plan=schedule();
    if(plan?.enabled && plan.nextAt!==null && plan.nextAt<=now) {
      const due=backupScheduleTime(plan,now,'latest'),key=`${plan.id}:${plan.revision}:${due.key}`;
      for(const old of tasks().filter(t=>t.status==='waiting'&&t.trigger==='scheduled'&&t.plan?.id===plan.id&&t.key!==key)){old.status='skipped';old.phase='superseded';old.finishedAt=now;saveTask(old);}
      if(plan.lastKey!==due.key && !tasks().some(t=>t.key===key))saveTask(newTask('scheduled',plan,key,null,now));
      plan.lastKey=due.key;plan.nextAt=backupScheduleTime(plan,now).at;writeBackupSetting('schedule',plan);
    }
    const task=tasks().filter(t=>t.status==='waiting'&&t.retryAt<=now).sort((a,b)=>a.createdAt-b.createdAt)[0];
    if(task && !activeTasks.has(task.id)) {
      if(task.attempts===0&&now-task.createdAt>6*3600000){task.status='skipped';task.phase='skipped';task.finishedAt=now;task.errorCode='BACKUP_BUSY_TIMEOUT';saveTask(task);notify(task.errorCode);}
      else if(!busy())await execute(task);
    }
    if(plan?.enabled) {
      const success=tasks().find(t=>t.trigger!=='manual'&&t.status==='succeeded');
      if(now-(success?.finishedAt||plan.createdAt)>(plan.frequency==='daily'?2:9)*86400000)notify('BACKUP_STALE');
    }
  } finally {ticking=false;}
}
export function startBackupScheduler() {if(timer)return;recoverBackupTasks();void tickBackupSchedule().catch(()=>notify('BACKUP_FAILED'));timer=setInterval(()=>{void tickBackupSchedule().catch(()=>notify('BACKUP_FAILED'));},60000);timer.unref();}
export function stopBackupScheduler() {if(timer)clearInterval(timer);timer=null;}
