import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, renameSync, statSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { closeDatabaseForTests, getDatabase } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { backupScheduleTime } from '../services/backup-clock';
import { saveBackupSchedule,getBackupSchedule,runBackupScheduleOnce,tickBackupSchedule,createManualBackgroundBackup,recoverBackupTasks,listBackupNotifications,updateBackupNotification } from '../services/backup-schedule.service';
import { prepareBackupDestination,validateBackupDestination,automaticBackupCatalog } from '../services/backup-destination.service';
import { listBackups,validateBackup,getBackupDownload,createFullBackup,preflightStoredBackup,restoreBackup } from '../services/records.service';
import { acquireBackupOperation,backupOperationActive,backupSnapshotActive,trackBackupMutation,finishBackupMutation } from '../utils/backup-state';
import { readBackupSetting,writeBackupSetting } from '../utils/backup-settings';
const admin:RequestUser={id:'synthetic-backup-owner',displayName:'Synthetic',provider:'development',authenticated:true,isAdmin:true,isGatewayAdmin:true};
const settings={enabled:true,frequency:'daily' as const,weekday:0,time:'02:00',timeZone:'Asia/Shanghai',retain:3 as const,rootId:'default'};
function environment(){
 const storage=mkdtempSync(join(tmpdir(),'scheduled-backup-')),external=mkdtempSync(join(tmpdir(),'scheduled-destination-'));
 const previous={STORAGE_DIR:process.env.STORAGE_DIR,IMPORT_ROOTS:process.env.IMPORT_ROOTS,NODE_ENV:process.env.NODE_ENV,DISABLE_JOB_RUNNER:process.env.DISABLE_JOB_RUNNER,AUTH_MODE:process.env.AUTH_MODE,TRIM_DATA_ACCESSIBLE_PATHS:process.env.TRIM_DATA_ACCESSIBLE_PATHS};
 process.env.STORAGE_DIR=storage;process.env.IMPORT_ROOTS=external;process.env.NODE_ENV='development';process.env.DISABLE_JOB_RUNNER='true';
 getDatabase().prepare("INSERT INTO users(id,display_name,is_gateway_admin) VALUES(?,'Synthetic',1)").run(admin.id);
 return {storage,external,close(){closeDatabaseForTests();for(const [key,value]of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}rmSync(storage,{recursive:true,force:true});rmSync(external,{recursive:true,force:true});}};
}
async function settled(){for(let i=0;i<1000;i++){if(!backupOperationActive())return;await new Promise(r=>setTimeout(r,10));}throw Error('backup timeout');}
test('daily/weekly clock uses fixed zones and handles spring gaps and repeated autumn minutes once',()=>{
 const timing={...settings,timeZone:'America/New_York',time:'02:30'};
 assert.equal(new Date(backupScheduleTime(timing,Date.parse('2026-03-08T05:00:00Z')).at).toISOString(),'2026-03-08T07:00:00.000Z');
 const autumn={...timing,time:'01:30'};
 assert.equal(new Date(backupScheduleTime(autumn,Date.parse('2026-11-01T04:00:00Z')).at).toISOString(),'2026-11-01T05:30:00.000Z');
 assert.equal(new Date(backupScheduleTime(autumn,Date.parse('2026-11-01T05:31:00Z')).at).toISOString(),'2026-11-02T06:30:00.000Z');
 assert.equal(new Date(backupScheduleTime({...settings,frequency:'weekly',weekday:1},Date.parse('2026-12-20T20:00:00Z')).at).toISOString(),'2026-12-27T18:00:00.000Z'); // next Monday 02:00 Shanghai
});
test('configuration defaults off, administrator-only, validates input and keeps existing database schema',()=>{
 const env=environment();try{
  assert.equal(getBackupSchedule(admin).settings.enabled,false);
  assert.throws(()=>getBackupSchedule({...admin,isAdmin:false,isGatewayAdmin:false}),/管理员/);
  assert.throws(()=>saveBackupSchedule(admin,{...settings,time:'25:00'}));
  assert.throws(()=>saveBackupSchedule(admin,{...settings,timeZone:'Invalid/Zone'}));
  const saved=saveBackupSchedule(admin,settings,Date.parse('2026-12-20T12:00:00Z'));
  assert.equal(saved.nextAt,Date.parse('2026-12-20T18:00:00Z'));assert.equal(saved.settings.retain,3);
 }finally{env.close();}
});
test('external destination is dedicated and rejects missing markers, changed mount and nested storage',()=>{
 const env=environment();try{
  const state=getBackupSchedule(admin),root=state.roots.find(r=>r.id!=='default')!;
  const dest=prepareBackupDestination(root.id);assert.ok(dest.directory.startsWith(realpathSync(env.external)));assert.equal(statSync(dest.directory).mode&0o777,0o700);
  assert.throws(()=>validateBackupDestination({...dest,device:dest.device+1}));
  rmSync(join(dest.directory,'.backup-destination'));assert.throws(()=>validateBackupDestination(dest));
  assert.throws(()=>prepareBackupDestination('untrusted'));
  process.env.IMPORT_ROOTS=env.storage;assert.throws(()=>prepareBackupDestination(getBackupSchedule(admin).roots.find(r=>r.id!=='default')!.id));
 }finally{env.close();}
});
test('real background full backup releases snapshot barrier, validates, restores originals/config/keys and preserves manual backups',async()=>{
 const env=environment();try{
  for(const [dir,name] of [['reports','synthetic.txt'],['report-notes','synthetic.txt'],['config','synthetic.json'],['secrets','synthetic.bin']]){mkdirSync(join(env.storage,dir),{recursive:true});writeFileSync(join(env.storage,dir,name),'synthetic');}
  getDatabase().prepare("INSERT INTO health_members(id,display_name,created_by) VALUES('synthetic-member','Synthetic',?)").run(admin.id);
  getDatabase().prepare("INSERT INTO reports(id,member_id,created_by,report_type,title,status) VALUES('synthetic-report','synthetic-member',?,'exam','Synthetic','ready')").run(admin.id);
  getDatabase().prepare("INSERT INTO report_pages(id,report_id,page_number,original_name,storage_path,mime_type,file_size,sha256) VALUES('synthetic-page','synthetic-report',1,'synthetic.txt','reports/synthetic.txt','text/plain',9,'synthetic')").run();
  const manual=await createManualBackgroundBackup(admin);assert.equal(validateBackup(admin,manual.id).valid,true);
  const root=getBackupSchedule(admin).roots.find(r=>r.id!=='default')!;
  saveBackupSchedule(admin,{...settings,enabled:false,rootId:root.id});
  for(let i=0;i<4;i++){runBackupScheduleOnce(admin);await settled();}
  assert.equal(backupSnapshotActive(),false);
  const state=getBackupSchedule(admin);assert.equal(state.latest?.status,'succeeded',JSON.stringify(state.latest));
  const catalog=automaticBackupCatalog();assert.equal(catalog.length,3);assert.ok(existsSync(manual.path));
  const backup=catalog[0];assert.equal(validateBackup(admin,backup.id).valid,true);assert.equal(getBackupDownload(admin,backup.id).path,backup.path);
  assert.ok(listBackups(admin).some(b=>b.id===backup.id&&b.reason==='scheduled'));
  const extracted=join(env.external,'verify');mkdirSync(extracted);execFileSync('tar',['-xzf',backup.path,'-C',extracted]);
  for(const [dir,name]of [['reports','synthetic.txt'],['report-notes','synthetic.txt'],['config','synthetic.json'],['secrets','synthetic.bin']])assert.equal(readFileSync(join(extracted,dir,name),'utf8'),'synthetic');
  writeFileSync(join(env.storage,'reports','synthetic.txt'),'changed');
  const plan=preflightStoredBackup(admin,backup.id);restoreBackup(admin,backup.id,plan.token);
  assert.equal(readFileSync(join(env.storage,'reports','synthetic.txt'),'utf8'),'synthetic');
  assert.equal(getBackupSchedule(admin).settings.enabled,false);
  assert.equal(getDatabase().prepare("SELECT title FROM reports WHERE id='synthetic-report'").get()?.title,'Synthetic');
 }finally{env.close();}
});
test('missed schedules catch up once, clock rollback does not repeat and busy tasks stay waiting',async()=>{
 const env=environment();try{
  saveBackupSchedule(admin,settings,Date.parse('2026-12-01T00:00:00Z'));
  const lock=acquireBackupOperation();
  try{
    const now=Date.parse('2026-12-20T20:00:00Z');await tickBackupSchedule(now);await tickBackupSchedule(now);await tickBackupSchedule(now-60000);
    const history=readBackupSetting<any[]>('tasks')!;assert.equal(history.length,1);assert.equal(history[0].status,'waiting');assert.match(history[0].key,/2026-12-21$/);
    await tickBackupSchedule(now+7*3600000);assert.equal(readBackupSetting<any[]>('tasks')![0].status,'skipped');
  }finally{lock.release();}
 }finally{env.close();}
});
test('failed backup preserves old archives, notifications are admin-only/deduplicated and interrupted tasks recover',async()=>{
 const env=environment();try{
  const manual=createFullBackup(admin);saveBackupSchedule(admin,{...settings,enabled:false});
  const dest=(readBackupSetting<any>('schedule')).destination;rmSync(join(dest.directory,'.backup-destination'));
  assert.throws(()=>runBackupScheduleOnce(admin));assert.ok(existsSync(manual.path));
  writeBackupSetting('tasks',[{id:'synthetic-task',status:'running',phase:'copying',trigger:'scheduled',createdAt:Date.now(),startedAt:Date.now(),finishedAt:null,plan:null}]);
  recoverBackupTasks();recoverBackupTasks();assert.equal(getBackupSchedule(admin).latest?.status,'interrupted');
  assert.equal(listBackupNotifications({...admin,isAdmin:false,isGatewayAdmin:false}).length,0);
  const notices=listBackupNotifications(admin);assert.equal(notices.length,1);assert.match(String(notices[0].message),/中断/);
  updateBackupNotification(admin,String(notices[0].id),'read');assert.equal(listBackupNotifications(admin)[0].status,'read');
  trackBackupMutation(env);try{await assert.rejects(createManualBackgroundBackup(admin),/正在执行/);}finally{finishBackupMutation(env);}
 }finally{env.close();}
});

