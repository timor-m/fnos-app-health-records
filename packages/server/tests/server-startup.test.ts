import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('minified Nitro development server initializes its real plugins and serves health and backup settings', {timeout:45000}, async()=>{
  const root=resolve('.'),temporary=mkdtempSync(join(tmpdir(),'health-startup-test-'));
  const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
  const port=(listener.address() as {port:number}).port;await new Promise<void>(r=>listener.close(()=>r()));
  symlinkSync(join(root,'node_modules'),join(temporary,'node_modules'),'dir');
  // Keep generated development modules separate from the developer's live server.
  writeFileSync(join(temporary,'nitro.config.mjs'),`export default ${JSON.stringify({
    serverDir:join(root,'packages/server'),errorHandler:join(root,'packages/server/error-handler.ts'),
    minify:true,serveStatic:false,publicAssets:[],buildDir:join(temporary,'build'),output:{dir:join(temporary,'output')}
  })};`);
  const child=spawn(process.execPath,[join(root,'node_modules/nitro/dist/cli/index.mjs'),'dev','--dir',temporary,'--port',String(port),'--host','127.0.0.1'],{
    cwd:root,env:{...process.env,NODE_ENV:'development',GATEWAY_PREFIX:'/',STORAGE_DIR:join(temporary,'data'),DISABLE_JOB_RUNNER:'true',IMPORT_ROOTS:'',VITE_DEV_SERVER_URL:'http://127.0.0.1:1'},stdio:['ignore','pipe','pipe']
  });
  let output='';const capture=(data:Buffer)=>{output=(output+data.toString()).slice(-12000);};child.stdout.on('data',capture);child.stderr.on('data',capture);
  try {
    let ready=false;
    for(let attempt=0;attempt<150;attempt++){
      if(child.exitCode!==null)break;
      try {const response=await fetch(`http://127.0.0.1:${port}/healthz`,{signal:AbortSignal.timeout(1000)});if(response.status===200){ready=true;break;}}catch{/* wait for initial build */}
      await new Promise(r=>setTimeout(r,150));
    }
    assert.equal(ready,true,`Real Nitro startup failed:\n${output}`);
    const schedule=await fetch(`http://127.0.0.1:${port}/api/backups/schedule`);
    assert.equal(schedule.status,200);assert.equal((await schedule.json()).data.settings.enabled,false);
    assert.doesNotMatch(output,/worker init failed|Dev worker failed/);
  } finally {
    child.kill('SIGTERM');if(child.exitCode===null)await once(child,'exit');rmSync(temporary,{recursive:true,force:true});
  }
});
