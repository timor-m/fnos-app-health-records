import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getDatabase, closeDatabaseForTests } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { createUpload } from '../services/upload.service';
import { saveAiSettings } from '../services/ai-settings.service';
import { previewAiBatchMaintenance, queueAiBatchMaintenance } from '../services/ai-batch-maintenance.service';

const admin: RequestUser = { id: 'batch-admin', displayName: 'Synthetic', provider: 'local', authenticated: true, isAdmin: true, isGatewayAdmin: false };
function setup() {
  const previous = process.env.STORAGE_DIR;
  const dir = mkdtempSync(join(tmpdir(), 'ai-batch-'));
  process.env.STORAGE_DIR = dir;
  const db = getDatabase();
  db.exec(`INSERT INTO users(id,display_name) VALUES('batch-admin','Synthetic');
    INSERT INTO health_members(id,display_name,created_by) VALUES('member','Synthetic','batch-admin'),('other','Synthetic','batch-admin');
    INSERT INTO member_permissions(member_id,user_id,permission,granted_by) VALUES('member','batch-admin','manager','batch-admin'),('other','batch-admin','manager','batch-admin');`);
  saveAiSettings({ enabled: true, baseUrl: 'https://synthetic.invalid/v1', textModel: 'synthetic', apiKey: 'synthetic-key' });
  function report(state: 'failed' | 'completed' | 'queued' = 'failed', memberId = 'member') {
    const upload = createUpload(admin, memberId, [{ originalName: 'synthetic.png', data: Buffer.from([137,80,78,71,13,10,26,10,1]) }]);
    db.prepare("UPDATE processing_jobs SET status='completed' WHERE report_id=?").run(upload.reportId);
    const ocr = db.prepare("SELECT id,page_id AS pageId FROM processing_jobs WHERE report_id=? AND job_type='ocr'").get(upload.reportId)!;
    db.prepare("INSERT INTO ocr_results(id,job_id,page_id,engine,model_version,lines_json,text_length) VALUES(?,?,?,'synthetic','synthetic','[]',12)").run('ocr-'+upload.reportId, ocr.id, ocr.pageId);
    const jobId = 'ai-'+upload.reportId;
    db.prepare("INSERT INTO processing_jobs(id,report_id,job_type,status,pipeline_version,deduplication_key) VALUES(?,?,'ai_extract',?,'synthetic',?)").run(jobId,upload.reportId,state,jobId);
    db.prepare("UPDATE reports SET status='ready',title='Synthetic saved title' WHERE id=?").run(upload.reportId);
    return { id: upload.reportId, jobId };
  }
  return { db, report, cleanup() { closeDatabaseForTests(); if (previous === undefined) delete process.env.STORAGE_DIR; else process.env.STORAGE_DIR = previous; rmSync(dir,{recursive:true,force:true}); } };
}
const input = (mode = 'failed') => ({ memberId: 'member', mode });

test('failed mode ignores successful later batches, active jobs, local failures, empty OCR, trash, other members and unfinished page appends', () => {
  const {db,report,cleanup} = setup();
  try {
    const failed = report(); const success = report('completed'); const active = report('queued');
    const local = report(); const empty = report(); const trash = report(); const other = report('failed','other'); const append = report();
    db.prepare("UPDATE processing_jobs SET status='failed' WHERE report_id=? AND job_type='ocr'").run(local.id);
    db.prepare('UPDATE ocr_results SET text_length=0 WHERE id=?').run('ocr-'+empty.id);
    db.prepare("UPDATE reports SET status='trashed' WHERE id=?").run(trash.id);
    db.prepare("INSERT INTO report_page_appends(id,report_id,actor_id,provider,request_key,manifest_hash,base_version,state) VALUES('append',?,'batch-admin','local','append','synthetic',1,'uploading')").run(append.id);
    const historical = report();
    db.prepare("INSERT INTO processing_jobs(id,report_id,job_type,status,pipeline_version,deduplication_key) VALUES('later',?,'ai_extract','completed','manual-ai-v1',?)").run(historical.id,historical.id+':ai_extract:manual:later');
    const preview = previewAiBatchMaintenance(admin,input());
    assert.deepEqual(preview.reportIds,[failed.id]);
    assert.equal(preview.skipped.active,1); assert.equal(preview.skipped.localFailed,1); assert.equal(preview.skipped.noText,1); assert.equal(preview.skipped.pageAppend,1); assert.equal(preview.skipped.notFailed,2);
    const result = queueAiBatchMaintenance(admin,{...input(),reportIds:[...preview.reportIds,other.id,trash.id,success.id,active.id],requestKey:'synthetic-failed-request'});
    assert.equal(result.queued,1); assert.equal(result.skipped,4);
    assert.equal(db.prepare('SELECT status FROM processing_jobs WHERE id=?').get(failed.jobId)!.status,'queued');
    assert.equal(db.prepare('SELECT status FROM processing_jobs WHERE id=?').get(other.jobId)!.status,'failed');
  } finally { cleanup(); }
});

