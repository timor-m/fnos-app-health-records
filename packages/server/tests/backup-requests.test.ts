import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from '../plugins/backup-requests';
import { acquireBackupOperation,activeBackupMutations } from '../utils/backup-state';
test('snapshot gate allows status reads, drains writes and lazy previews, rejects new mutations and clears aborted requests',()=>{
 const hooks=new Map<string,Function>();
 plugin({hooks:{hook(name:string,handler:Function){hooks.set(name,handler);}}} as never);
 const request=hooks.get('request')!,response=hooks.get('response')!;
 const event=(path:string,method='GET',signal?:AbortSignal)=>({req:new Request(`http://localhost/api/${path}`,{method,signal})});
 const write=event('members','POST');request(write);assert.equal(activeBackupMutations(),1);response(null,write);assert.equal(activeBackupMutations(),0);
 const lazy=event('reports/synthetic/pages/synthetic/preview');request(lazy);assert.equal(activeBackupMutations(),1);response(null,lazy);
 const aborted=new AbortController();const upload=event('uploads','POST',aborted.signal);request(upload);aborted.abort();assert.equal(activeBackupMutations(),0);
 const lock=acquireBackupOperation();try{
  lock.snapshot(true);assert.doesNotThrow(()=>request(event('backups/schedule')));assert.equal(activeBackupMutations(),0);
  assert.throws(()=>request(event('members','POST')),/快照/);assert.throws(()=>request(lazy),/快照/);
  lock.snapshot(false);assert.doesNotThrow(()=>request(event('backups','POST')));assert.equal(activeBackupMutations(),0);
 }finally{lock.release();}
});
