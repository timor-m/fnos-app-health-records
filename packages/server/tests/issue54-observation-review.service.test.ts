import {writeDatabaseSnapshot} from '../database/snapshot';
import {describeObservationReference,saveObservationReferenceReview} from '../services/observation-reference-rules.service';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync,mkdirSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {getDatabase,closeDatabaseForTests} from '../database/client';
import type {RequestUser} from '../domain/request-user';
import {parseReferenceBounds} from '../../shared/reference-bounds';
import {observationReferenceSuggestion} from '../services/observation-reference-suggestion.service';
import {reviewObservations} from '../services/observation-batch-review.service';
import {readObservationDisplayOrder,saveObservationDisplayOrder} from '../services/observation-display-order.service';
import {getReportDetail,listTrendSeries} from '../services/records.service';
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

test('report detail derives explicit age conditions from saved reference text without changing bounds or clinical version',()=>fixture(db=>{
 db.prepare("UPDATE observations SET reference_text=? WHERE id='a'").run('年龄≥21岁：合成范围');
 const initial=version();
 const detail=getReportDetail(user,'report',{includeDuplicateCandidates:false});
 const a=detail.observations.find(o=>o.id==='a')!;
 assert.equal(a.referenceAgeConditions?.[0].minimum,21);
 assert.equal(a.referenceAgeConditions?.[0].minimumInclusive,true);
 assert.equal(a.referenceAgeConditions?.[0].maximum,null);
 assert.deepEqual(detail.observations.find(o=>o.id==='b')!.referenceAgeConditions,[]);
 assert.equal(a.referenceLow,null);assert.equal(a.referenceHigh,null);assert.equal(version(),initial);
 assert.deepEqual(getReportDetail(user,'report',{includeDuplicateCandidates:false}).observations.find(o=>o.id==='a')?.referenceAgeConditions,a.referenceAgeConditions);
}));


test('reference confirmation is per observation, revision guarded, revocable and stale after source changes',()=>fixture(db=>{
 db.prepare("UPDATE observations SET reference_text='男性：0-10；女性：0-20' WHERE id='a'").run();
 const first=describeObservationReference('report','a');
 assert.equal(first.reviewStatus,'unconfirmed');assert.equal(first.rules.length,2);
 const confirmed=saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:first.rules[1].id,facts:{sex:'female'},
  expectedSourceVersion:version(),expectedReferenceRevision:first.revision,expectedFingerprint:first.fingerprint});
 assert.equal(confirmed.computed,'normal');assert.equal(confirmed.reviewStatus,'confirmed');
 const savedDetail=getReportDetail(user,'report',{includeDuplicateCandidates:false}).observations.find(o=>o.id==='a')!;
 assert.equal(savedDetail.displayAbnormalFlag,'normal');assert.equal(savedDetail.referenceHigh,null);assert.equal(savedDetail.referenceText,'男性：0-10；女性：0-20');
 const selectedRule=savedDetail.referenceRules?.rules.find(rule=>rule.id===savedDetail.referenceRules?.selection.ruleId);
 assert.equal(selectedRule?.range.kind==='numeric'?selectedRule.range.interval.high?.value:null,20);assert.equal(savedDetail.abnormalSource,'reference_range');
 assert.equal(describeObservationReference('report','b').reviewStatus,'unconfirmed');
 assert.throws(()=>saveObservationReferenceReview(user,'report','a',{action:'revoke',expectedSourceVersion:version(),expectedReferenceRevision:first.revision,expectedFingerprint:first.fingerprint}),/已更新/);
 db.prepare("UPDATE observations SET result_text='4',numeric_value=4 WHERE id='a'").run();
 const stale=describeObservationReference('report','a');assert.equal(stale.reviewStatus,'stale');assert.equal(stale.computed,'unresolved');assert.equal(stale.selection.status,'needs_review');
 const revoked=saveObservationReferenceReview(user,'report','a',{action:'revoke',expectedSourceVersion:version(),expectedReferenceRevision:stale.revision,expectedFingerprint:stale.fingerprint});
 assert.equal(revoked.reviewStatus,'unconfirmed');
 const history=JSON.parse(String(db.prepare("SELECT value_json FROM report_field_overrides WHERE field_key='observation_reference_reviews'").get()!.value_json)).history;
 assert.equal(history.length,2);assert.equal(history[0].next.selectedRuleId,first.rules[1].id);assert.equal(history[1].next,null);
 assert.equal(history[0].next.rules.length,2);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='report.reference_review'").get()!.n,2);
}));

