import assert from 'node:assert/strict';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { EventEmitter } from 'node:events';
import { awaitBackupWorker } from '../services/backup-worker-lifecycle';
import { acquireBackupOperation, backupOperationActive, backupSnapshotActive } from '../utils/backup-state';
import type { CreatedBackup } from '../services/records.service';

// Delayed termination makes premature barrier release observable deterministically.
class ControlledWorker extends EventEmitter {
  terminated = false;
  finishTermination!: () => void;
  terminate() {
    this.terminated = true;
    return new Promise<number>(resolve => { this.finishTermination = () => { this.emit('exit', 1); resolve(1); }; });
  }
  asWorker() { return this as unknown as Worker; }
}
test('snapshot timeout keeps writers paused until termination, then releases the operation', async () => {
  const worker = new ControlledWorker();
  const lock = acquireBackupOperation(); lock.snapshot(true);
  const pending = awaitBackupWorker(worker.asWorker(), () => lock.snapshot(false), () => {}, {snapshotMs:10,totalMs:1000})
    .finally(() => lock.release());
  const rejected = assert.rejects(pending, {code:'BACKUP_SNAPSHOT_TIMEOUT'});
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(worker.terminated, true);
  assert.equal(backupSnapshotActive(), true);
  worker.emit('message', {type:'copied'}); // Ignore late messages during termination.
  assert.equal(backupSnapshotActive(), true);
  worker.finishTermination(); await rejected;
  assert.equal(backupSnapshotActive(), false); assert.equal(backupOperationActive(), false);
});
test('copied resumes writers but a stuck archive still hits its total deadline', async () => {
  const worker = new ControlledWorker();
  let copied = 0;
  const pending = awaitBackupWorker(worker.asWorker(), () => copied++, () => {}, {snapshotMs:10,totalMs:40});
  const rejected = assert.rejects(pending, {code:'BACKUP_WORKER_TIMEOUT'});
  worker.emit('message', {type:'copied'});
  worker.emit('message', {type:'complete',result:{id:'synthetic'}});
  const chatter = setInterval(() => worker.emit('message', {type:'phase',phase:'packing'}), 2);
  try { await new Promise(resolve => setTimeout(resolve, 70)); assert.equal(copied,1); assert.equal(worker.terminated,true); worker.finishTermination(); await rejected; }
  finally {clearInterval(chatter);}
});
test('worker and callback failures terminate before rejecting', async () => {
  for (const kind of ['error','callback'] as const) {
    const worker = new ControlledWorker();
    const pending = awaitBackupWorker(worker.asWorker(), () => {throw Error('private');}, () => {}, {snapshotMs:1000,totalMs:1000});
    const rejected = assert.rejects(pending, {code:'BACKUP_FAILED'});
    if (kind === 'error') worker.emit('error', Error('private'));
    else worker.emit('message',{type:'copied'});
    assert.equal(worker.terminated,true); worker.finishTermination(); await rejected;
    assert.equal(worker.listenerCount('message'),0);
  }
});
test('a successful worker must exit and deadlines/listeners are cleared', async () => {
  const worker = new ControlledWorker();
  const pending = awaitBackupWorker(worker.asWorker(), () => {}, () => {}, {snapshotMs:10,totalMs:20});
  const result = {id:'synthetic'} as CreatedBackup;
  worker.emit('message',{type:'complete',result}); worker.emit('exit',0);
  assert.equal(await pending,result);
  await new Promise(resolve => setTimeout(resolve,30));
  assert.equal(worker.terminated,false); assert.equal(worker.listenerCount('message'),0);
});
test('a real unresponsive thread is stopped and the next backup can run', async () => {
  const worker = new Worker('setInterval(() => {}, 1000)',{eval:true});
  await assert.rejects(awaitBackupWorker(worker,()=>{},()=>{}, {snapshotMs:100,totalMs:1000}),{code:'BACKUP_SNAPSHOT_TIMEOUT'});
  assert.equal(worker.threadId,-1);
  const next = new Worker("require('node:worker_threads').parentPort.postMessage({type:'complete',result:{id:'synthetic'}})",{eval:true});
  assert.equal((await awaitBackupWorker(next,()=>{},()=>{}, {snapshotMs:5000,totalMs:5000})).id,'synthetic');
});