test('low space fails without pruning a successful archive, allowing a disabled schedule on an offline directory',async t=>{
 const env=environment();try{
  const manual=createFullBackup(admin);saveBackupSchedule(admin,{...settings,enabled:false});
  t.mock.method(fs,'statfsSync',()=>({bavail:0,bsize:4096}));syncBuiltinESMExports();
  runBackupScheduleOnce(admin);await settled();
  assert.equal(getBackupSchedule(admin).latest?.status,'failed');assert.equal(getBackupSchedule(admin).latest?.errorCode,'ENOSPC');
  assert.ok(existsSync(manual.path));assert.equal(listBackupNotifications(admin).length,1);
  const destination=readBackupSetting<any>('schedule').destination;rmSync(join(destination.directory,'.backup-destination'));
  assert.doesNotThrow(()=>saveBackupSchedule(admin,{...settings,enabled:false}));
  assert.throws(()=>runBackupScheduleOnce(admin));
 }finally{t.mock.restoreAll();syncBuiltinESMExports();env.close();}
});
test('configuration changes cancel queued runs and administrator notifications can be archived',async()=>{
 const env=environment();try{
  saveBackupSchedule(admin,settings);
  const lock=acquireBackupOperation();try{runBackupScheduleOnce(admin);saveBackupSchedule(admin,{...settings,enabled:false});assert.equal(getBackupSchedule(admin).latest?.phase,'plan_changed');}finally{lock.release();}
  writeBackupSetting('notice',{code:'EIO',at:123,read:[]});updateBackupNotification(admin,'backup_notice_123','archived');assert.equal(listBackupNotifications(admin).length,0);
 }finally{env.close();}
});

