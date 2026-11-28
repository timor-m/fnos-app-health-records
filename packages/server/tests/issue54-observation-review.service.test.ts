import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {getDatabase,closeDatabaseForTests} from '../database/client';
import type {RequestUser} from '../domain/request-user';
import {parseReferenceBounds} from '../../shared/reference-bounds';
import {observationReferenceSuggestion} from '../services/observation-reference-suggestion.service';
import {reviewObservations} from '../services/observation-batch-review.service';
import {readObservationDisplayOrder,saveObservationDisplayOrder} from '../services/observation-display-order.service';
import {getReportDetail} from '../services/records.service';
import {normalizeReportObservations,ensureBuiltinIndicatorCatalog} from '../services/indicator-normalization.service';
import {updateManualObservation} from '../services/observation-field-overrides.service';
import {buildDuplicateSnapshot} from '../services/report-duplicate-snapshot.service';
import {listManualReportFieldKeys} from '../services/report-field-overrides.service';

const user:RequestUser={id:'owner',displayName:'Synthetic',provider:'development',authenticated:true,isGatewayAdmin:false};
function fixture(run:(db:ReturnType<typeof getDatabase>)=>void){
 const previous=process.env.STORAGE_DIR,directory=mkdtempSync(join(tmpdir(),'issue54-'));process.env.STORAGE_DIR=directory;
 try{
  const db=getDatabase();db.exec(`INSERT INTO users(id,display_name) VALUES('owner','Synthetic'),('viewer','Synthetic'),('stranger','Synthetic');
   INSERT INTO health_members(id,display_name,created_by) VALUES('member','Synthetic','owner');
   INSERT INTO member_permissions(member_id,user_id,permission,granted_by) VALUES('member','owner','manager','owner'),('member','viewer','viewer','owner');
   INSERT INTO reports(id,member_id,created_by,title,report_type,status,report_issued_at) VALUES('report','member','owner','Synthetic','laboratory','ready','2026-01-01'),('other','member','owner','Synthetic','laboratory','ready',NULL);
   INSERT INTO report_pages(id,report_id,page_number,original_name,mime_type,storage_path,file_size,sha256) VALUES('p1','report',1,'synthetic.png','image/png','synthetic.png',1,'synthetic1'),('p2','report',2,'synthetic.png','image/png','synthetic.png',1,'synthetic2');`);
  const insert=db.prepare(`INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,unit,reference_text,evidence_json) VALUES(?,?,?,?,?,?,?,?)`);
  for(const [id,page] of [['a','p1'],['b','p1'],['c','p2'],['d','p2']])insert.run(id,'report','合成项目'+id,'3',3,'mg/L','0-10',JSON.stringify([{pageId:page,pageNumber:page==='p1'?1:2,quote:`合成项目${id} | 3 | mg/L | 0-10`}]));
  insert.run('foreign','other','合成其他项目','3',3,null,null,'[]');
  run(db);
 }finally{closeDatabaseForTests();if(previous===undefined)delete process.env.STORAGE_DIR;else process.env.STORAGE_DIR=previous;rmSync(directory,{recursive:true,force:true});}
}
const version=()=>Number(getDatabase().prepare("SELECT source_version AS v FROM reports WHERE id='report'").get()!.v);
const batch=(ids:string[],expected=version())=>reviewObservations(user,'report',{observationIds:ids,expectedSourceVersion:expected});
const save=(pages:Record<string,string[]>,revision=readObservationDisplayOrder('report').revision)=>saveObservationDisplayOrder(user,'report',{pages,expectedSourceVersion:version(),expectedOrderRevision:revision});

test('reference parsing accepts complete numeric ranges and limits, preserving zero/negative/scientific values and rejecting ambiguity',()=>{
 for(const [text,expected] of [['0-1',{low:0,high:1}],['－2.5～－0.5',{low:-2.5,high:-.5}],['.1—.9',{low:.1,high:.9}],['1e-3 至 2e-3',{low:.001,high:.002}],['≤ 0',{low:null,high:0}],['>=-1',{low:-1,high:null}],['小于 3',{low:null,high:3}]] as const)assert.deepEqual(parseReferenceBounds(text),expected,text);
 for(const text of ['1-0','阴性','男:0-1 女:1-2','0-1 或 3-4','2020-2024','目标 0-1','0-1 mg/L','1 2','参考上限见附页','1--2','1e999-2e999'])assert.equal(parseReferenceBounds(text),null,text);
});

