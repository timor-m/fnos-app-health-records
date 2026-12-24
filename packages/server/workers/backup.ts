import { parentPort, workerData } from 'node:worker_threads';
import { buildBackgroundBackup, type BackgroundBackupSnapshot } from '../services/records.service';
const snapshot=workerData as BackgroundBackupSnapshot;
process.env.STORAGE_DIR=snapshot.storageDir;
try {
  const result=buildBackgroundBackup(snapshot,()=>parentPort!.postMessage({type:'copied'}),phase=>parentPort!.postMessage({type:'phase',phase}));
  parentPort!.postMessage({type:'complete',result});
} catch(error) {
  // Never forward native exception messages containing medical file paths.
  const code=(error as NodeJS.ErrnoException).code;
  parentPort!.postMessage({type:'error',code:['ENOSPC','EACCES','EPERM','EROFS','EIO','ENOENT'].includes(String(code))?code:'BACKUP_FAILED'});
}
