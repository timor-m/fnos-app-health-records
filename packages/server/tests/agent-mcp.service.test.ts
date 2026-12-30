import { getAppConfig as requireConfigForTest } from '../utils/runtime-config';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDatabase, closeDatabaseForTests } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { createAgentGrant, authenticateAgent, revokeAgentGrant, writeAgentSettings, updateAgentGrant, agentUser } from '../services/agent-access.service';
import { callAgentTool, executeAgentOperation, getAgentOperation } from '../services/agent-operation.service';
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
 const removed='list_record_audit scan_member_report_quality get_report_quality_summary list_observation_review_issues get_report_review_context preview_report_corrections preview_trend_admission apply_report_corrections list_report_correction_history undo_report_corrections create_structured_report validate_structured_report append_structured_observations review_report_observations get_report_ocr get_report_page_ocr download_report_page download_report_original export_member normalize_indicators queue_ai_batch organize_health_process queue_report_ai import_nas_reports run_backup_schedule restore_backup clear_user_audit set_member_permission reset_local_account_password create_feedback decide_duplicate_reports_batch'.split(' ');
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
 const issued=createAgentGrant(user,{name:'合成文件客户端',memberIds:['member-a'],scopes:['files:write','reports:write'],directScopes:['files:write','reports:write'],days:7}),g=authenticateAgent('Bearer '+issued.token);
 const data=Buffer.from('%PDF-1.4\n%synthetic fixture\n%%EOF');
 const upload=callAgentTool(g,'create_file_upload',{memberId:'member-a',originalName:'synthetic.pdf',size:data.length,requestId:'file-upload-request-01'}) as any;
 const transfer=upload.result;
 const savedOperation=getDatabase().prepare('SELECT args_json,result_json FROM agent_operations WHERE id=?').get(upload.operationId)!;
 assert.equal(savedOperation.args_json,'{}');
 assert.ok(!String(savedOperation.result_json).includes(transfer.headers['X-MCP-Transfer']));
 assert.ok(!JSON.stringify(getAgentOperation(user,upload.operationId)).includes('X-MCP-Transfer'));
 const second=callAgentTool(g,'create_file_upload',{memberId:'member-a',originalName:'synthetic2.pdf',size:data.length,requestId:'file-upload-request-02'}) as any;
 const batch=callAgentTool(g,'import_uploaded_reports',{memberId:'member-a',handles:[transfer.handle,second.result.handle],requestKey:'synthetic-file-request-batch',requestId:'file-import-batch-01'}) as any;
 assert.equal(batch.status,'pending');
 assert.equal(getDatabase().prepare('SELECT count(*) AS n FROM report_pages').get()!.n,0);
 assert.equal(executeAgentOperation(user,batch.operationId,true).status,'rejected');
 try{
  await syncAgentListener();
  assert.equal((await fetch(transfer.url,{method:'PUT',headers:{Authorization:'Bearer '+issued.token},body:data})).status,404);
  getDatabase().prepare("UPDATE agent_transfers SET direction='download' WHERE id=?").run(transfer.handle);
  assert.equal((await fetch(transfer.url,{headers:{Authorization:'Bearer '+issued.token,...transfer.headers}})).status,403);
  getDatabase().prepare("UPDATE agent_transfers SET direction='upload' WHERE id=?").run(transfer.handle);
  const received=await fetch(transfer.url,{method:'PUT',headers:{Authorization:'Bearer '+issued.token,...transfer.headers},body:data});assert.equal(received.status,200);
  const {agentUploadedFile}=await import('../services/agent-file.service');assert.equal(agentUploadedFile(g,transfer.handle,'member-a').size,data.length);
  assert.throws(()=>agentUploadedFile(g,transfer.handle,'member-b'));
  assert.deepEqual((callAgentTool(g,'get_operation',{operationId:upload.operationId}) as any).result,{handle:transfer.handle,complete:true});
  const saved=callAgentTool(g,'import_uploaded_reports',{memberId:'member-a',handles:[transfer.handle],requestKey:'synthetic-file-request-0001',requestId:'file-import-request-01'}) as any;
  assert.equal(saved.status,'running');await new Promise(resolve=>setTimeout(resolve,20));assert.equal((callAgentTool(g,'get_operation',{operationId:saved.operationId}) as any).status,'succeeded');assert.equal(getDatabase().prepare('SELECT count(*) AS n FROM report_pages').get()!.n,1);assert.ok(Number(getDatabase().prepare('SELECT count(*) AS n FROM processing_jobs').get()!.n)>0);
  const receipt=(callAgentTool(g,'get_operation',{operationId:saved.operationId}) as any).result;
  assert.ok(receipt.reportId);assert.equal(receipt.pages,undefined);
  const path=agentUploadedFile(g,transfer.handle,'member-a').sourcePath;
  revokeAgentGrant(user,g.id);
  assert.equal(existsSync(path),false);
  assert.equal(getDatabase().prepare("SELECT count(*) AS n FROM agent_transfers").get()!.n,0);
  const page=getDatabase().prepare('SELECT storage_path AS file FROM report_pages').get()!;
  assert.ok(existsSync(join(requireConfigForTest().storageDir,String(page.file))));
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
 // These legacy rows have no policy binding and must retain their audit status only.
 const expired=listAgentOperations(user,g.id,{page:1,pageSize:100,status:'expired'}) as any;assert.equal(expired.total,31);assert.ok(expired.items.every((row:any)=>row.status==='expired'));
 assert.equal(getAgentOperation(user,'agentop_'+(99).toString(16).padStart(32,'0')).result,null);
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

function scopedGrant(scopes:string[],memberIds=['member-a'],directScopes:string[]=[],toolNames?:string[]){
 const issued=createAgentGrant(user,{name:'synthetic',memberIds,scopes,directScopes,toolNames,days:7});
 return authenticateAgent('Bearer '+issued.token);
}

test('MCP filters report searches before pagination, denies other members and excludes application-only notifications',()=>fixture(async()=>{
 const db=getDatabase(),{reportId}=seedReport();
 db.prepare("INSERT INTO reports(id,member_id,created_by,report_type,title,status,report_issued_at) VALUES('synthetic-b','member-b',?,'lab','synthetic','ready','2099-01-01')").run(user.id);
 const scopes=['reports:read','records:read','trends:read','notifications:read','notifications:write','reminders:read'];
 const g=scopedGrant(scopes,['member-a'],['notifications:write']);
 const page=callAgentTool(g,'search_reports',{limit:1}) as any;
 assert.deepEqual(page.items.map((item:any)=>item.id),[reportId]);assert.equal(page.hasMore,false);
 assert.equal((callAgentTool(scopedGrant(scopes,[]),'search_reports',{}) as any).items.length,0);
 assert.throws(()=>callAgentTool(g,'get_report',{id:'synthetic-b'}));
 assert.equal((callAgentTool(g,'get_report',{id:reportId}) as any).memberIdentityAssessment,null);
 assert.equal(getReportDetail(user,'synthetic-b').memberId,'member-b');
 for(const name of ['list_trends','list_reminders','list_notifications','get_report_summary']){
  for(const memberId of ['','member-b'])assert.throws(()=>callAgentTool(g,name,{memberId}),name);
 }
 assert.throws(()=>callAgentTool(g,'get_document_bundle',{id:'synthetic-b',includeDetail:true}));
 const narrow=scopedGrant(scopes,['member-a'],[],['get_document_bundle','search_reports']);
 assert.throws(()=>callAgentTool(narrow,'get_document_bundle',{id:reportId,includeDetail:true}));
 assert.equal((callAgentTool(narrow,'get_document_bundle',{id:reportId}) as any).detail,undefined);
 const {notifyBackup,listBackupNotifications}=await import('../services/backup-notifications.service');
 notifyBackup('BACKUP_FAILED');
 const notice=listBackupNotifications(user)[0];
 assert.ok(notice);
 db.prepare("INSERT INTO app_notifications(id,member_id,report_id,type,title,message,severity) VALUES('synthetic-notice','member-a',?,'report_failed','t','m','warning')").run(reportId);
 assert.deepEqual((callAgentTool(g,'list_notifications',{memberId:'member-a'}) as any[]).map(item=>item.id),['synthetic-notice']);
 assert.throws(()=>callAgentTool(g,'update_notification',{id:notice.id,status:'archived',requestId:'synthetic-admin-notice'}));
 assert.equal(listBackupNotifications(user).length,1);
 assert.throws(()=>scopedGrant(['audit:read']));
}));

test('write receipts exclude clinical data on direct responses, reads, retries and browser history',()=>fixture(async()=>{
 const {reportId}=seedReport(),g=scopedGrant(['reports:write'],['member-a'],['reports:write']);
 const args={id:reportId,title:'synthetic-private-marker',expectedSourceVersion:getReportDetail(user,reportId).sourceVersion,requestId:'receipt-report-write'};
 const operation=callAgentTool(g,'update_report',args) as any;
 assert.equal(operation.status,'running');
 const saved=await settled(g,operation.operationId);
 assert.equal(saved.status,'succeeded');
 assert.deepEqual(saved.result,{id:reportId,sourceVersion:getReportDetail(user,reportId).sourceVersion});
 assert.throws(()=>callAgentTool(g,'get_report',{id:reportId}));
 assert.deepEqual((callAgentTool(g,'update_report',args) as any).result,saved.result);
 const history=getAgentOperation(user,operation.operationId);
 assert.equal(history.args,null);
 assert.deepEqual(history.result,saved.result);
 const row=getDatabase().prepare('SELECT args_json,result_json,request_id FROM agent_operations WHERE id=?').get(operation.operationId)!;
 assert.notEqual(row.request_id,args.requestId);
 assert.equal(row.args_json,'{}');
 assert.ok(!JSON.stringify(row).includes(args.title));
 const direct=scopedGrant(['reminders:write'],['member-a'],['reminders:write']);
 const reminder=callAgentTool(direct,'create_reminder',{memberId:'member-a',title:args.title,dueAt:'2027-01-01',requestId:'receipt-reminder-write'}) as any;
 assert.ok(reminder.result.id);
 assert.deepEqual(Object.keys(reminder.result),['id']);
}));

test('changes to the member set invalidate pending, saved and queued results even after widening again',()=>fixture(async()=>{
 const scopes=['symptoms:write','reports:write','reminders:write'],directScopes=['symptoms:write','reports:write'];
 const g=scopedGrant(scopes,['member-a','member-b'],directScopes);
 const adjust=(memberIds:string[])=>updateAgentGrant(user,g.id,{name:'renamed',scopes,memberIds,directScopes,days:7});
 const args={...symptom,requestId:'synthetic-retained-record'};
 const done=callAgentTool(g,'create_symptom',args) as any;
 const pending=callAgentTool(g,'create_reminder',{memberId:'member-a',title:'synthetic',requestId:'synthetic-retained-pending'}) as any;
 const read=(id:string)=>callAgentTool(g,'get_operation',{operationId:id}) as any;
 adjust(['member-b','member-a']);
 assert.ok(read(done.operationId).result.id);
 assert.equal(read(pending.operationId).result,null);
 const {reportId}=seedReport(),report=getReportDetail(user,reportId);
 const job=callAgentTool(g,'update_report',{id:reportId,title:'synthetic-change',expectedSourceVersion:report.sourceVersion,requestId:'synthetic-retained-job'}) as any;
 adjust(['member-b']);
 assert.equal(read(done.operationId).result,null);
 assert.equal(getAgentOperation(user,done.operationId).result,null);
 assert.equal(getAgentOperation(user,pending.operationId).args,null);
 assert.equal(read(pending.operationId).status,'expired');
 assert.equal(executeAgentOperation(user,pending.operationId).status,'expired');
 assert.throws(()=>callAgentTool(g,'create_symptom',args));
 adjust(['member-a','member-b']);
 assert.equal((await settled(g,job.operationId)).status,'failed');
 assert.equal(getReportDetail(user,reportId).title,report.title);
 assert.equal((callAgentTool(g,'create_symptom',args) as any).result,null);
 assert.equal(getDatabase().prepare('SELECT count(*) AS n FROM health_process_symptoms').get()!.n,1);
 assert.equal(getDatabase().prepare("SELECT count(*) AS n FROM agent_operations WHERE grant_id=? AND (args_json<>'{}' OR result_json IS NOT NULL)").get(g.id)!.n,0);
}));

test('high impact tools require review even with direct writes and all capabilities enabled',()=>fixture(async()=>{
 const {agentScopes}=await import('../services/agent-access.service');
 const {agentToolDefinitions,needsAgentConfirmation,assertAgentTool,listAgentTools,findAgentTool}=await import('../services/agent-tools.service');
 const g=scopedGrant(agentScopes,['member-a'],agentScopes.filter(scope=>scope.endsWith(':write')));
 const restricted=scopedGrant(['reports:read'],['member-a'],[],[]);
 const restrictedUser=agentUser(restricted),fullUser=agentUser(g);
 const visible=listAgentTools(restricted,restrictedUser).map(tool=>tool.name);
 for(const tool of agentToolDefinitions()){
  assert.doesNotThrow(()=>assertAgentTool(g,tool,fullUser),tool.name);
  if(tool.scope!=='context:read'){
   assert.ok(!visible.includes(tool.name),tool.name);
   assert.throws(()=>assertAgentTool({...g,toolNames:[]},tool,fullUser),tool.name);
   for(const required of [tool.scope,...(tool.extraScopes??[])]){
    assert.throws(()=>assertAgentTool({...g,scopes:g.scopes.filter(s=>s!==required)},tool,fullUser),tool.name);
   }
   if(tool.admin)assert.throws(()=>assertAgentTool(g,tool,{...fullUser,isAdmin:false}),tool.name);
  }else{
   assert.doesNotThrow(()=>assertAgentTool(restricted,tool,restrictedUser),tool.name);
  }
  if(/^(trash_|delete_|retract_)/.test(tool.name)||['change_medication','update_member','update_doctor_context','confirm_report'].includes(tool.name)){
   assert.ok(needsAgentConfirmation(tool,{},g),tool.name);
  }
 }
 const upload=findAgentTool('import_uploaded_reports');
 assert.ok(needsAgentConfirmation(upload,{handles:['a','b']},g));
 assert.ok(needsAgentConfirmation(upload,{handles:['a']},{...g,directScopes:['files:write']}));
 assert.ok(needsAgentConfirmation(findAgentTool('save_indicator_view'),{action:'trash'},g));
 const {reportId}=seedReport();
 const pending=callAgentTool(g,'trash_report',{id:reportId,requestId:'review-trash-request'}) as any;
 assert.equal(pending.status,'pending');
 assert.equal(getReportDetail(user,reportId).id,reportId);
 assert.throws(()=>executeAgentOperation(agentUser(g),pending.operationId));
 assert.equal(executeAgentOperation(user,pending.operationId,true).status,'rejected');
 assert.equal(getDatabase().prepare('SELECT args_json FROM agent_operations WHERE id=?').get(pending.operationId)!.args_json,'{}');
 assert.equal(getReportDetail(user,reportId).id,reportId);
}));

test('maintenance removes legacy and expired payloads while retaining request tombstones and source files',()=>fixture(async()=>{
 const {cleanupAgentTransfers}=await import('../services/agent-retention');
 const db=getDatabase(),g=scopedGrant(['files:write'],['member-a'],['files:write']);
 const result=callAgentTool(g,'create_file_upload',{memberId:'member-a',originalName:'synthetic.pdf',size:1,requestId:'synthetic-staging-maintenance'}) as any;
 const file=db.prepare('SELECT path FROM agent_transfers WHERE id=?').get(result.result.handle)!;
 const {writeFileSync}=await import('node:fs');
 writeFileSync(String(file.path),'x');
 const source=join(requireConfigForTest().storageDir,'synthetic-original');
 writeFileSync(source,'x');
 db.prepare("INSERT INTO agent_transfers(id,grant_id,direction,token_hash,original_name,path,size,complete,expires_at) VALUES('legacy',?,'download','x','x',?,1,1,0)").run(g.id,source);
 cleanupAgentTransfers(Date.now()+3600001);
 assert.equal(existsSync(String(file.path)),false);assert.ok(existsSync(source));
 db.prepare("UPDATE agent_operations SET args_json=?,result_json=? WHERE id=?").run('{"legacy":true}','{"private":true}',result.operationId);
 assert.equal((callAgentTool(g,'get_operation',{operationId:result.operationId}) as any).result,null);
 assert.equal(db.prepare('SELECT args_json FROM agent_operations WHERE id=?').get(result.operationId)!.args_json,'{}');
}));
