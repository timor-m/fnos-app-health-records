import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getDatabase,closeDatabaseForTests} from '../database/client';
import {listCandidateReviews,resolveCandidateReview} from '../services/candidate-review.service';
import type {RequestUser} from '../domain/request-user';
test('candidate review persists a reversible resolution with access/version checks and keeps historical extraction unchanged',async()=>{
 const directory=mkdtempSync(join(tmpdir(),'candidate-review-')),previous=process.env.STORAGE_DIR;process.env.STORAGE_DIR=directory;
 const user:RequestUser={id:'synthetic-owner',displayName:'Synthetic',authenticated:true,provider:'development',isGatewayAdmin:false};
 try{
  const db=getDatabase();db.prepare("INSERT INTO users(id,display_name) VALUES(?,'Synthetic')").run(user.id);
  db.prepare("INSERT INTO health_members(id,display_name,created_by) VALUES('synthetic-member','Synthetic',?)").run(user.id);
  db.prepare("INSERT INTO member_permissions(member_id,user_id,permission,granted_by) VALUES('synthetic-member',?,'manager',?)").run(user.id,user.id);
  db.prepare("INSERT INTO reports(id,member_id,created_by,report_type,title,status) VALUES('synthetic-report','synthetic-member',?,'exam','Synthetic','ready')").run(user.id);
  db.prepare("INSERT INTO processing_jobs(id,report_id,job_type,status,pipeline_version,deduplication_key) VALUES('synthetic-job','synthetic-report','ai_extract','completed','synthetic','synthetic')").run();
  db.prepare("INSERT INTO ai_extraction_candidates(id,job_id,report_id,candidate_key,source_hash,page_number,kind,status) VALUES('synthetic-candidate','synthetic-job','synthetic-report','synthetic','synthetic',1,'scalar','unresolved')").run();
  const initial=await listCandidateReviews(user,'synthetic-job');assert.equal(initial.pending,1);assert.equal(initial.items[0].text,null);
  assert.throws(()=>resolveCandidateReview(user,'synthetic-job','synthetic-candidate',{action:'not_indicator',expectedVersion:-1}));
  assert.throws(()=>resolveCandidateReview(user,'synthetic-job','synthetic-candidate',{action:'existing',observationId:'foreign',expectedVersion:initial.version}));
  resolveCandidateReview(user,'synthetic-job','synthetic-candidate',{action:'not_indicator',expectedVersion:initial.version});assert.equal((await listCandidateReviews(user,'synthetic-job')).pending,0);
  assert.equal(db.prepare("SELECT status FROM ai_extraction_candidates WHERE id='synthetic-candidate'").get()?.status,'unresolved');
  resolveCandidateReview(user,'synthetic-job','synthetic-candidate',{action:'undo',expectedVersion:initial.version});assert.equal((await listCandidateReviews(user,'synthetic-job')).pending,1);
  db.prepare("INSERT INTO observations(id,report_id,item_name,result_text) VALUES('synthetic-observation','synthetic-report','Synthetic','Synthetic')").run();
  resolveCandidateReview(user,'synthetic-job','synthetic-candidate',{action:'existing',observationId:'synthetic-observation',expectedVersion:initial.version});assert.equal((await listCandidateReviews(user,'synthetic-job')).pending,0);
  db.prepare("DELETE FROM observations WHERE id='synthetic-observation'").run();assert.equal((await listCandidateReviews(user,'synthetic-job')).pending,1);
  db.prepare("INSERT INTO ai_extraction_units(id,job_id,report_id,plan_hash,unit_key,unit_index,unit_type,input_hash,candidate_count,matched_count) VALUES('synthetic-unit','synthetic-job','synthetic-report','synthetic','synthetic',0,'complete_pages','synthetic',3,0)").run();
  const historical=await listCandidateReviews(user,'synthetic-job');assert.equal(historical.unavailable,2);assert.equal(historical.pending,3);
  db.prepare("DELETE FROM ai_extraction_units WHERE id='synthetic-unit'").run();
  db.prepare("UPDATE member_permissions SET permission='viewer'").run();
  assert.equal((await listCandidateReviews(user,'synthetic-job')).pending,1);
  assert.throws(()=>resolveCandidateReview(user,'synthetic-job','synthetic-candidate',{action:'not_indicator',expectedVersion:initial.version}));
  db.prepare('DELETE FROM member_permissions').run();await assert.rejects(listCandidateReviews(user,'synthetic-job'));
 }finally{closeDatabaseForTests();if(previous===undefined)delete process.env.STORAGE_DIR;else process.env.STORAGE_DIR=previous;rmSync(directory,{recursive:true,force:true});}
});
