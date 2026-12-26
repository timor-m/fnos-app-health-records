import { getAppConfig as requireConfigForTest } from '../utils/runtime-config';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDatabase, closeDatabaseForTests } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { createAgentGrant, authenticateAgent, revokeAgentGrant, writeAgentSettings } from '../services/agent-access.service';
import { callAgentTool, executeAgentOperation } from '../services/agent-operation.service';
import { getReportDetail } from '../services/records.service';
const user:RequestUser={id:'agent-test',displayName:'合成账号',provider:'development',authenticated:true,isAdmin:true,isGatewayAdmin:true};
async function fixture(run:()=>unknown|Promise<unknown>){const dir=mkdtempSync(join(tmpdir(),'health-agent-')),before={...process.env};process.env.STORAGE_DIR=dir;process.env.NODE_ENV='development';try{
 const db=getDatabase();db.prepare('INSERT INTO users(id,display_name,is_gateway_admin) VALUES(?,?,1)').run(user.id,user.displayName);
 db.prepare("INSERT INTO user_identities(id,user_id,provider,subject) VALUES('identity',?,'development','agent-test')").run(user.id);
 for(const id of ['member-a','member-b']){db.prepare('INSERT INTO health_members(id,display_name,created_by) VALUES(?,?,?)').run(id,'合成成员',user.id);db.prepare("INSERT INTO member_permissions(member_id,user_id,permission,granted_by,can_manage_sharing) VALUES(?,?,'manager',?,1)").run(id,user.id,user.id);}
 writeAgentSettings(user,{enabled:true,listenMode:'local',listenPort:3346,publicUrl:'http://127.0.0.1:3346/mcp',consoleUrl:'http://127.0.0.1:3334'});await run();
 }finally{closeDatabaseForTests();process.env=before;rmSync(dir,{recursive:true,force:true});}}
