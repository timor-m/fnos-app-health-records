import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentExecutionGuide, agentOnboardingManifest, agentUpdaterScript } from '../services/agent-onboarding.service';
import type { AgentSettings } from '../services/agent-access.service';
async function runPython(script:string,directory:string,...flags:string[]){
 const child=spawn('python3',[script,'--directory',directory,...flags],{env:{...process.env,NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost'},stdio:['ignore','pipe','pipe']});
 let stdout='',stderr='';child.stdout.on('data',bytes=>stdout+=bytes);child.stderr.on('data',bytes=>stderr+=bytes);
 const code=await new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
 assert.equal(stderr,'');return {code,data:JSON.parse(stdout)};
}
async function fixture(run:(value:{root:string;directory:string;script:string;settings:AgentSettings;change:(input:{version?:string;badChecksum?:boolean;foreignGuide?:boolean;updaterVersion?:string})=>void})=>Promise<void>){
 const root=mkdtempSync(join(tmpdir(),'health-mcp-onboard-')),directory=join(root,'connection'),script=join(root,'agent-update.py');
 let version='synthetic-1',badChecksum=false,foreignGuide=false,updaterVersion:string|undefined;
 let settings:AgentSettings;
 const server=createServer((req,res)=>{
  if(req.url==='/mcp/manifest.json'){
   const manifest={appVersion:version,configurationVersion:'2',capabilityRevision:'synthetic-'+version,endpoint:settings.publicUrl,...agentOnboardingManifest(settings,version)};
   if(foreignGuide)manifest.agentGuideUrl='https://example.invalid/mcp/agent.md';if(updaterVersion)manifest.updaterVersion=updaterVersion;
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(manifest));return;
  }
  if(req.url==='/mcp/agent.md'){res.end(badChecksum?'synthetic corrupt response':agentExecutionGuide(settings,version));return;}
  res.statusCode=404;res.end();
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const port=(server.address() as {port:number}).port;
 settings={enabled:true,listenMode:'local',listenPort:port,publicUrl:`http://127.0.0.1:${port}/mcp`,consoleUrl:'http://127.0.0.1:3334'};
 writeFileSync(script,agentUpdaterScript(`http://127.0.0.1:${port}/mcp/manifest.json`));
 try{await run({root,directory,script,settings,change(input){version=input.version??version;badChecksum=input.badChecksum??false;foreignGuide=input.foreignGuide??false;updaterVersion=input.updaterVersion;}});}finally{await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(root,{recursive:true,force:true});}
}
test('agent document is instance-specific, executable and describes authorization and update limits',()=>{
 const settings:AgentSettings={enabled:true,listenMode:'local',listenPort:3346,publicUrl:'http://nas.example:3346/mcp',consoleUrl:'http://nas.example/app/health'};
 const document=agentExecutionGuide(settings,'synthetic');
 for(const text of ['http://nas.example:3346/mcp','codex mcp add','get_context','nextCursor','--install','--check','--update','新增工具仍需用户','不输出 Token'])assert.ok(document.includes(text),text);
 assert.ok(!document.includes('hr_mcp_'));assert.ok(!document.includes('curl |'));assert.ok(document.includes('不创建后台更新进程'));
 assert.ok(agentExecutionGuide({...settings,enabled:false},'synthetic').includes('服务尚未启用'));
});
test('updater installs only local instructions/metadata, checks without writes and updates changed versions',()=>fixture(async({directory,script,settings,change})=>{
 let result=await runPython(script,directory,'--check');assert.equal(result.code,0);assert.equal(result.data.installed,false);
 result=await runPython(script,directory,'--install');assert.equal(result.code,0);assert.equal(result.data.installed,true);
 const first=readFileSync(join(directory,'agent.md'),'utf8');assert.equal(first,agentExecutionGuide(settings,'synthetic-1'));
 const connection=JSON.parse(readFileSync(join(directory,'connection.json'),'utf8'));assert.deepEqual(connection,{managedBy:'health-records-mcp',endpoint:settings.publicUrl,transport:'streamable-http',bearerTokenEnvVar:'HEALTH_RECORDS_MCP_TOKEN'});
 assert.equal(statSync(join(directory,'versions.json')).mode&0o777,0o600);
 const before=statSync(join(directory,'versions.json')).mtimeMs;
 result=await runPython(script,directory,'--check');assert.equal(result.data.updateAvailable,false);assert.equal(statSync(join(directory,'versions.json')).mtimeMs,before);
 change({version:'synthetic-2'});result=await runPython(script,directory,'--check');assert.equal(result.data.updateAvailable,true);assert.equal(result.data.requiresClientReconnect,true);assert.equal(readFileSync(join(directory,'agent.md'),'utf8'),first);
 result=await runPython(script,directory,'--update');assert.equal(result.code,0);assert.equal(result.data.permissionsChanged,false);assert.equal(readFileSync(join(directory,'agent.md'),'utf8'),agentExecutionGuide(settings,'synthetic-2'));
}));
test('a corrupt or foreign update is rejected without overwriting the installed guide',()=>fixture(async({directory,script,change})=>{
 await runPython(script,directory,'--install');const original=readFileSync(join(directory,'agent.md'),'utf8'),state=readFileSync(join(directory,'versions.json'),'utf8');
 change({version:'synthetic-2',badChecksum:true});let result=await runPython(script,directory,'--update');assert.equal(result.code,1);assert.equal(result.data.error,'guide_checksum_mismatch');
 assert.equal(readFileSync(join(directory,'agent.md'),'utf8'),original);assert.equal(readFileSync(join(directory,'versions.json'),'utf8'),state);
 change({foreignGuide:true});result=await runPython(script,directory,'--update');assert.equal(result.code,1);assert.equal(result.data.error,'source_origin_changed');assert.equal(readFileSync(join(directory,'agent.md'),'utf8'),original);
}));
test('local edits and new updater versions require review instead of being silently replaced',()=>fixture(async({directory,script,change})=>{
 await runPython(script,directory,'--install');writeFileSync(join(directory,'agent.md'),'synthetic user notes');change({version:'synthetic-2'});
 let result=await runPython(script,directory,'--update');assert.equal(result.code,1);assert.equal(result.data.error,'local_guide_changed_keep_separate_notes');assert.equal(readFileSync(join(directory,'agent.md'),'utf8'),'synthetic user notes');
 change({updaterVersion:'2'});result=await runPython(script,directory,'--check');assert.equal(result.data.requiresUpdaterUpdate,true);
 result=await runPython(script,directory,'--update');assert.equal(result.code,1);assert.equal(result.data.error,'download_and_review_new_updater');
}));