test('all mode covers reports beyond a list page, preserves saved data and replays the same receipt even after jobs finish', () => {
  const {db,report,cleanup} = setup();
  try {
    const reports = Array.from({length:26},() => report('completed'));
    const failed = report();
    db.prepare("UPDATE processing_jobs SET pipeline_version='page-append-v1' WHERE id=?").run(reports[0]!.jobId);
    db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,unit) VALUES('saved-observation',?,'Synthetic','Synthetic','Synthetic')").run(reports[0]!.id);
    const before = db.prepare('SELECT * FROM observations').all();
    const preview = previewAiBatchMaintenance(admin,input('all'));
    assert.equal(preview.eligible,27);
    const newlyAdded = report('completed');
    db.prepare("UPDATE processing_jobs SET status='queued' WHERE id=?").run(reports[1]!.jobId);
    const body = {...input('all'),reportIds:preview.reportIds,requestKey:'synthetic-all-request'};
    const result = queueAiBatchMaintenance(admin,body);
    assert.equal(result.queued,26); assert.equal(result.skipped,1);
    const count = db.prepare('SELECT COUNT(*) AS n FROM processing_jobs').get()!.n;
    assert.deepEqual(db.prepare('SELECT * FROM observations').all(),before);
    assert.equal(db.prepare('SELECT title FROM reports WHERE id=?').get(reports[0]!.id)!.title,'Synthetic saved title');
    assert.equal(db.prepare('SELECT status FROM processing_jobs WHERE id=?').get(failed.jobId)!.status,'queued');
    assert.equal(db.prepare('SELECT status FROM processing_jobs WHERE id=?').get(newlyAdded.jobId)!.status,'completed');
    db.prepare("UPDATE processing_jobs SET status='completed'").run();
    assert.deepEqual(queueAiBatchMaintenance(admin,body),result);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM processing_jobs').get()!.n,count);
    assert.throws(() => queueAiBatchMaintenance(admin,{...body,mode:'failed'}), (e:any) => e.statusCode===409);
  } finally { cleanup(); }
});

test('validates configuration, administrator and member permissions and rolls back the whole batch on a persistence failure', () => {
  const {db,report,cleanup} = setup();
  try {
    const a=report(); const b=report();
    for (const provider of ['local','fnos_gateway','development'] as const) {
      assert.equal(previewAiBatchMaintenance({...admin,provider},input()).eligible,2);
      assert.throws(() => previewAiBatchMaintenance({...admin,provider,isAdmin:false},input()),(e:any)=>e.statusCode===403);
    }
    assert.throws(()=>previewAiBatchMaintenance(admin,{...input(),mode:'invalid'}),(e:any)=>e.statusCode===400);
    db.exec("UPDATE member_permissions SET permission='viewer' WHERE member_id='member'");
    assert.throws(()=>previewAiBatchMaintenance(admin,input()),(e:any)=>e.statusCode===403);
    db.exec("UPDATE member_permissions SET permission='manager' WHERE member_id='member'");
    db.exec(`CREATE TRIGGER synthetic_failure BEFORE INSERT ON processing_job_events WHEN NEW.job_id='${b.jobId}' AND NEW.event_type='manual_retry' BEGIN SELECT RAISE(ABORT,'synthetic persistence failure'); END;`);
    const body={...input(),reportIds:[a.id,b.id],requestKey:'synthetic-rollback-request'};
    assert.throws(()=>queueAiBatchMaintenance(admin,body),/synthetic persistence failure/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM processing_jobs WHERE job_type='ai_extract' AND status='queued'").get()!.n,0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM health_workflow_requests WHERE scope='maintenance.ai-batch'").get()!.n,0);
    db.exec('DROP TRIGGER synthetic_failure');
    saveAiSettings({enabled:false});
    assert.throws(()=>previewAiBatchMaintenance(admin,input()),(e:any)=>e.statusCode===409);
    assert.throws(()=>queueAiBatchMaintenance(admin,body),(e:any)=>e.statusCode===409);
  } finally { cleanup(); }
});

test('batch requires a fresh preview when the original image destination changes',()=>{
 const {report,cleanup}=setup();
 try {
   report();
   saveAiSettings({originalReadEnabled:true,visionModel:'first-vision'});
   const preview=previewAiBatchMaintenance(admin,input());
   assert.match(preview.originalReadTarget || '', /first-vision/);
   const request={...input(),reportIds:preview.reportIds,requestKey:'synthetic-vision-request'};
   assert.throws(()=>queueAiBatchMaintenance(admin,request),/重新预览/);
   saveAiSettings({visionModel:'second-vision',originalReadEnabled:true});
   assert.throws(()=>queueAiBatchMaintenance(admin,{...request,originalReadTarget:preview.originalReadTarget}),/重新预览/);
   const updated=previewAiBatchMaintenance(admin,input());
   assert.equal(queueAiBatchMaintenance(admin,{...request,originalReadTarget:updated.originalReadTarget}).queued,1);
 } finally { cleanup(); }
});