test('compiled production worker creates a compatible full archive without a TypeScript loader',async t=>{
 if(!existsSync(join(process.cwd(),'.server-dist/server/backup-worker.mjs'))){t.skip('requires npm run build');return;}
 const env=environment();try{
  process.env.NODE_ENV='production';const backup=await createManualBackgroundBackup(admin);assert.equal(validateBackup(admin,backup.id).valid,true);
 }finally{env.close();}
});
test('HTTP schedule APIs enforce administrator permission, expose safe progress and manual creation keeps completed-201 semantics',async()=>{
 const env=environment();try{
  const {H3}=await import('h3');const {default:onError}=await import('../error-handler');
  const {default:read}=await import('../routes/api/backups/schedule.get');
  const {default:save}=await import('../routes/api/backups/schedule.put');
  const {default:run}=await import('../routes/api/backups/schedule/run.post');
  const {default:progress}=await import('../routes/api/backups/tasks/[id].get');
  const {default:manual}=await import('../routes/api/backups.post');
  let actor=admin;const app=new H3({onError});app.use(event=>{event.context.requestUser=actor;});
  app.get('/api/backups/schedule',read);app.put('/api/backups/schedule',save);app.post('/api/backups/schedule/run',run);app.get('/api/backups/tasks/:id',progress);app.post('/api/backups',manual);
  actor={...admin,isAdmin:false,isGatewayAdmin:false};assert.equal((await app.request('http://localhost/api/backups/schedule')).status,403);
  assert.equal((await app.request('http://localhost/api/backups/schedule/run',{method:'POST'})).status,403);
  actor=admin;
  assert.equal((await app.request('http://localhost/api/backups/schedule',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({...settings,enabled:false})})).status,200);
  const queued=await app.request('http://localhost/api/backups/schedule/run',{method:'POST'});assert.equal(queued.status,202);const task=(await queued.json()).data;
  const polled=await app.request(`http://localhost/api/backups/tasks/${task.id}`);assert.equal(polled.status,200);
  const safe=(await polled.json()).data;assert.equal('snapshot'in safe,false);assert.equal('plan'in safe,false);assert.equal('actorId'in safe,false);
  await settled();
  const created=await app.request('http://localhost/api/backups',{method:'POST'});assert.equal(created.status,201);
  const backup=(await created.json()).data;assert.ok(backup.id);assert.equal('path'in backup,false);assert.equal(validateBackup(admin,backup.id).valid,true);
 }finally{await settled();env.close();}
});