test('suggestions verify original reference evidence and never override manual, conflicting or low-confidence boundaries',()=>{
 const raw={referenceLow:null,referenceHigh:null,referenceText:'0-10',hasAiExtraction:1,evidenceJson:JSON.stringify([{pageNumber:1,quote:'合成项目 | 3 | 0-10'}])};
 assert.deepEqual(observationReferenceSuggestion(raw),{low:0,high:10});
 assert.equal(observationReferenceSuggestion({...raw,evidenceJson:'[]'}),null);
 assert.equal(observationReferenceSuggestion({...raw,manualReviewed:true}),null);
 assert.equal(observationReferenceSuggestion({...raw,referenceLow:2}),null);
 assert.equal(observationReferenceSuggestion({...raw,evidenceJson:JSON.stringify([{quote:'合成项目 | 3 | 0-10',ocrReferenceConfidence:.4}])}),null);
 assert.equal(observationReferenceSuggestion({...raw,evidenceJson:JSON.stringify([{quote:'合成项目 | 3 | 0-10',table:{sourceMap:{reference:{text:'0-9',headerText:'参考范围',sourceLineIds:['ref']}}}}])}),null);
});

test('one selected batch fills safe empty references and preserves values, units, dates, source and unselected rows',()=>fixture(db=>{
 const original=db.prepare("SELECT * FROM observations WHERE id='a'").get()!;
 const before=version();assert.equal(batch(['a','b']),2);assert.equal(version(),before+2);
 const after=db.prepare("SELECT * FROM observations WHERE id='a'").get()!;
 for(const field of ['item_name','result_text','numeric_value','unit','method','evidence_json'])assert.equal(after[field],original[field]);
 assert.equal(after.reference_low,0);assert.equal(after.reference_high,10);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM observation_field_overrides WHERE report_id='report'").get()!.n,2);
 assert.equal(db.prepare("SELECT reference_low FROM observations WHERE id='c'").get()!.reference_low,null);
 const detail=getReportDetail(user,'report',{includeDuplicateCandidates:false});
 assert.equal(detail.observations.find(o=>o.id==='a')!.manualReviewed,true);
 assert.equal(detail.observations.find(o=>o.id==='c')!.manualReviewed,false);
 assert.equal(detail.reportIssuedAt,'2026-01-01');
}));

test('batch preserves an existing manual mapping and explicit reference clearing',()=>fixture(db=>{
 ensureBuiltinIndicatorCatalog();
 const key=db.prepare('SELECT canonical_key FROM indicator_catalog LIMIT 1').get()!.canonical_key;
 updateManualObservation(user,'report','a',{canonicalKey:key,referenceLow:null,referenceHigh:null});
 const before=db.prepare("SELECT fields_json,canonical_key FROM observation_field_overrides WHERE observation_id='a'").get()!;
 batch(['a']);
 const after=db.prepare("SELECT fields_json,canonical_key FROM observation_field_overrides WHERE observation_id='a'").get()!;
 assert.equal(after.canonical_key,before.canonical_key);
 assert.equal(JSON.parse(String(after.fields_json)).referenceLow,null);
 assert.equal(JSON.parse(String(after.fields_json)).referenceHigh,null);
}));

test('batch does not reactivate hidden low-confidence reference bounds when marking a row reviewed',()=>fixture(db=>{
 db.exec(`INSERT INTO processing_jobs(id,report_id,job_type,status,pipeline_version,deduplication_key) VALUES('ai','report','ai_extract','completed','synthetic','synthetic');
  INSERT INTO report_extractions(id,report_id,job_id,provider,model,prompt_version,fields_json,raw_response_json) VALUES('extraction','report','ai','synthetic','synthetic','synthetic','{}','{}');`);
 db.prepare("UPDATE observations SET reference_low=0,reference_high=10,evidence_json=? WHERE id='a'").run(JSON.stringify([{pageNumber:1,quote:'合成项目a | 3 | mg/L | 0-10',ocrReferenceConfidence:.4}]));
 batch(['a']);
 const row=db.prepare("SELECT reference_low,reference_high,reference_text FROM observations WHERE id='a'").get()!;
 assert.equal(row.reference_low,null);assert.equal(row.reference_high,null);assert.equal(row.reference_text,'0-10');
}));

test('batch confirmation retains the missing examination-time trend guard',()=>fixture(db=>{
 db.prepare("UPDATE reports SET report_issued_at=NULL WHERE id='report'").run();
 db.exec("INSERT INTO report_examinations(id,report_id,source_key,confirmation_status) VALUES('pending','report','synthetic','pending'); INSERT INTO observation_examinations(observation_id,examination_id,assignment_source) VALUES('a','pending','automatic');");
 db.prepare("UPDATE observations SET item_name='空腹血糖',result_text='4.8',numeric_value=4.8,unit='mmol/L',evidence_json=? WHERE id='a'").run(JSON.stringify([{pageNumber:1,quote:'空腹血糖 | 4.8 | mmol/L | 0-10'}]));
 batch(['a']);
 const item=getReportDetail(user,'report',{includeDuplicateCandidates:false}).observations.find(o=>o.id==='a')!;
 assert.equal(item.manualReviewed,true);assert.equal(item.canonicalKey,'glucose_fasting');assert.equal(item.examinationTimeStatus,'pending');assert.notEqual(item.displayTier,'primary');
}));

