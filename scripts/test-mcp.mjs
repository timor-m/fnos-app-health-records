#!/usr/bin/env node
// Synthetic data only. Exercises the built server, actual management routes and the official SDK.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
if(!existsSync('.server-dist/server/index.mjs'))throw Error('Run npm run build first');
const template=JSON.parse(readFileSync('template.config.json','utf8'));
const prefix=(process.env.GATEWAY_PREFIX??template.gatewayPrefix).replace(/\/$/,'');
async function freePort(){const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const port=s.address().port;await new Promise(r=>s.close(r));return port;}
async function verify(mode){
 const local=mode!=='fnos',base=mode==='docker'?'':prefix;
 const containerName='health-mcp-test-'+randomBytes(5).toString('hex');
 const root=mkdtempSync(join(tmpdir(),'health-mcp-instance-')),port=await freePort(),mcpPort=mode==='fnos'?await freePort():port,socket=join(root,'app.sock');
 const initialPassword=randomBytes(18).toString('hex'),newPassword=randomBytes(18).toString('hex');
 let output='',client,cookie='';
 const child=mode==='docker'?spawn('docker',['run','--rm','--name',containerName,'--tmpfs','/data:uid=1000,gid=1000,mode=0700','-p',`127.0.0.1:${port}:3334`,'-e','LOCAL_ADMIN_PASSWORD','-e','AUTH_MODE=local','-e', 'FEEDBACK_DISABLED=1', '-e', 'DISABLE_JOB_RUNNER=true','health-records:mcp-test'],{env:{...process.env,LOCAL_ADMIN_PASSWORD:initialPassword},stdio:['ignore','pipe','pipe']}):spawn(process.execPath,['scripts/start.mjs'],{cwd:process.cwd(),env:{...process.env,FEEDBACK_DISABLED: '1', NODE_ENV:'production',AUTH_MODE:mode,STORAGE_DIR:join(root,'data'),LOG_DIR:join(root,'logs'),FNOS_SOCKET_PATH:mode==='fnos'?socket:'',HOST:'127.0.0.1',PORT:String(port),LOCAL_ADMIN_PASSWORD:initialPassword,DISABLE_JOB_RUNNER:'true',IMPORT_ROOTS:''},stdio:['ignore','pipe','pipe']});
 child.stdout.on('data',b=>output=(output+b).slice(-12000));child.stderr.on('data',b=>output=(output+b).slice(-12000));
 async function api(path,method='GET',body){
  const bytes=body===undefined?undefined:Buffer.from(JSON.stringify(body));
  const headers={'content-type':'application/json',...(method==='GET'?{}:{origin:local?`http://127.0.0.1:${port}`:'https://synthetic-gateway.example'}),...(bytes?{'content-length':String(bytes.length)}:{}),...(cookie?{cookie}:{}),...(mode==='fnos'?{'x-trim-userid':'1000','x-trim-username':'synthetic','x-trim-isadmin':'true'}:{})};
  const response=local?await fetch(`http://127.0.0.1:${port}${base}/api/${path}`,{method,headers,body:bytes}):await new Promise((resolve,reject)=>{const req=request({socketPath:socket,path:`${base}/api/${path}`,method,headers},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));});req.on('error',reject);req.end(bytes);});
  const cookies=response.headers.getSetCookie?.()??[];if(cookies.length)cookie=cookies.map(c=>c.split(';')[0]).join('; ');
  return response;
 }
 async function data(path,method='GET',body){const response=await api(path,method,body),payload=await response.json();assert.equal(response.ok,true,`${mode} ${path} HTTP ${response.status}: ${payload.message??payload.error?.message??''}`);assert.equal(payload.ok,true);return payload.data;}
 try{
  let ready=false;
  for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error(`Built ${mode} server exited before ready: ${output.replaceAll(initialPassword,"[REDACTED]").slice(-2000)}`);try{if((await api('session')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
  assert.ok(ready,`Built ${mode} server did not become ready`);
  if(local){await data('auth/login','POST',{username:'admin',password:initialPassword});await data('auth/password','PUT',{currentPassword:initialPassword,newPassword,confirmPassword:newPassword});await data('auth/login','POST',{username:'admin',password:newPassword});}
  const member=await data('members','POST',{displayName:'合成验收成员',relationship:'other'});
  await data('agent/settings','PUT',{enabled:true,listenMode:'local',listenPort:mode==='docker'?3334:mcpPort,publicUrl:`http://127.0.0.1:${mcpPort}/mcp`,consoleUrl:'https://ignored-custom.example/application',consoleUrlMode:'custom'});
  const state=await data('agent/settings');assert.equal(state.listener.listening,true);assert.equal(state.sharedPort,local);assert.equal(state.listener.enabled,true);assert.equal(state.listener.error,null);assert.equal(state.settings.consoleUrl,`${local?`http://127.0.0.1:${port}`:'https://synthetic-gateway.example'}${base}`);assert.equal('consoleUrlMode' in state.settings,false);
  const manifest=await (await fetch(`http://127.0.0.1:${mcpPort}/mcp/manifest.json`)).json();assert.equal(manifest.transport,'streamable-http');
  const installer=await (await fetch(`http://127.0.0.1:${mcpPort}/mcp/client-setup.sh`)).text();assert.ok(installer.includes('codex mcp add'));assert.ok(!installer.includes('hr_mcp_'));
  const guide=await (await fetch(`http://127.0.0.1:${mcpPort}/mcp/guide.md`)).text();assert.ok(guide.includes('# MCP 接入与验证'),'Bundled full guide is missing');
  const agentGuide=await (await fetch(manifest.agentGuideUrl)).text();assert.ok(agentGuide.includes('交给 Agent'));assert.equal(createHash('sha256').update(agentGuide).digest('hex'),manifest.agentGuideSha256);
  const updaterSource=await (await fetch(manifest.updaterUrl)).text();assert.equal(createHash('sha256').update(updaterSource).digest('hex'),manifest.updaterSha256);
  const updaterPath=join(root,'updater.py'),instructionsDirectory=join(root,'mcp-instructions');writeFileSync(updaterPath,updaterSource);
  async function syncInstructions(flag){const updater=spawn('python3',[updaterPath,'--directory',instructionsDirectory,flag],{env:{...process.env,NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost'},stdio:['ignore','pipe','pipe']});let text='';updater.stdout.on('data',bytes=>text+=bytes);const code=await new Promise((resolve,reject)=>{updater.once('close',resolve);updater.once('error',reject);});assert.equal(code,0);return JSON.parse(text);}
  assert.equal((await syncInstructions('--install')).installed,true);assert.equal(readFileSync(join(instructionsDirectory,'agent.md'),'utf8'),agentGuide);assert.equal((await syncInstructions('--check')).updateAvailable,false);

  const grant=await data('agent/grants','POST',{name:'合成实例验收',memberIds:[member.id],scopes:['members:read','symptoms:write','symptoms:read','reminders:write','reports:read','reports:write'],directScopes:['symptoms:write'],days:365});
  client=new Client({name:'health-records-instance',version:'1.0.0'});
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcpPort}/mcp`),{requestInit:{headers:{Authorization:'Bearer '+grant.token}}}));
  const listed=await client.listTools();assert.ok(listed.tools.some(t=>t.name==='create_symptom'));
  assert.ok(!listed.tools.some(t=>t.name==='create_structured_report'));
  assert.ok(!agentGuide.includes('apply_report_corrections'));
  assert.equal((await client.callTool({name:'create_structured_report',arguments:{}})).isError,true);
  const args={memberId:member.id,name:'合成验收记录',startedAt:'2025-01-01',requestId:'built-instance-symptom-001'};
  const saved=await client.callTool({name:'create_symptom',arguments:args});assert.ok(!saved.isError);
  const operation=saved.structuredContent.data;assert.equal(operation.status,'succeeded');
  assert.ok(operation.result.id);
  assert.ok(!JSON.stringify(operation.result).includes(args.name));
  const detail=await client.callTool({name:'get_symptom',arguments:{id:operation.result.id}});
  assert.equal(detail.structuredContent.data.symptomId,operation.result.id);
  const retried=await client.callTool({name:'create_symptom',arguments:args});assert.equal(retried.structuredContent.data.operationId,operation.operationId);
  assert.equal((await fetch(`http://127.0.0.1:${mcpPort}/api/agent/settings`,{headers:{Authorization:'Bearer '+grant.token}})).status,local?403:404);
  assert.equal((await fetch(`http://127.0.0.1:${mcpPort}/mcp`,{method:'POST',headers:{cookie,'x-trim-userid':'1000','x-trim-isadmin':'true'}})).status,401);
  const pending=await client.callTool({name:'create_reminder',arguments:{memberId:member.id,title:'合成提醒',dueAt:'2027-01-01',requestId:'built-instance-confirm-001'}});assert.equal(pending.structuredContent.data.status,'pending');
  assert.equal(pending.structuredContent.data.result,null);
  const beforeDecision=await data('agent/operations/'+pending.structuredContent.data.operationId);
  assert.ok(beforeDecision.available&&beforeDecision.args);
  await data('agent/decide','POST',{id:pending.structuredContent.data.operationId,reject:false});
  const afterDecision=await data('agent/operations/'+pending.structuredContent.data.operationId);
  assert.equal(afterDecision.args,null);assert.ok(afterDecision.result.id);
  assert.equal((await client.callTool({name:'get_operation',arguments:{operationId:pending.structuredContent.data.operationId}})).structuredContent.data.status,'succeeded');
  if(process.argv.includes('--codex')&&local){
   let raw='';const args=['exec','--disable','system_proxy_fallback','--ephemeral','--ignore-user-config','--skip-git-repo-check','-C',root,'-s','read-only','-c','approval_policy="never"','-c',`mcp_servers.health_records_test={url="http://127.0.0.1:${mcpPort}/mcp",bearer_token_env_var="HEALTH_MCP_TEST_TOKEN",required=true}`,'--json'];
   if(process.env.CODEX_TEST_CREDENTIALS_STORE)args.push('-c',`cli_auth_credentials_store=${JSON.stringify(process.env.CODEX_TEST_CREDENTIALS_STORE)}`);
   args.push('仅使用 health_records_test MCP 验收。禁止 shell、文件操作及其他 MCP。依次真实调用 get_context、list_capabilities、list_members。只读，不输出成员信息、凭据或档案。只回答成功或失败。');
   const independentEnvironment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('CODEX_')||key==='CODEX_HOME'));
   const agent=spawn(process.env.CODEX_BIN||'codex',args,{env:{...independentEnvironment,NO_PROXY:'127.0.0.1,localhost,::1',no_proxy:'127.0.0.1,localhost,::1',HEALTH_MCP_TEST_TOKEN:grant.token},stdio:['ignore','pipe','pipe']});agent.stdout.on('data',c=>raw+=c);agent.stderr.on('data',c=>raw+=c);
   const timer=setTimeout(()=>agent.kill('SIGTERM'),180000);const code=await new Promise((resolve,reject)=>{agent.once('exit',resolve);agent.once('error',reject);});clearTimeout(timer);
   const safe=raw.replaceAll(grant.token,'[REDACTED]');assert.equal(code,0,safe.slice(0,2000)+'\n'+safe.slice(-2000));
   const events=safe.split('\n').flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}});
   const calls=events.filter(e=>e.type==='item.completed'&&e.item?.type==='mcp_tool_call').map(e=>e.item);
   for(const name of ['get_context','list_capabilities','list_members'])assert.ok(calls.some(c=>c.server==='health_records_test'&&c.tool===name&&c.status==='completed'&&!c.error),`Agent did not execute ${name}`);
   console.log(JSON.stringify({mode,realAgent:true,passed:true,tools:calls.map(c=>c.tool)}));
  }
  await data('agent/grants/'+grant.id,'PUT',{name:grant.name??'合成实例验收',memberIds:[member.id],scopes:['reports:read'],toolNames:['get_report'],directScopes:[],days:7});
  const oldOperation=await data('agent/operations/'+operation.operationId);
  assert.equal(oldOperation.result,null);assert.equal(oldOperation.args,null);
  const narrowed=await client.callTool({name:'create_symptom',arguments:{...args,requestId:'after-scope-reduction-001'}});assert.equal(narrowed.isError,true);
  const perGrantAudit=await data('agent/audit?grantId='+grant.id);assert.ok(perGrantAudit.items.some(item=>item.tool==='grant.update'));
  const auditFirst=await data('agent/audit?grantId='+grant.id+'&page=1&pageSize=2');assert.equal(auditFirst.items.length,2);assert.ok(auditFirst.total>2);assert.ok(auditFirst.items.every(item=>item.details&&typeof item.details==='object'));
  const auditSecond=await data('agent/audit?grantId='+grant.id+'&page=2&pageSize=2&snapshot='+auditFirst.snapshot);assert.ok(auditSecond.items.every(item=>!auditFirst.items.some(previous=>previous.id===item.id)));
  assert.ok(!JSON.stringify([...auditFirst.items,...auditSecond.items]).includes('合成验收记录'));
  const operationPage=await data('agent/operations?grantId='+grant.id+'&page=1&pageSize=1');assert.equal(operationPage.items.length,1);assert.ok(operationPage.total>=2);assert.equal((await api('agent/audit?page=0')).status,400);
  await data('agent/revoke','POST',{id:grant.id});
  const denied=await fetch(`http://127.0.0.1:${mcpPort}/mcp`,{method:'POST',headers:{Authorization:'Bearer '+grant.token}});assert.equal(denied.status,401);
  await data('agent/settings','PUT',{...state.settings,enabled:false});
  console.log(JSON.stringify({mode,passed:true,isolated:true,sdk:true,basicWrite:true,humanConfirmation:true,revoked:true,listenerDisabled:true,sharedPort:local,agentGuide:true,localUpdater:true}));
 }catch(error){console.error(`MCP instance ${mode} failed: ${error.message}`);throw error;}
 finally{await client?.close();if(mode==='docker')spawnSync('docker',['rm','-f',containerName],{stdio:'ignore'});child.kill('SIGTERM');if(child.exitCode===null)await once(child,'exit');rmSync(root,{recursive:true,force:true});}
}
if(process.argv.includes('--docker'))await verify('docker');else{await verify('fnos');await verify('local');}