for(const mode of ['fnos','local'] as const)test(`${mode} configuration uses its authorized external destination and isolated backup worker`,async t=>{
 if(!existsSync(join(process.cwd(),'.server-dist/server/backup-worker.mjs'))){t.skip('requires npm run build');return;}
 const env=environment();try{
  process.env.NODE_ENV='production';process.env.AUTH_MODE=mode;
  process.env.TRIM_DATA_ACCESSIBLE_PATHS=env.external;
  if(mode==='fnos')delete process.env.IMPORT_ROOTS;
  const root=getBackupSchedule(admin).roots.find(r=>r.id!=='default')!;assert.ok(root);
  saveBackupSchedule(admin,{...settings,enabled:false,rootId:root.id});runBackupScheduleOnce(admin);await settled();
  const state=getBackupSchedule(admin);assert.equal(state.latest?.status,'succeeded',JSON.stringify(state.latest));
  assert.equal(state.deployment,mode==='fnos'?'fnos':'docker');assert.equal(validateBackup(admin,state.latest!.backupId!).valid,true);
 }finally{env.close();}
});
test('restart revalidates an unpublished verified archive before atomic publication and never publishes corruption',async()=>{
 const env=environment();try{
  const first=await createManualBackgroundBackup(admin);
  const finished=readBackupSetting<any[]>('tasks')![0];
  const temporary=join(env.storage,'backups','full',`.${first.id}.partial`);
  renameSync(first.path,temporary);rmSync(join(env.storage,'backups','full',`${first.id}.metadata.json`));
  writeBackupSetting('tasks',[{...finished,status:'running',phase:'publishing',result:first}]);
  recoverBackupTasks();assert.equal(getBackupSchedule(admin).latest?.status,'succeeded');assert.ok(existsSync(first.path));assert.equal(validateBackup(admin,first.id).valid,true);
  const second=await createManualBackgroundBackup(admin);
  const secondTask=readBackupSetting<any[]>('tasks')![0];
  const bad=join(env.storage,'backups','full',`.${second.id}.partial`);renameSync(second.path,bad);writeFileSync(bad,'synthetic-corruption');rmSync(join(env.storage,'backups','full',`${second.id}.metadata.json`));
  writeBackupSetting('tasks',[{...secondTask,status:'running',phase:'publishing',result:second}]);
  recoverBackupTasks();assert.equal(getBackupSchedule(admin).latest?.status,'interrupted');assert.equal(existsSync(second.path),false);assert.ok(existsSync(first.path));assert.equal(validateBackup(admin,first.id).valid,true);
 }finally{env.close();}
});

test('a stalled backup releases its barrier after termination so queued OCR and AI can be claimed', async () => {
  const {Worker} = await import('node:worker_threads');
  const {awaitBackupWorker} = await import('../services/backup-worker-lifecycle');
  const {claimNextJob} = await import('../services/job-runner.service');
  const env = environment();
  try {
    const db = getDatabase();
    db.prepare("INSERT INTO health_members(id,display_name,created_by) VALUES('timeout-member','Synthetic',?)").run(admin.id);
    db.prepare("INSERT INTO reports(id,member_id,created_by,report_type,title,status) VALUES('timeout-report','timeout-member',?,'exam','Synthetic','processing')").run(admin.id);
    for (const type of ['ocr','ai_extract']) db.prepare("INSERT INTO processing_jobs(id,report_id,job_type,pipeline_version,deduplication_key) VALUES(?,'timeout-report',?,'upload-v1',?)").run(`timeout-${type}`,type,`timeout-${type}`);
    const operation = acquireBackupOperation(); operation.snapshot(true);
    assert.equal(claimNextJob(),null);
    const worker = new Worker('setInterval(() => {}, 1000)',{eval:true});
    const pending = awaitBackupWorker(worker,()=>operation.snapshot(false),()=>{}, {snapshotMs:100,totalMs:1000}).finally(()=>operation.release());
    await assert.rejects(pending,{code:'BACKUP_SNAPSHOT_TIMEOUT'});
    assert.equal(worker.threadId,-1); assert.equal(backupOperationActive(),false);
    assert.equal(claimNextJob()?.jobType,'ocr');
    assert.equal(claimNextJob()?.jobType,'ai_extract');
  } finally {env.close();}
});