test('reference confirmations reject permission, invalid facts, known contradictions and incomplete rules atomically',()=>fixture(db=>{
 db.prepare("UPDATE health_members SET sex='male' WHERE id='member'").run();
 db.prepare("UPDATE observations SET reference_text='女性：0-20' WHERE id='a'").run();
 const first=describeObservationReference('report','a');
 const input={action:'confirm',ruleId:first.rules[0].id,expectedSourceVersion:version(),expectedReferenceRevision:first.revision,expectedFingerprint:first.fingerprint};
 const before=version();
 assert.throws(()=>saveObservationReferenceReview({...user,id:'viewer'},'report','a',input));
 assert.throws(()=>saveObservationReferenceReview(user,'report','a',input),/不符/);
 assert.throws(()=>saveObservationReferenceReview(user,'report','a',{...input,facts:{menopause:'guess'}}),/无效/);
 assert.throws(()=>saveObservationReferenceReview(user,'report','a',{...input,referenceText:'无法识别的参考范围'}),/尚未完整解析/);
 assert.equal(version(),before);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM report_field_overrides WHERE field_key='observation_reference_reviews'").get()!.n,0);
}));


test('reference confirmation, revocation and member demographics invalidate existing trend snapshots',()=>fixture(db=>{
 const revision=()=>Number(db.prepare("SELECT desired_revision AS n FROM trend_snapshot_members WHERE member_id='member'").get()!.n);
 const initial=revision(),first=describeObservationReference('report','a');
 const confirmed=saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:first.rules[0].id,expectedSourceVersion:version(),expectedReferenceRevision:first.revision,expectedFingerprint:first.fingerprint});
 assert.ok(revision()>initial);
 const afterConfirm=revision();
 saveObservationReferenceReview(user,'report','a',{action:'revoke',expectedSourceVersion:version(),expectedReferenceRevision:confirmed.revision,expectedFingerprint:confirmed.fingerprint});
 assert.ok(revision()>afterConfirm);
 const afterRevoke=revision();
 db.prepare("UPDATE health_members SET birth_date='2001-01-01',sex='female' WHERE id='member'").run();
 assert.ok(revision()>afterRevoke);
 assert.equal(db.prepare("SELECT full_rebuild AS n FROM trend_snapshot_members WHERE member_id='member'").get()!.n,1);
}));


test('reference reviews and full confirmation history survive a normal database snapshot and reopen',()=>fixture(db=>{
 const first=describeObservationReference('report','a');
 const confirmed=saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:first.rules[0].id,expectedSourceVersion:version(),expectedReferenceRevision:first.revision,expectedFingerprint:first.fingerprint});
 const storage=process.env.STORAGE_DIR!,snapshot=join(storage,'snapshots','reference.sqlite'),restored=join(storage,'restored');
 writeDatabaseSnapshot(db,snapshot);closeDatabaseForTests();
 mkdirSync(join(restored,'db'),{recursive:true});copyFileSync(snapshot,join(restored,'db','health-records.sqlite'));
 process.env.STORAGE_DIR=restored;
 try{
  const reopened=describeObservationReference('report','a');assert.equal(reopened.reviewStatus,'confirmed');assert.equal(reopened.revision,confirmed.revision);
  const json=String(getDatabase().prepare("SELECT value_json FROM report_field_overrides WHERE field_key='observation_reference_reviews'").get()!.value_json);
  assert.equal(JSON.parse(json).history[0].next.rules.length,1);
 }finally{closeDatabaseForTests();process.env.STORAGE_DIR=storage;}
}));

test('source-stable reparse preserves a confirmation across ids but duplicate sources cannot inherit it',()=>fixture(db=>{
 const first=describeObservationReference('report','a');
 saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:first.rules[0].id,expectedSourceVersion:version(),expectedReferenceRevision:first.revision,expectedFingerprint:first.fingerprint});
 const clone=(id:string)=>db.prepare(`INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,unit,reference_text,evidence_json)
 SELECT ?,report_id,item_name,result_text,numeric_value,unit,reference_text,evidence_json FROM observations WHERE id='a'`).run(id);
 clone('replacement');db.prepare("DELETE FROM observations WHERE id='a'").run();
 assert.equal(describeObservationReference('report','replacement').reviewStatus,'confirmed');
 db.prepare(`INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,unit,reference_text,evidence_json)
 SELECT 'duplicate',report_id,item_name,result_text,numeric_value,unit,reference_text,evidence_json FROM observations WHERE id='replacement'`).run();
 assert.equal(describeObservationReference('report','replacement').reviewStatus,'stale');
 assert.equal(describeObservationReference('report','duplicate').computed,'unresolved');
}));


