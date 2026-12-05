import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getDatabase,closeDatabaseForTests} from '../database/client';
import {createMember} from '../services/member.service';
import {saveIndicatorView,readIndicatorView,listIndicatorViews,indicatorViewTrends,linkIndicatorView,indicatorViewHistory} from '../services/indicator-views.service';
import {needsIndicatorViewsDraft,ensureIndicatorViewsDraft} from '../database/indicator-views-draft';
import {linkProcessRecords,getRecordProcess,listRecordProcesses} from '../services/health-record-process.service';
import type {RequestUser} from '../domain/request-user';

test('selected result views preserve scope, permissions, optimistic writes, receipts and unavailable sources',()=>{
 const root=mkdtempSync(join(tmpdir(),'indicator-view-')),previous=process.env.STORAGE_DIR;process.env.STORAGE_DIR=root;
 try{
  const db=getDatabase();
  const user:RequestUser={id:'owner',displayName:'Synthetic',authenticated:true,provider:'development',isGatewayAdmin:false};
  db.exec("INSERT INTO users(id,display_name) VALUES('owner','Synthetic'),('viewer','Synthetic')");
  const member=createMember(user,{displayName:'Synthetic',relationship:'other'});
  db.prepare("INSERT INTO member_permissions(member_id,user_id,permission,granted_by) VALUES(?,'viewer','viewer','owner')").run(member.id);
  db.prepare("INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('report',?,'owner','Synthetic','laboratory','ready')").run(member.id);
  db.exec("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,unit,evidence_json) VALUES('one','report','合成指标','1',1,'U/L','[]'),('two','report','合成指标','2',2,'U/L','[]')");
  const reportVersion=Number(db.prepare("SELECT source_version FROM reports WHERE id='report'").get()!.source_version);
  const input={name:'Selected',rangeMode:'current',sourceIds:['one'],results:[{id:'one',reportVersion}],requestKey:'synthetic_request_0001'};
  const history=indicatorViewHistory(user,member.id,['one']);
  assert.deepEqual(history.map(item=>item.id),['one']);
  assert.equal(history[0].reportTitle,'Synthetic');
  assert.throws(()=>indicatorViewHistory({...user,id:'unknown'},member.id,['one']));
  assert.throws(()=>indicatorViewHistory(user,member.id,['missing']));
  const saved=saveIndicatorView(user,member.id,input);
  assert.deepEqual(saveIndicatorView(user,member.id,input),saved);
  assert.equal(listIndicatorViews(user,member.id).length,1);
  const view=readIndicatorView(user,saved.id);
  assert.equal(view.results[0].reportTitle,'Synthetic');
  db.prepare("INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('second-report',?,'owner','Synthetic second','laboratory','ready')").run(member.id);
  linkProcessRecords(user,{kind:'report',id:'report'},[{kind:'report',id:'second-report'}]);
  const process=listRecordProcesses(user,member.id)[0];
  const token=getRecordProcess(user,process.id).editToken;
  const linking={id:view.id,processId:process.id,expectedVersion:view.version,expectedProcessToken:token,remove:false,requestKey:'synthetic_link_request_01'};
  linkIndicatorView(user,member.id,linking);
  linkIndicatorView(user,member.id,linking);
  assert.deepEqual(readIndicatorView(user,view.id).processIds,[process.id]);
  assert.equal(listRecordProcesses(user,member.id).length,1);
  assert.throws(()=>linkIndicatorView({...user,id:'viewer'},member.id,linking));
  assert.throws(()=>linkIndicatorView(user,member.id,{...linking,requestKey:'synthetic_link_request_02'}));
  const linked=readIndicatorView(user,view.id);
  linkIndicatorView(user,member.id,{...linking,expectedVersion:linked.version,remove:true,requestKey:'synthetic_link_request_03'});
  assert.deepEqual(readIndicatorView(user,view.id).processIds,[]);
  view.version=readIndicatorView(user,view.id).version;

  assert.deepEqual(view.results.map(r=>r.id),['one']);
  assert.equal(view.rangeMode,'current');assert.deepEqual(view.sourceIds,['one']);
  assert.throws(()=>saveIndicatorView({...user,id:'viewer'},member.id,input));
  assert.throws(()=>saveIndicatorView(user,member.id,{...input,id:view.id,expectedVersion:0,requestKey:'synthetic_request_0002'}));
  assert.throws(()=>saveIndicatorView(user,member.id,{...input,results:[{id:'two',reportVersion:-1}],requestKey:'synthetic_request_0003'}));
  for(const series of indicatorViewTrends(user,view.id))assert.ok(series.points.every(p=>p.observationId==='one'));
  db.exec("UPDATE reports SET status='trashed' WHERE id='report'");
  assert.equal(readIndicatorView(user,view.id).results[0].status,'unavailable');
  assert.equal(readIndicatorView(user,view.id).results[0].result,null);
  assert.equal(readIndicatorView(user,view.id).results[0].reportTitle,null);
  const unavailable=readIndicatorView(user,view.id);
  saveIndicatorView(user,member.id,{id:view.id,name:'Renamed',expectedVersion:unavailable.version,results:[{id:'one',reportVersion:null}],requestKey:'synthetic_retain_request'});
  assert.equal(readIndicatorView(user,view.id).results.length,1);
  view.version=readIndicatorView(user,view.id).version;
  assert.equal(indicatorViewTrends(user,view.id).length,0);
  db.exec("UPDATE reports SET status='ready' WHERE id='report'");
  assert.equal(readIndicatorView(user,view.id).results[0].status,'available');
  saveIndicatorView(user,member.id,{id:view.id,action:'trash',expectedVersion:view.version,requestKey:'synthetic_request_0004'});
  assert.throws(()=>indicatorViewTrends(user,view.id));
  const deleted=readIndicatorView(user,view.id);
  saveIndicatorView(user,member.id,{id:view.id,action:'restore',expectedVersion:deleted.version,requestKey:'synthetic_request_0005'});
  assert.equal(readIndicatorView(user,view.id).deletedAt,null);
  ensureIndicatorViewsDraft(db);ensureIndicatorViewsDraft(db);
  assert.equal(needsIndicatorViewsDraft(db),false);
  assert.equal(readIndicatorView(user,view.id).results.length,1);
 }finally{closeDatabaseForTests();if(previous===undefined)delete process.env.STORAGE_DIR;else process.env.STORAGE_DIR=previous;rmSync(root,{recursive:true,force:true});}
});


