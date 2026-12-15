import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync,readdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {getDatabase,closeDatabaseForTests} from '../database/client';
import {createMember,updateMember} from '../services/member.service';
import {listMembers} from '../services/records.service';
import {needsMemberProfileDraft} from '../database/member-profile-draft';
import type {RequestUser} from '../domain/request-user';
import {H3} from 'h3';
import membersGet from '../routes/api/members.get';
import membersPost from '../routes/api/members.post';
import memberPut from '../routes/api/members/[id].put';
import errorHandler from '../error-handler';

const owner:RequestUser={id:'profile-owner',displayName:'Synthetic',provider:'development',authenticated:true,isGatewayAdmin:false};
async function fixture(run:(dir:string)=>void|Promise<void>){
  const previous=process.env.STORAGE_DIR,dir=mkdtempSync(join(tmpdir(),'member-profile-'));
  process.env.STORAGE_DIR=dir;
  try{await run(dir);}finally{closeDatabaseForTests();if(previous===undefined)delete process.env.STORAGE_DIR;else process.env.STORAGE_DIR=previous;rmSync(dir,{recursive:true,force:true});}
}
function users(){getDatabase().exec("INSERT INTO users(id,display_name) VALUES('profile-owner','Synthetic'),('profile-viewer','Synthetic viewer'),('profile-other','Synthetic other')");}

test('member notes support authorized reads, bounded writes, clearing, stale edits and legacy updates',()=>fixture(()=>{
  users();
  const member=createMember(owner,{displayName:'Synthetic member',relationship:'child',notes:'  Synthetic note\nSecond line  ',careAllergies:'未确认'});
  assert.equal(member.notes,'Synthetic note\nSecond line');
  const changed=updateMember(owner,member.id,{notes:'Synthetic replacement',notesVersion:member.notesVersion});
  assert.equal(changed.notes,'Synthetic replacement');
  assert.throws(()=>updateMember(owner,member.id,{notes:'Stale',notesVersion:member.notesVersion}),/备注已变化/);
  updateMember(owner,member.id,{displayName:'Synthetic renamed'});
  assert.equal(listMembers(owner)[0].notes,'Synthetic replacement');
  for(const notes of [42,{},'x'.repeat(2001)])assert.throws(()=>updateMember(owner,member.id,{notes,notesVersion:changed.notesVersion}),/2000/);
  assert.throws(()=>createMember(owner,{displayName:'Synthetic',relationship:'other',notes:42}),/2000/);
  const db=getDatabase();
  db.prepare("INSERT INTO member_permissions(member_id,user_id,permission,granted_by) VALUES(?,'profile-viewer','viewer','profile-owner')").run(member.id);
  const viewer={...owner,id:'profile-viewer'};
  assert.equal(listMembers(viewer)[0].notes,'Synthetic replacement');
  assert.deepEqual(listMembers({...owner,id:'profile-other'}),[]);
  assert.throws(()=>updateMember(viewer,member.id,{notes:'Forbidden',notesVersion:changed.notesVersion}),/管理权限/);
  const audit=db.prepare('SELECT detail_json FROM audit_logs').all();
  assert.ok(!JSON.stringify(audit).includes('Synthetic replacement'));
  closeDatabaseForTests();
  assert.equal(listMembers(owner)[0].notes,'Synthetic replacement');
  const cleared=updateMember(owner,member.id,{notes:'   ',notesVersion:changed.notesVersion});
  assert.equal(cleared.notes,null);
  assert.equal(listMembers(owner)[0].notes,null);
}));

test('member notes are backed up before additive upgrade and repeated startup preserves old and new data',()=>fixture(dir=>{
  users();const member=createMember(owner,{displayName:'Synthetic retained',relationship:'other'});
  getDatabase().exec('ALTER TABLE health_members DROP COLUMN notes');
  closeDatabaseForTests();
  let db=getDatabase();
  assert.equal(needsMemberProfileDraft(db),false);
  const backups=readdirSync(join(dir,'backups','db')).filter(name=>name.endsWith('.sqlite'));
  assert.equal(backups.length,1);
  const before=new DatabaseSync(join(dir,'backups','db',backups[0]),{readOnly:true});
  try{assert.equal(needsMemberProfileDraft(before),true);assert.equal(before.prepare('SELECT display_name FROM health_members WHERE id=?').get(member.id)!.display_name,'Synthetic retained');}finally{before.close();}
  db.prepare('UPDATE health_members SET notes=? WHERE id=?').run('Synthetic retained note',member.id);
  closeDatabaseForTests();db=getDatabase();
  assert.equal(db.prepare('SELECT notes FROM health_members WHERE id=?').get(member.id)!.notes,'Synthetic retained note');
  assert.deepEqual(readdirSync(join(dir,'backups','db')).filter(name=>name.endsWith('.sqlite')),backups);
  assert.equal(db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()!.version,19);
}));

test('failed backup prevents member notes upgrade and allows retry without losing data',()=>fixture(dir=>{
  users();const member=createMember(owner,{displayName:'Synthetic retained',relationship:'other'});
  getDatabase().exec('ALTER TABLE health_members DROP COLUMN notes');closeDatabaseForTests();
  const blocker=join(dir,'backups','db');writeFileSync(blocker,'Synthetic blocker');
  assert.throws(()=>getDatabase());closeDatabaseForTests();
  rmSync(blocker);
  assert.equal(getDatabase().prepare('SELECT display_name FROM health_members WHERE id=?').get(member.id)!.display_name,'Synthetic retained');
  assert.equal(needsMemberProfileDraft(getDatabase()),false);
}));

test('member API creates, reads and updates notes, rejecting viewer writes and stale versions',()=>fixture(async()=>{
  users();let actor=owner;
  const app=new H3({onError:errorHandler});app.use(event=>{event.context.requestUser=actor;});
  app.get('/api/members',membersGet);app.post('/api/members',membersPost);app.put('/api/members/:id',memberPut);
  const call=(path:string,method='GET',body?:unknown)=>app.request(`http://localhost/api/${path}`,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const created=await call('members','POST',{displayName:'Synthetic HTTP member',relationship:'other',notes:'Synthetic initial note'});
  assert.equal(created.status,200);const {data:member}=await created.json();
  const updated=await call(`members/${member.id}`,'PUT',{notes:'Synthetic saved note',notesVersion:member.notesVersion});assert.equal(updated.status,200);
  assert.equal((await (await call('members')).json()).data[0].notes,'Synthetic saved note');
  assert.equal((await call(`members/${member.id}`,'PUT',{notes:'Stale',notesVersion:member.notesVersion})).status,409);
  getDatabase().prepare("INSERT INTO member_permissions(member_id,user_id,permission,granted_by) VALUES(?,'profile-viewer','viewer','profile-owner')").run(member.id);
  actor={...owner,id:'profile-viewer'};
  const visible=(await (await call('members')).json()).data[0];assert.equal(visible.notes,'Synthetic saved note');
  assert.equal((await call(`members/${member.id}`,'PUT',{notes:'Forbidden',notesVersion:visible.notesVersion})).status,403);
  actor={...owner,id:'profile-other'};assert.deepEqual((await (await call('members')).json()).data,[]);
}));