test('each trend point retains its own confirmed age rule and never inherits the newest report range',()=>fixture(db=>{
 db.prepare("DELETE FROM observations WHERE id IN ('b','c','d')").run();
 db.prepare("UPDATE health_members SET birth_date='2000-01-01' WHERE id='member'").run();
 db.prepare("UPDATE reports SET report_issued_at='2020-01-01' WHERE id='other'").run();
 db.prepare("UPDATE observations SET item_name='ALT',unit='U/L',reference_text='<21岁：1-4；≥21岁：2-6',evidence_json='[]'").run();
 normalizeReportObservations('report');normalizeReportObservations('other');
 for(const [reportId,id,index] of [['report','a',1],['other','foreign',0]] as const){
  const state=describeObservationReference(reportId,id);
  const sourceVersion=Number(db.prepare('SELECT source_version AS n FROM reports WHERE id=?').get(reportId)!.n);
  saveObservationReferenceReview(user,reportId,id,{action:'confirm',ruleId:state.rules[index].id,expectedSourceVersion:sourceVersion,expectedReferenceRevision:state.revision,expectedFingerprint:state.fingerprint});
 }
 const series=listTrendSeries(user,'member').find(item=>item.indicatorKey==='liver_alt')!;
 assert.ok(series,JSON.stringify(listTrendSeries(user,'member').map(item=>({key:item.indicatorKey,name:item.name}))));assert.equal(series.pointCount,2);
 const old=series.points.find(point=>point.reportId==='other')!,recent=series.points.find(point=>point.reportId==='report')!;
 assert.equal(old.referenceHigh,4);assert.equal(recent.referenceHigh,6);
 assert.equal(old.referenceDecision?.selection.ruleId,'reference-1');assert.equal(recent.referenceDecision?.selection.ruleId,'reference-2');
 assert.equal(old.referenceDecision?.reviewStatus,'confirmed');assert.equal(recent.referenceDecision?.reviewStatus,'confirmed');
}));

test('saving an unrelated indicator edit after choosing a range does not overwrite original reference fields',()=>fixture(db=>{
 const original='男性：0-10；女性：0-20';db.prepare("UPDATE observations SET reference_text=? WHERE id='a'").run(original);
 const first=describeObservationReference('report','a');
 saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:first.rules[1].id,facts:{sex:'female'},expectedSourceVersion:version(),expectedReferenceRevision:first.revision,expectedFingerprint:first.fingerprint});
 const item=getReportDetail(user,'report',{includeDuplicateCandidates:false}).observations.find(o=>o.id==='a')!;
 updateManualObservation(user,'report','a',{itemName:item.itemName,resultText:item.resultText,numericValue:item.numericValue,unit:item.unit,referenceText:item.referenceText,referenceLow:item.referenceLow,referenceHigh:item.referenceHigh,expectedVersion:version()});
 const row=db.prepare("SELECT reference_text AS text,reference_low AS low,reference_high AS high FROM observations WHERE id='a'").get()!;
 assert.equal(row.text,original);assert.equal(row.low,null);assert.equal(row.high,null);
}));

test('explicit report markers stay separate when a confirmed rule computes a conflicting result',()=>fixture(db=>{
 db.prepare("UPDATE observations SET abnormal_flag='high' WHERE id='a'").run();
 const state=describeObservationReference('report','a');
 saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:state.rules[0].id,expectedSourceVersion:version(),expectedReferenceRevision:state.revision,expectedFingerprint:state.fingerprint});
 const item=getReportDetail(user,'report',{includeDuplicateCandidates:false}).observations.find(o=>o.id==='a')!;
 assert.equal(item.reportedAbnormalFlag,'high');assert.equal(item.referenceRules?.computed,'normal');
 assert.equal(item.displayAbnormalFlag,null);assert.equal(item.abnormalConflict,true);
}));

test('a confirmed qualitative rule compares known result tokens without forcing the result into numeric trends',()=>fixture(db=>{
 db.prepare("UPDATE observations SET result_text='阳性(+)',numeric_value=NULL,reference_text='女性：阴性(-)' WHERE id='a'").run();
 const state=describeObservationReference('report','a');
 saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:state.rules[0].id,facts:{sex:'female'},expectedSourceVersion:version(),expectedReferenceRevision:state.revision,expectedFingerprint:state.fingerprint});
 const item=getReportDetail(user,'report',{includeDuplicateCandidates:false}).observations.find(o=>o.id==='a')!;
 assert.equal(item.referenceRules?.computed,'abnormal');assert.equal(item.displayAbnormalFlag,'abnormal');
 assert.equal(item.numericValue,null);assert.notEqual(item.displayTier,'primary');
}));