test('missing, excluded or failing rows roll back the whole batch, including audit and source version',()=>fixture(db=>{
 normalizeReportObservations('report');
 const snapshot=()=>JSON.stringify([db.prepare("SELECT * FROM observations WHERE report_id='report' ORDER BY id").all(),db.prepare("SELECT * FROM observation_field_overrides").all(),version(),db.prepare("SELECT * FROM audit_logs").all()]);
 for(const ids of [['a','gone'],['a','foreign'],['a','a']]){const before=snapshot();assert.throws(()=>batch(ids));assert.equal(snapshot(),before);}
 db.prepare("UPDATE observation_normalizations SET matched_by='manual_exclusion' WHERE observation_id='b'").run();
 let before=snapshot();assert.throws(()=>batch(['a','b']),/人工排除/);assert.equal(snapshot(),before);
 db.prepare("UPDATE observation_normalizations SET matched_by='none' WHERE observation_id='b'").run();
 db.exec("CREATE TRIGGER fail_batch BEFORE INSERT ON observation_field_overrides WHEN NEW.observation_id='b' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
 before=snapshot();assert.throws(()=>batch(['a','b']),/synthetic failure/);assert.equal(snapshot(),before);
}));

test('review and order reject stale versions, read-only users, processing and cross-report changes',()=>fixture(db=>{
 assert.throws(()=>batch(['a'],version()+1),/报告已更新/);
 for(const id of ['viewer','stranger']){
  assert.throws(()=>reviewObservations({...user,id},'report',{observationIds:['a'],expectedSourceVersion:version()}));
  assert.throws(()=>saveObservationDisplayOrder({...user,id},'report',{pages:{p1:['b','a']},expectedSourceVersion:version(),expectedOrderRevision:null}));
 }
 db.prepare("UPDATE reports SET status='processing' WHERE id='report'").run();
 assert.throws(()=>batch(['a']),/仍在处理/);assert.throws(()=>save({p1:['b','a']}),/仍在处理/);
 db.prepare("UPDATE reports SET status='ready' WHERE id='report'").run();
 assert.throws(()=>save({p1:['a','c']}),/已变化/);assert.throws(()=>save({p1:['a','a']}),/同一页/);assert.throws(()=>save({bad:['a']}),/同一页/);
 assert.throws(()=>batch(Array.from({length:501},(_,i)=>String(i))),/500/);
}));

test('display order survives reload and uniquely matched reparse ids without changing clinical data, review status or duplicate fingerprint',()=>fixture(db=>{
 const before=JSON.stringify(db.prepare('SELECT * FROM observations ORDER BY id').all()),v=version(),duplicate=buildDuplicateSnapshot('report')!.version;
 save({p1:['b','a'],p2:['c','d']});
 const saved=readObservationDisplayOrder('report');assert.deepEqual(saved.pages,{p1:['b','a'],p2:['c','d']});assert.ok(saved.revision);
 assert.equal(version(),v);assert.equal(JSON.stringify(db.prepare('SELECT * FROM observations ORDER BY id').all()),before);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM observation_field_overrides').get()!.n,0);
 assert.equal(listManualReportFieldKeys('report').size,0);assert.equal(buildDuplicateSnapshot('report')!.version,duplicate);
 assert.throws(()=>save({p1:['a','b']},null),/显示顺序已更新/);
 closeDatabaseForTests();assert.deepEqual(readObservationDisplayOrder('report'),saved);
 const reopened=getDatabase();
 reopened.prepare("UPDATE observations SET id='a-reparsed' WHERE id='a'").run();
 assert.deepEqual(readObservationDisplayOrder('report').pages.p1,['b','a-reparsed']);
 reopened.prepare("UPDATE observations SET evidence_json=? WHERE id='a-reparsed'").run(JSON.stringify([{pageId:'p2',pageNumber:2,quote:'changed source'}]));
 assert.deepEqual(readObservationDisplayOrder('report').pages.p1,['b']);
 save({});assert.deepEqual(readObservationDisplayOrder('report').pages,{});assert.notEqual(readObservationDisplayOrder('report').revision,saved.revision);
}));
