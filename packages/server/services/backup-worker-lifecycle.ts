import type { Worker } from 'node:worker_threads';
import type { CreatedBackup } from './records.service';

// Phase messages are not proof of progress: neither deadline is extended by them.
export function awaitBackupWorker(worker: Worker, copied: () => void, phase: (value: string) => void,
  limits = { snapshotMs: 15 * 60_000, totalMs: 2 * 60 * 60_000 }): Promise<CreatedBackup> {
  return new Promise((resolve, reject) => {
    let result: CreatedBackup | undefined;
    let failure: Error | undefined;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(snapshotTimer); clearTimeout(totalTimer);
      worker.off('message', onMessage); worker.off('error', onError); worker.off('exit', onExit);
      if (failure) reject(failure);
      else if (result) resolve(result);
      else reject(Object.assign(new Error('BACKUP_FAILED'), { code: 'BACKUP_FAILED' }));
    };
    const stop = (code: string) => {
      if (failure || settled) return;
      failure = Object.assign(new Error(code), { code });
      clearTimeout(snapshotTimer); clearTimeout(totalTimer);
      // Do not resume writers or remove staging files while the worker can
      // still read the snapshot. Both exit and terminate confirm termination.
      void worker.terminate().then(finish, () => {
        // Keep waiting for exit if termination itself failed; never unlock
        // storage underneath a worker that may still be copying it.
      });
    };
    const onMessage = (message: {type: string; phase: string; code?: string; result?: CreatedBackup}) => {
      if (failure || settled) return;
      try {
        if (message.type === 'copied') { copied(); clearTimeout(snapshotTimer); }
        else if (message.type === 'phase') phase(message.phase);
        else if (message.type === 'complete') result = message.result;
        else if (message.type === 'error') stop(message.code || 'BACKUP_FAILED');
      } catch { stop('BACKUP_FAILED'); }
    };
    const onError = () => stop('BACKUP_FAILED');
    const onExit = (code: number) => {
      if (code !== 0 && !failure) failure = Object.assign(new Error('BACKUP_FAILED'), { code: 'BACKUP_FAILED' });
      finish();
    };
    const snapshotTimer = setTimeout(() => stop('BACKUP_SNAPSHOT_TIMEOUT'), limits.snapshotMs);
    const totalTimer = setTimeout(() => stop('BACKUP_WORKER_TIMEOUT'), limits.totalMs);
    snapshotTimer.unref(); totalTimer.unref();
    worker.on('message', onMessage); worker.once('error', onError); worker.once('exit', onExit);
  });
}