test('reference confirmation does not attest a low confidence result or inconsistent scalar',()=>fixture(db=>{
 db.prepare("UPDATE observations SET evidence_json=? WHERE id='a'").run(JSON.stringify([{ocrLowConfidence:true,quote:'Synthetic'}]));
 const state=describeObservationReference('report','a');
 const confirmed=saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:state.rules[0].id,expectedSourceVersion:version(),expectedReferenceRevision:state.revision,expectedFingerprint:state.fingerprint});
 assert.equal(confirmed.reviewStatus,'confirmed');assert.equal(confirmed.computed,'unresolved');assert.match(confirmed.calculationReason!,/指标核对/);
 db.prepare("UPDATE observations SET numeric_value=4 WHERE id='b'").run();
 const b=describeObservationReference('report','b');
 const inconsistent=saveObservationReferenceReview(user,'report','b',{action:'confirm',ruleId:b.rules[0].id,expectedSourceVersion:version(),expectedReferenceRevision:b.revision,expectedFingerprint:b.fingerprint});
 assert.equal(inconsistent.computed,'unresolved');
}));

test('a failure after saving reference metadata rolls back the confirmation, report version and audit together',()=>fixture(db=>{
 const state=describeObservationReference('report','a'),before=version();
 db.exec("CREATE TEMP TRIGGER reject_reference_audit BEFORE INSERT ON audit_logs WHEN NEW.action='report.reference_review' BEGIN SELECT RAISE(ABORT,'synthetic reference failure'); END");
 assert.throws(()=>saveObservationReferenceReview(user,'report','a',{action:'confirm',ruleId:state.rules[0].id,expectedSourceVersion:before,expectedReferenceRevision:state.revision,expectedFingerprint:state.fingerprint}),/synthetic reference failure/);
 assert.equal(version(),before);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM report_field_overrides WHERE field_key='observation_reference_reviews'").get()!.n,0);
 assert.equal(describeObservationReference('report','a').reviewStatus,'unconfirmed');
}));


test('report-specific condition facts are validated from rules and survive confirmation reload',()=>fixture(db=>{
 db.prepare("UPDATE observations SET reference_text='采样状态=静息：0-10；采样状态=活动：0-20' WHERE id='a'").run();
 const first=describeObservationReference('report','a');
 const input={action:'confirm',ruleId:first.rules[0].id,expectedSourceVersion:version(),expectedReferenceRevision:first.revision,expectedFingerprint:first.fingerprint};
 for(const facts of [{'report:采样状态':'任意值'},{'report:额外条件':'静息'},{menopause:'pre'}])assert.throws(()=>saveObservationReferenceReview(user,'report','a',{...input,facts}),/无效/);
 const confirmed=saveObservationReferenceReview(user,'report','a',{...input,facts:{'report:采样状态':'静息'}});
 assert.equal(confirmed.computed,'normal');
 const reloaded=describeObservationReference('report','a');assert.equal(reloaded.reviewStatus,'confirmed');assert.equal(reloaded.context.facts['report:采样状态'],'静息');
 assert.equal(getReportDetail(user,'report',{includeDuplicateCandidates:false}).observations.find(o=>o.id==='a')!.displayAbnormalFlag,'normal');
}));

test('trusted plain ranges agree in report detail and stored counting flags at open and closed boundaries',()=>fixture(db=>{
 ensureBuiltinIndicatorCatalog();
 const cases=[['a','2-8',4,'normal'],['b','<8',8,'high'],['c','>2',2,'low'],['d','≤8',8,'normal']] as const;
 for(const [id,text,value] of cases){
  const evidence=[{pageNumber:1,table:{sourceMap:{reference:{text,headerText:'参考范围',confidence:1,sourceLineIds:['ref']}}}}];
  db.prepare('UPDATE observations SET result_text=?,numeric_value=?,reference_text=?,evidence_json=? WHERE id=?')
   .run(String(value),value,text,JSON.stringify(evidence),id);
 }
 db.prepare("UPDATE observations SET item_name='ALT',unit='U/L' WHERE id='b'").run();
 normalizeReportObservations('report');
 const trend=listTrendSeries(user,'member').find(series=>series.indicatorKey==='liver_alt');
 assert.equal(trend?.points[0]?.displayAbnormalFlag,'high');
 const detail=getReportDetail(user,'report',{includeDuplicateCandidates:false});
 for(const [id,,,expected] of cases){
  const observation=detail.observations.find(item=>item.id===id)!;
  assert.equal(observation.displayAbnormalFlag,expected,id);
  assert.equal(db.prepare('SELECT display_abnormal_flag AS flag FROM observations WHERE id=?').get(id)!.flag,expected,id);
 }
}));