function grant(direct=true){const issued=createAgentGrant(user,{name:'合成客户端',memberIds:['member-a'],scopes:['members:read','symptoms:write','symptoms:read','reports:read','reports:write'],directScopes:direct?['reports:write','symptoms:write']:[],days:7});return {issued,grant:authenticateAgent('Bearer '+issued.token)};}
import { createManualObservation } from '../services/observation-field-overrides.service';
function seedReport(){
 const reportId='synthetic-report';
 getDatabase().prepare("INSERT INTO reports(id,member_id,created_by,report_type,title,status) VALUES(?,'member-a',?,'lab','合成报告','needs_review')").run(reportId,user.id);
 createManualObservation(user,reportId,{itemName:'合成指标',resultText:'阴性'});
 return {reportId};
}
const symptom={memberId:'member-a',name:'合成症状',startedAt:'2025-01-01'};
test('retired tools cannot be granted, restored from old snapshots or confirmed',()=>fixture(async()=>{
 const {grant:g,issued}=grant(false),db=getDatabase();
 const {agentToolDefinitions}=await import('../services/agent-tools.service');
 const {getAgentOperation}=await import('../services/agent-operation.service');
 const removed='scan_member_report_quality get_report_quality_summary list_observation_review_issues get_report_review_context preview_report_corrections preview_trend_admission apply_report_corrections list_report_correction_history undo_report_corrections create_structured_report validate_structured_report append_structured_observations review_report_observations get_report_ocr get_report_page_ocr download_report_page download_report_original export_member normalize_indicators queue_ai_batch organize_health_process queue_report_ai import_nas_reports run_backup_schedule restore_backup clear_user_audit set_member_permission reset_local_account_password create_feedback decide_duplicate_reports_batch'.split(' ');
 const names=new Set(agentToolDefinitions().map(t=>t.name));
 const pending=callAgentTool(g,'create_symptom',{...symptom,requestId:'retired-write-001'}) as any;
 db.prepare('UPDATE agent_operations SET tool=? WHERE id=?').run('create_structured_report',pending.operationId);
 db.prepare('UPDATE agent_grants SET tools_json=?,scopes_json=? WHERE id=?').run(JSON.stringify(['get_report',...removed]),JSON.stringify(['reports:read','reports:write','files:read']),g.id);
 const old=authenticateAgent('Bearer '+issued.token);
 assert.deepEqual(old.toolNames,['get_report']);assert.ok(!old.scopes.includes('files:read'));
 for(const name of removed){
   assert.ok(!names.has(name),name);assert.throws(()=>callAgentTool(old,name,{}),/工具不存在/);
   assert.throws(()=>createAgentGrant(user,{name:'合成',memberIds:g.memberIds,scopes:old.scopes,toolNames:[name],days:7}));
 }
 assert.equal(getAgentOperation(user,pending.operationId).available,false);
 assert.throws(()=>executeAgentOperation(user,pending.operationId));
 assert.throws(()=>callAgentTool(old,'get_operation',{operationId:pending.operationId}));
 assert.equal(db.prepare('SELECT count(*) AS n FROM reports').get()!.n,0);
}));
test('prepare does not write, confirmation rechecks scope, rejection and revoked credentials block execution',()=>fixture(()=>{
 const {issued,grant:g}=grant(false);const pending=callAgentTool(g,'create_symptom',{...symptom,requestId:'pending-report-01'}) as any;
 assert.equal(pending.status,'pending');assert.equal(getDatabase().prepare('SELECT count(*) AS n FROM health_process_symptoms').get()!.n,0);
 const result=executeAgentOperation(user,pending.operationId) as any;assert.equal(result.status,'succeeded');
 const pending2=callAgentTool(g,'create_symptom',{...symptom,requestId:'pending-report-02'}) as any;
 revokeAgentGrant(user,issued.id);assert.throws(()=>executeAgentOperation(user,pending2.operationId));assert.throws(()=>authenticateAgent('Bearer '+issued.token));
}));
test('official SDK connects to independent HTTP, discovers scoped tools and persists a symptom; private routes are unreachable',()=>fixture(async()=>{
 const {createServer}=await import('node:net');
 const reservation=createServer();await new Promise<void>(resolve=>reservation.listen(0,'127.0.0.1',resolve));const port=(reservation.address() as {port:number}).port;await new Promise<void>(resolve=>reservation.close(()=>resolve()));
 const {syncAgentListener,closeAgentListener}=await import('../services/agent-listener.service');
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
 writeAgentSettings(user,{enabled:true,listenMode:'local',listenPort:port,publicUrl:`http://127.0.0.1:${port}/mcp`,consoleUrl:'http://127.0.0.1:3334'});
 const {issued}=grant(),client=new Client({name:'health-synthetic-test',version:'1.0.0'});
 try{
  await syncAgentListener();await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`),{requestInit:{headers:{Authorization:'Bearer '+issued.token}}}));
  const tools=await client.listTools();assert.ok(tools.tools.some(t=>t.name==='create_symptom'));assert.ok(!tools.tools.some(t=>t.name==='delete_backup'));
  const result=await client.callTool({name:'create_symptom',arguments:{...symptom,requestId:'sdk-report-create-01'}});assert.ok(!result.isError);const data=(result.structuredContent as any).data;assert.equal(data.status,'succeeded');assert.equal((await client.callTool({name:'get_symptom',arguments:{id:data.result.id}})).isError??false,false);
  const denied=await client.callTool({name:'create_symptom',arguments:{...symptom,memberId:'member-b',requestId:'sdk-cross-member-01'}});assert.equal(denied.isError,true);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/agent/settings`,{headers:{Authorization:'Bearer '+issued.token,'x-trim-isadmin':'true'}})).status,404);
  assert.equal((await fetch(`http://127.0.0.1:${port}/mcp`,{method:'POST',headers:{Origin:'https://untrusted.invalid',Authorization:'Bearer '+issued.token}})).status,403);
 }finally{await client.close();await closeAgentListener();}
}));
test('MCP writes and reads measurement, medication, intake, vaccination, symptom and reminder through real business services',()=>fixture(()=>{
 const issued=createAgentGrant(user,{name:'合成全域客户端',memberIds:['member-a'],scopes:['measurements:read','measurements:write','medications:read','medications:write','vaccinations:read','vaccinations:write','symptoms:read','symptoms:write','reminders:read','reminders:write'],directScopes:['measurements:write','medications:write','vaccinations:write','symptoms:write','reminders:write'],days:7});
 const g=authenticateAgent('Bearer '+issued.token);
 let n=0;function write(tool:string,args:Record<string,unknown>){const result=callAgentTool(g,tool,{...args,requestId:'domain-write-'+(++n)}) as any;assert.equal(result.status,'succeeded',tool);return result.result;}
 const m=write('create_measurement',{memberId:'member-a',recordedAt:'2025-01-01T08:00:00',channel:'manual',templateId:'blood_pressure',samples:[{canonicalKey:'vital_systolic_bp',value:125,unit:'mmHg',pairGroup:'bp'},{canonicalKey:'vital_diastolic_bp',value:80,unit:'mmHg',pairGroup:'bp'}]});
 assert.equal((callAgentTool(g,'get_measurement',{id:m.id}) as any).items.length,2);
 const med=write('create_medication',{memberId:'member-a',medicationName:'合成药品',confirmed:true,startedAt:'2025-01-01',dose:'1',doseUnit:'片'});
 const intake=write('create_medication_intake',{memberId:'member-a',courseId:med.id,takenAt:'2025-01-02',amount:'1',amountUnit:'片'});
 assert.equal((callAgentTool(g,'get_medication_intake',{id:intake.id}) as any).amount,'1');
 const v=write('create_vaccination',{memberId:'member-a',vaccineName:'合成疫苗',administeredAt:'2025-01-01'});
 assert.equal((callAgentTool(g,'get_vaccination',{id:v.id}) as any).vaccineName,'合成疫苗');
 const symptom=write('create_symptom',{memberId:'member-a',name:'合成症状',startedAt:'2025-01-01'});
 assert.equal((callAgentTool(g,'get_symptom',{id:symptom.id}) as any).symptomId,symptom.id);
 const reminder=write('create_reminder',{memberId:'member-a',title:'合成复查',dueAt:'2027-01-01'});
 assert.ok((callAgentTool(g,'list_reminders',{memberId:'member-a'}) as any[]).some(r=>r.id===reminder.id));
}));
test('binary file upload is grant-bound, size-checked, and imports through the normal queue without exposing private routes',()=>fixture(async()=>{
 const {createServer}=await import('node:net');const reservation=createServer();await new Promise<void>(resolve=>reservation.listen(0,'127.0.0.1',resolve));const port=(reservation.address() as {port:number}).port;await new Promise<void>(resolve=>reservation.close(()=>resolve()));
 const {syncAgentListener,closeAgentListener}=await import('../services/agent-listener.service');
 writeAgentSettings(user,{enabled:true,listenMode:'local',listenPort:port,publicUrl:`http://127.0.0.1:${port}/mcp`,consoleUrl:'http://127.0.0.1:3334'});
 const issued=createAgentGrant(user,{name:'合成文件客户端',memberIds:['member-a'],scopes:['files:write','reports:write'],directScopes:['files:write'],days:7}),g=authenticateAgent('Bearer '+issued.token);
 const data=Buffer.from('%PDF-1.4\n%synthetic fixture\n%%EOF');
 const transfer=(callAgentTool(g,'create_file_upload',{memberId:'member-a',originalName:'synthetic.pdf',size:data.length,requestId:'file-upload-request-01'}) as any).result;
 try{
  await syncAgentListener();
  assert.equal((await fetch(transfer.url,{method:'PUT',headers:{Authorization:'Bearer '+issued.token},body:data})).status,404);
  getDatabase().prepare("UPDATE agent_transfers SET direction='download' WHERE id=?").run(transfer.handle);
  assert.equal((await fetch(transfer.url,{headers:{Authorization:'Bearer '+issued.token,...transfer.headers}})).status,403);
  getDatabase().prepare("UPDATE agent_transfers SET direction='upload' WHERE id=?").run(transfer.handle);
  const received=await fetch(transfer.url,{method:'PUT',headers:{Authorization:'Bearer '+issued.token,...transfer.headers},body:data});assert.equal(received.status,200);
  const {agentUploadedFile}=await import('../services/agent-file.service');assert.equal(agentUploadedFile(g,transfer.handle,'member-a').size,data.length);
  assert.throws(()=>agentUploadedFile(g,transfer.handle,'member-b'));
  const saved=callAgentTool(g,'import_uploaded_reports',{memberId:'member-a',handles:[transfer.handle],requestKey:'synthetic-file-request-0001',requestId:'file-import-request-01'}) as any;
  assert.equal(saved.status,'running');await new Promise(resolve=>setTimeout(resolve,20));assert.equal((callAgentTool(g,'get_operation',{operationId:saved.operationId}) as any).status,'succeeded');assert.equal(getDatabase().prepare('SELECT count(*) AS n FROM report_pages').get()!.n,1);assert.ok(Number(getDatabase().prepare('SELECT count(*) AS n FROM processing_jobs').get()!.n)>0);
 }finally{await closeAgentListener();}
}));
test('listener port conflict rolls configuration back and keeps the existing endpoint alive',()=>fixture(async()=>{
 const {createServer}=await import('node:net');const reservation=createServer();await new Promise<void>(resolve=>reservation.listen(0,'127.0.0.1',resolve));const occupied=(reservation.address() as {port:number}).port;
 const {configureAgentListener,closeAgentListener}=await import('../services/agent-listener.service');const {agentSettings}=await import('../services/agent-access.service');
 try{await assert.rejects(()=>configureAgentListener(user,{enabled:true,listenMode:'local',listenPort:occupied,publicUrl:`http://127.0.0.1:${occupied}/mcp`,consoleUrl:'http://127.0.0.1:3334'}));assert.equal(agentSettings().listenPort,3346);}finally{await closeAgentListener();await new Promise<void>(resolve=>reservation.close(()=>resolve()));}
}));
test('startup adds MCP tables after a backup, preserves records and is idempotent',()=>fixture(()=>{
 const db=getDatabase();const before=Number(db.prepare('SELECT count(*) AS n FROM health_members').get()!.n);
 const imported=seedReport();
 db.prepare("UPDATE observation_normalizations SET source_origin='manual_confirmation',source_name='synthetic retained provenance' WHERE observation_id IN (SELECT id FROM observations WHERE report_id=?)").run(imported.reportId);
 const provenance=db.prepare('SELECT observation_id,source_origin,source_name FROM observation_normalizations ORDER BY observation_id').all();assert.ok(provenance.length>0);
 db.exec('DROP TABLE agent_transfers; DROP TABLE agent_report_sources; DROP TABLE agent_audit; DROP TABLE agent_operations; DROP TABLE agent_grants');
 closeDatabaseForTests();const reopened=getDatabase();assert.equal(reopened.prepare('SELECT count(*) AS n FROM health_members').get()!.n,before);
 assert.ok(reopened.prepare("SELECT 1 FROM sqlite_master WHERE name='agent_grants'").get());
 assert.deepEqual(reopened.prepare('SELECT observation_id,source_origin,source_name FROM observation_normalizations ORDER BY observation_id').all(),provenance);
 const {storageDir}=requireConfigForTest();
 const backups=readdirSync(join(storageDir,'backups','db'));assert.ok(backups.length>0);
 closeDatabaseForTests();getDatabase();assert.equal(readdirSync(join(storageDir,'backups','db')).length,backups.length);
}));
async function settled(g:Parameters<typeof callAgentTool>[0],operationId:string){for(let n=0;n<200;n++){const result=callAgentTool(g,'get_operation',{operationId}) as any;if(result.status!=='running')return result;await new Promise(r=>setTimeout(r,10));}throw Error('operation timeout');}
test('grant expiry and lost membership are rechecked and retained operation payloads are purged without re-execution',()=>fixture(()=>{
 const {issued,grant:g}=grant();const saved=callAgentTool(g,'create_symptom',{...symptom,requestId:'retained-payload-01'}) as any;
 const db=getDatabase();db.prepare('UPDATE agent_operations SET created_at=? WHERE id=?').run(Date.now()-31*86400000,saved.operationId);
 cleanupAgentOperationsForTest();const row=db.prepare('SELECT args_json,result_json FROM agent_operations WHERE id=?').get(saved.operationId)!;assert.equal(row.args_json,'{}');assert.equal(row.result_json,null);
 assert.equal((callAgentTool(g,'create_symptom',{...symptom,requestId:'retained-payload-01'}) as any).status,'succeeded');assert.equal(db.prepare('SELECT count(*) AS n FROM health_process_symptoms').get()!.n,1);
 db.prepare('DELETE FROM member_permissions WHERE member_id=? AND user_id=?').run('member-a',user.id);
 assert.throws(()=>authenticateAgent('Bearer '+issued.token));
}));
import { cleanupAgentOperations as cleanupAgentOperationsForTest } from '../services/agent-operation.service';
test('all registered tools have strict schemas, unique names and scoped discovery; binary transfer concurrency is bounded and revocable',()=>fixture(async()=>{
 const {agentToolDefinitions,listAgentTools,validateAgentArguments}=await import('../services/agent-tools.service');const {agentScopes}=await import('../services/agent-access.service');
 const definitions=agentToolDefinitions();assert.equal(new Set(definitions.map(t=>t.name)).size,definitions.length);
 const issued=createAgentGrant(user,{name:'合成完整发现',memberIds:['member-a'],scopes:agentScopes,days:7}),g=authenticateAgent('Bearer '+issued.token);
 const visible=listAgentTools(g,user);assert.ok(visible.length===definitions.length);
 for(const tool of definitions){assert.equal(tool.schema.additionalProperties,false,tool.name);assert.throws(()=>validateAgentArguments(tool,{unrecognizedContractField:true}),tool.name);assert.equal(tool.write,tool.scope.endsWith(':write'));}
 const transfer=await import('../services/agent-transfer-state');let cancelled=0;const releases=Array.from({length:4},()=>transfer.reserveAgentTransfer(g.id,()=>{cancelled++;}));assert.throws(()=>transfer.reserveAgentTransfer(g.id,()=>{}));transfer.cancelAgentGrantTransfers(g.id);assert.equal(cancelled,4);for(const release of releases)release();transfer.reserveAgentTransfer(g.id,()=>{})();
}));
test('single indicator creation remains versioned and idempotent and rejects batch payloads',()=>fixture(()=>{
 const {grant:g}=grant();
 const {reportId}=seedReport();
 const report=getReportDetail(user,reportId);
 const args={reportId,expectedSourceVersion:report.sourceVersion,itemName:'合成单项',resultText:'合成结果',requestId:'single-observation-01'};
 assert.throws(()=>callAgentTool(g,'create_report_observation',{...args,observations:[args]}));
 const saved=callAgentTool(g,'create_report_observation',args) as any;
 assert.equal(saved.status,'succeeded');
 assert.equal((callAgentTool(g,'create_report_observation',args) as any).operationId,saved.operationId);
 assert.equal(getReportDetail(user,reportId).observations.length,report.observations.length+1);
 assert.throws(()=>callAgentTool(g,'create_report_observation',{...args,requestId:'single-observation-02'}));
}));
test('report metadata and note writes with service-owned transactions finish through persisted operations',()=>fixture(async()=>{
 const {grant:g}=grant();const report=seedReport();
 const detail=getReportDetail(user,report.reportId);
 const update=callAgentTool(g,'update_report',{id:detail.id,title:'合成更新标题',expectedSourceVersion:detail.sourceVersion,requestId:'legacy-update-report-01'}) as any;
 assert.equal(update.status,'running');assert.equal((await settled(g,update.operationId)).status,'succeeded');assert.equal(getReportDetail(user,detail.id).title,'合成更新标题');
 const note=callAgentTool(g,'save_report_note',{reportId:detail.id,contentText:'合成补充记录',assets:[],requestId:'legacy-create-note-01'}) as any;assert.equal((await settled(g,note.operationId)).status,'succeeded');
 assert.equal((callAgentTool(g,'list_report_notes',{id:detail.id}) as any).notes.length,1);
}));
test('default structured output masks identifying fields and never exposes internal storage paths',()=>fixture(async()=>{
 const {protectAgentOutput}=await import('../services/agent-output');const {grant:g}=grant();
 const value={ocrText:'removed',phone:'13800138000',numericValue:2,unit:'mg/L',sourcePath:'/private/synthetic',nested:{identityNumber:'110101199001010011'}};
 assert.deepEqual(protectAgentOutput(g,value),{numericValue:2,unit:'mg/L',nested:{}});
 assert.deepEqual(protectAgentOutput({...g,scopes:[...g.scopes,'identity:read']},value),{phone:value.phone,numericValue:2,unit:'mg/L',nested:value.nested});
}));
test('official SDK paginates the complete authorized tool catalog without dropping capabilities',()=>fixture(async()=>{
 const {createServer}=await import('node:net');const reserve=createServer();await new Promise<void>(r=>reserve.listen(0,'127.0.0.1',r));const port=(reserve.address() as {port:number}).port;await new Promise<void>(r=>reserve.close(()=>r()));
 const {agentScopes}=await import('../services/agent-access.service');const {listAgentTools}=await import('../services/agent-tools.service');const listener=await import('../services/agent-listener.service');
 const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');const {StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
 writeAgentSettings(user,{enabled:true,listenMode:'local',listenPort:port,publicUrl:`http://127.0.0.1:${port}/mcp`,consoleUrl:'http://127.0.0.1:3334'});
 const issued=createAgentGrant(user,{name:'合成分页客户端',memberIds:['member-a'],scopes:agentScopes,days:7}),g=authenticateAgent('Bearer '+issued.token),client=new Client({name:'synthetic-pagination',version:'1.0.0'});
 try{await listener.syncAgentListener();await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`),{requestInit:{headers:{Authorization:'Bearer '+issued.token}}}));let cursor:string|undefined;const names:string[]=[];
 do{const result=await client.listTools(cursor?{cursor}:undefined);assert.ok(result.tools.length<=50);names.push(...result.tools.map(t=>t.name));cursor=result.nextCursor;}while(cursor);
 assert.equal(names.length,listAgentTools(g,user).length+2);assert.equal(new Set(names).size,names.length);assert.ok(names.includes('create_file_upload'));assert.ok(!names.includes('restore_backup'));assert.ok(!names.includes('create_structured_report'));
 }finally{await client.close();await listener.closeAgentListener();}
}));
test('a grant snapshots individually selected tools and edits take effect immediately without rotating its Token',()=>fixture(async()=>{
 const access=await import('../services/agent-access.service'),{listAgentTools}=await import('../services/agent-tools.service');
 const issued=createAgentGrant(user,{name:'合成细项连接',memberIds:['member-a'],scopes:['reports:read','symptoms:write'],toolNames:['get_report'],days:7}),g=authenticateAgent('Bearer '+issued.token);
 assert.ok(listAgentTools(g,user).some(tool=>tool.name==='get_report'));assert.ok(!listAgentTools(g,user).some(tool=>tool.name==='create_symptom'));assert.throws(()=>callAgentTool(g,'create_symptom',{...symptom,requestId:'ungranted-new-tool-01'}));
 access.updateAgentGrant(user,issued.id,{name:'合成已更新连接',memberIds:['member-a'],scopes:['reports:read','symptoms:write'],directScopes:['symptoms:write'],toolNames:['get_report','create_symptom'],days:7});
 assert.equal((callAgentTool(g,'create_symptom',{...symptom,requestId:'granted-new-tool-01'}) as any).status,'succeeded');assert.equal(authenticateAgent('Bearer '+issued.token).name,'合成已更新连接');
 const logs=getDatabase().prepare('SELECT tool FROM agent_audit WHERE grant_id=?').all(g.id);assert.ok(logs.some(row=>row.tool==='grant.update'));
 access.updateAgentGrant(user,issued.id,{name:'合成只读连接',memberIds:['member-a'],scopes:['reports:read'],toolNames:['get_report'],days:7});assert.throws(()=>callAgentTool(g,'create_symptom',{...symptom,requestId:'removed-tool-01'}));
}));
test('Codex connection script is syntax-valid, prints configuration without credentials, and shell-quotes its address',()=>fixture(async()=>{
 const {agentClientSetupScript}=await import('../services/agent-client-setup.service'),{spawnSync}=await import('node:child_process');
 const url="https://example.invalid/mcp?synthetic='$(false)'";const script=agentClientSetupScript(url);
 assert.equal(spawnSync('/bin/sh',['-n'],{input:script,encoding:'utf8'}).status,0);
 const printed=spawnSync('/bin/sh',['-s','--','--print'],{input:script,encoding:'utf8'});assert.equal(printed.status,0);assert.equal(JSON.parse(printed.stdout).url,url);assert.ok(!script.includes('hr_mcp_'));
}));
test('confirmation entry follows the authenticated application origin and prefix and drops legacy custom mode',()=>fixture(async()=>{
 const {agentApplicationUrl,agentSettings}=await import('../services/agent-access.service');
 process.env.GATEWAY_PREFIX='/app/health';
 assert.equal(agentApplicationUrl('http://internal.local/api/agent/settings','https://nas.example:5667'),'https://nas.example:5667/app/health');
 assert.equal(agentApplicationUrl('http://127.0.0.1:3334/api/agent/settings'), 'http://127.0.0.1:3334/app/health');
 for(const origin of ['null','file:///tmp','https://user:password@nas.example','https://nas.example/other'])assert.throws(()=>agentApplicationUrl('http://internal.local',origin));
 const legacy={...agentSettings(),consoleUrlMode:'custom'};
 getDatabase().prepare("UPDATE app_settings SET value_json=? WHERE setting_key='agent.settings'").run(JSON.stringify(legacy));
 assert.equal('consoleUrlMode' in agentSettings(),false);
 writeAgentSettings(user,{...agentSettings(),consoleUrl:'https://nas.example:5667/app/health'});
 assert.equal(agentSettings().consoleUrl,'https://nas.example:5667/app/health');
 assert.equal(JSON.parse(String(getDatabase().prepare("SELECT value_json FROM app_settings WHERE setting_key='agent.settings'").get()!.value_json)).consoleUrlMode,undefined);
}));

test('a saved enabled listener reports bind failure and can retry the unchanged settings',()=>fixture(async()=>{
 const {createServer}=await import('node:net');const reservation=createServer();await new Promise<void>(resolve=>reservation.listen(0,'127.0.0.1',resolve));const port=(reservation.address() as {port:number}).port;
 const {agentSettings}=await import('../services/agent-access.service');
 const {syncAgentListener,configureAgentListener,closeAgentListener,agentListenerStatus}=await import('../services/agent-listener.service');
 writeAgentSettings(user,{...agentSettings(),listenPort:port,publicUrl:`http://127.0.0.1:${port}/mcp`});
 try{
  await assert.rejects(()=>syncAgentListener());assert.equal(agentListenerStatus().enabled,true);assert.equal(agentListenerStatus().listening,false);assert.ok(agentListenerStatus().error?.includes('端口'));
  await new Promise<void>(resolve=>reservation.close(()=>resolve()));
  const result=await configureAgentListener(user,agentSettings());assert.equal(result.listener.enabled,true);assert.equal(result.listener.listening,true);assert.equal(result.listener.error,null);
 }finally{await closeAgentListener();if(reservation.listening)await new Promise<void>(resolve=>reservation.close(()=>resolve()));}
}));

test('MCP grants support 365 days, reject unsupported durations and retain expiry when policy changes',()=>fixture(async()=>{
 const policy={name:'合成年授权',memberIds:['member-a'],scopes:['reports:read'],days:365};
 const before=Date.now(),issued=createAgentGrant(user,policy),after=Date.now();
 assert.ok(issued.expiresAt>=before+365*86400000&&issued.expiresAt<=after+365*86400000);
 assert.equal(authenticateAgent('Bearer '+issued.token).expiresAt,issued.expiresAt);
 for(const days of [0,364,366,365.5])assert.throws(()=>createAgentGrant(user,{...policy,days}));
 const {updateAgentGrant}=await import('../services/agent-access.service');
 updateAgentGrant(user,issued.id,{...policy,name:'合成年授权已调整',days:30});
 assert.equal(authenticateAgent('Bearer '+issued.token).expiresAt,issued.expiresAt);
 getDatabase().prepare('UPDATE agent_grants SET expires_at=? WHERE id=?').run(Date.now()-1,issued.id);
 assert.throws(()=>authenticateAgent('Bearer '+issued.token));
}));

test('audit pages stay grant/owner scoped, stable while new calls arrive, and reject invalid pagination',()=>fixture(async()=>{
 const {listAgentAudit,parseAgentLogPage,writeAgentAudit}=await import('../services/agent-audit.service');
 const {grant:g}=grant(),{grant:other}=grant();
 for(let n=0;n<25;n++)writeAgentAudit(g.id,'get_context',n%2?'failed':'succeeded',{event:'call',mode:'read',durationMs:n});
 writeAgentAudit(other.id,'get_report','succeeded');
 const first=listAgentAudit(user,g.id,{page:1,pageSize:10});assert.equal(first.items.length,10);assert.equal(first.total,26);assert.equal(first.totalPages,3);
 writeAgentAudit(g.id,'get_context','succeeded');
 const second=listAgentAudit(user,g.id,{page:2,pageSize:10,snapshot:first.snapshot});assert.equal(second.total,first.total);assert.ok(second.items.every(row=>!first.items.some(previous=>previous.id===row.id)));
 const failed=listAgentAudit(user,g.id,{page:1,pageSize:20,status:'failed'});assert.equal(failed.total,12);assert.ok(failed.items.every(row=>row.status==='failed'));
 assert.equal(listAgentAudit({...user,id:'different-owner'},g.id,{page:1,pageSize:10}).total,0);
 const clamped=listAgentAudit(user,g.id,{page:999,pageSize:10});assert.equal(clamped.page,clamped.totalPages);
 for(const query of [{page:0},{page:1.5},{pageSize:0},{pageSize:101},{status:'invalid'},{snapshot:-1},{grantId:['invalid']}])assert.throws(()=>parseAgentLogPage(query));
}));
test('call details record safe durations, execution modes and denial categories without inputs or error text',()=>fixture(async()=>{
 const {grant:g}=grant();callAgentTool(g,'get_context',{});
 const sensitive='synthetic-sensitive-value-never-log';
 assert.throws(()=>callAgentTool(g,'get_report',{id:sensitive,unexpected:sensitive}));
 assert.throws(()=>callAgentTool(g,'list_medications',{}));
 assert.throws(()=>callAgentTool(g,sensitive,{}));
 const rows=getDatabase().prepare('SELECT tool,status,details_json FROM agent_audit WHERE grant_id=? ORDER BY id').all(g.id);
 const calls=rows.map(row=>({tool:String(row.tool),status:String(row.status),details:JSON.parse(String(row.details_json))}));
 assert.ok(calls.some(row=>row.tool==='get_context'&&row.details.event==='call'&&row.details.mode==='read'&&row.details.durationMs>=0));
 assert.ok(calls.some(row=>row.status==='denied'&&row.details.errorCode==='ACCESS_DENIED'));
 assert.ok(calls.some(row=>row.tool==='unknown_tool'&&row.details.errorCode==='NOT_FOUND'));
 assert.equal(JSON.stringify(rows).includes(sensitive),false);assert.equal(JSON.stringify(rows).includes('unexpected'),false);
 assert.ok(calls.some(row=>row.details.errorCode==='INVALID_ARGUMENTS'&&row.details.parameterFields.includes('id')));
}));
test('operation history paginates beyond fifty records and merges durable receipts without duplicates',()=>fixture(async()=>{
 const {grant:g}=grant(false),db=getDatabase(),now=Date.now();
 const insert=db.prepare("INSERT INTO agent_operations(id,grant_id,request_id,tool,args_json,digest,status,result_json,created_at,expires_at) VALUES(?,?,?,'create_structured_report','{}','synthetic',?,NULL,?,?)");
 for(let n=0;n<61;n++)insert.run('agentop_'+n.toString(16).padStart(32,'0'),g.id,'synthetic-page-'+n,n%2?'succeeded':'pending',now+n,now+60000);
 const {writeAgentReceipt}=await import('../services/agent-receipt.service');
 for(const n of [0,99])writeAgentReceipt({id:'agentop_'+n.toString(16).padStart(32,'0'),grantId:g.id,userId:user.id,tool:'create_structured_report',status:'succeeded',createdAt:now+100+n,result:{private:'synthetic value not returned in list'}});
 const {listAgentOperations}=await import('../services/agent-operation.service');
 const pages=Array.from({length:4},(_,n)=>listAgentOperations(user,g.id,{page:n+1,pageSize:20}) as {items:any[];total:number});
 assert.ok(pages.every(page=>page.total===62));const ids=pages.flatMap(page=>page.items.map(item=>item.id));assert.equal(ids.length,62);
 const firstThree=pages.slice(0,3).flatMap(page=>page.items.map(item=>item.id));assert.equal(firstThree.length,60);assert.equal(new Set(firstThree).size,60);
 const last=listAgentOperations(user,g.id,{page:4,pageSize:20}) as any;assert.equal(last.items.length,2);assert.equal(new Set([...firstThree,...last.items.map((row:any)=>row.id)]).size,62);
 assert.equal(JSON.stringify(pages).includes('private'),false);
 const scoped=listAgentOperations({...user,id:'different-owner'},g.id,{page:1,pageSize:10}) as any;assert.equal(scoped.total,0);
 const pending=listAgentOperations(user,g.id,{page:1,pageSize:100,status:'pending'}) as any;assert.equal(pending.total,31);assert.ok(pending.items.every((row:any)=>row.status==='pending'));
}));
test('legacy audit metadata is added after backup and preserves historical rows across repeated startup',()=>fixture(()=>{
 const {grant:g}=grant();const db=getDatabase(),count=db.prepare('SELECT count(*) AS n FROM agent_audit').get()!.n;
 db.exec('ALTER TABLE agent_audit DROP COLUMN details_json');
 const dir=join(requireConfigForTest().storageDir,'backups','db');let before=0;try{before=readdirSync(dir).length;}catch{}
 closeDatabaseForTests();const repaired=getDatabase();assert.equal(repaired.prepare('SELECT count(*) AS n FROM agent_audit').get()!.n,count);
 assert.equal(repaired.prepare('SELECT details_json FROM agent_audit WHERE grant_id=?').get(g.id)!.details_json,'{}');
 const backups=readdirSync(dir).length;assert.ok(backups>before);
 closeDatabaseForTests();getDatabase();assert.equal(readdirSync(dir).length,backups);
}));
test('legacy transfers gain scope columns after backup, expire safely and reopen idempotently',()=>fixture(()=>{
 const {grant:g}=grant(),db=getDatabase();
 db.exec('ALTER TABLE agent_transfers RENAME COLUMN subject_member_id TO member_id; ALTER TABLE agent_transfers DROP COLUMN resource_kind; ALTER TABLE agent_transfers DROP COLUMN resource_id');
 db.prepare("INSERT INTO agent_transfers VALUES('legacy',?,'member-a','download','hash','original','synthetic',1,1,?)").run(g.id,Date.now()+60000);
 const dir=join(requireConfigForTest().storageDir,'backups','db');
 let previous=0;try{previous=readdirSync(dir).length;}catch{}
 closeDatabaseForTests();
 const row=getDatabase().prepare("SELECT * FROM agent_transfers WHERE id='legacy'").get()!;
 assert.equal(row.subject_member_id,'member-a');assert.equal(row.resource_kind,null);assert.equal(row.resource_id,null);assert.equal(row.expires_at,0);
 const backups=readdirSync(dir).length;assert.ok(backups>previous);
 closeDatabaseForTests();getDatabase();assert.equal(readdirSync(dir).length,backups);
}));
test('normalization separates ABI sides and respects specimen and unit conversion',()=>fixture(async()=>{
 const {normalizeObservation,convertUnit}=await import('../services/indicator-normalization.service');
 const base={id:'synthetic',reportId:'synthetic',sectionName:'动脉检查',itemCode:'ABI',normalizedName:'ABI',resultText:'1',numericValue:1,unit:null,referenceText:null,reportType:'laboratory',hospitalName:null,performingDepartment:null,reportingDepartment:null};
 for(const [itemName,canonicalKey] of [['踝臂指数(左踝)','vascular_abi_left'],['踝肱指数（右踝）','vascular_abi_right'],['ABI','vascular_abi']]){
   assert.equal(normalizeObservation({...base,itemName}).canonicalKey,canonicalKey);
 }
 const cell={...base,itemName:'红细胞(RBC)',itemCode:'RBC',normalizedName:'红细胞'};
 assert.notEqual(normalizeObservation({...cell,sectionName:'精液分析'}).canonicalKey,'cbc_rbc');
 assert.equal(normalizeObservation({...cell,sectionName:'血常规'}).canonicalKey,'cbc_rbc');
 for(const unit of ['ug/mL','μg/ml','µg/mL']){
   assert.equal(convertUnit('laboratory_cholic_acid',2,unit,'mg/L'),2);
   assert.equal(convertUnit('laboratory_cholic_acid',2,'mg/L',unit),2);
 }
 assert.equal(convertUnit('laboratory_cholic_acid',2,'mg/mL','mg/L'),null);
}));