test('adds range metadata to an existing view store without losing selections',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(':memory:');
 try{
 db.exec("CREATE TABLE health_members(id TEXT PRIMARY KEY);CREATE TABLE health_record_processes(id TEXT PRIMARY KEY);CREATE TABLE indicator_views(id TEXT PRIMARY KEY,member_id TEXT,name TEXT,version INTEGER,deleted_at TEXT,created_at TEXT);INSERT INTO indicator_views VALUES('view','member','Synthetic',1,NULL,'2026-01-01')");
 assert.equal(needsIndicatorViewsDraft(db),true);
 ensureIndicatorViewsDraft(db);ensureIndicatorViewsDraft(db);
 assert.equal(needsIndicatorViewsDraft(db),false);
 assert.deepEqual({...db.prepare('SELECT name,range_mode,source_ids_json FROM indicator_views').get()},{name:'Synthetic',range_mode:'specified',source_ids_json:'[]'});
 }finally{db.close();}
});


test('backs up missing view structures before repair and aborts startup if backup cannot be written',()=>{
 const root=mkdtempSync(join(tmpdir(),'indicator-view-upgrade-')),previous=process.env.STORAGE_DIR;process.env.STORAGE_DIR=root;
 try{
  const db=getDatabase();
  db.exec("INSERT INTO users(id,display_name) VALUES('owner','Synthetic');DROP TABLE indicator_view_processes;DROP TABLE indicator_view_results;DROP TABLE indicator_views");
  closeDatabaseForTests();
  const upgraded=getDatabase();
  assert.equal(needsIndicatorViewsDraft(upgraded),false);
  assert.equal(upgraded.prepare("SELECT display_name FROM users WHERE id='owner'").get()!.display_name,'Synthetic');
  const backups=readdirSync(join(root,'backups','db'));
  assert.equal(backups.length,1);
  closeDatabaseForTests();getDatabase();
  assert.deepEqual(readdirSync(join(root,'backups','db')),backups);
  getDatabase().exec('DROP TABLE indicator_view_processes;DROP TABLE indicator_view_results;DROP TABLE indicator_views');closeDatabaseForTests();
  // A directory at the snapshot filename cannot be predicted; block the parent instead.
  rmSync(join(root,'backups','db'),{recursive:true,force:true});
  writeFileSync(join(root,'backups','db'),'blocked');
  assert.throws(()=>getDatabase());
  closeDatabaseForTests();
 }finally{closeDatabaseForTests();if(previous===undefined)delete process.env.STORAGE_DIR;else process.env.STORAGE_DIR=previous;rmSync(root,{recursive:true,force:true});}
});
