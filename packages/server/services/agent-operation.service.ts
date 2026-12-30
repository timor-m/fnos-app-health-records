import { requireAuthenticated, assertMemberAccess } from './member.service';
import { writeAgentAudit, agentAuditErrorCode, type AgentAuditDetails, type AgentLogPage } from './agent-audit.service';
import { agentConfirmationPreview } from './agent-confirmation-preview';
import { agentUploadInstructions } from './agent-file.service';
import { cleanupAgentOperations } from './agent-retention';
export { cleanupAgentOperations } from './agent-retention';
import { readAgentReceipt, listAgentReceipts } from './agent-receipt.service';
import { withAgentWriteResources } from './agent-write-context';
import { trackStorageRequest, finishStorageRequest, storageMigrationPaused } from '../utils/storage-migration-state';
import { ensureBuiltinIndicatorCatalog } from './indicator-normalization.service';
import { createHash } from 'node:crypto';
import { getDatabase, runInTransaction } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { createId } from '../utils/identifier';
import { agentError, agentSettings, agentUser, loadAgentGrant, type AgentGrant } from './agent-access.service';
import { findAgentTool, validateAgentArguments, assertAgentTool, needsAgentConfirmation } from './agent-tools.service';
import { backupSnapshotActive, trackBackupMutation, finishBackupMutation } from '../utils/backup-state';
import { isStorageMaintenanceActive } from './maintenance-runner.service';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function canonical(value:any):any{if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));return value;}
function fingerprint(args:Record<string,unknown>){
 const ids=Object.entries(args).filter(([k,v])=>/^(id|reportId|memberId)$/.test(k)&&typeof v==='string').map(([,v])=>v as string);
 const db=getDatabase(),snapshots:unknown[]=[];
 if(!ids.length)return digest([]);
 for(const table of ['health_members','member_permissions','reports','observations','report_structured_sections','report_notes','measurement_sessions','medication_courses','medication_intakes','health_vaccinations','health_record_processes','reminders','app_notifications']){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))continue;
  const cols=db.prepare(`PRAGMA table_info(${table})`).all().map(r=>r.name);
  const keys=['id','report_id','member_id'].filter(k=>cols.includes(k));
  for(const key of keys) snapshots.push([table,key,db.prepare(`SELECT * FROM ${table} WHERE ${key} IN (${ids.map(()=>'?').join(',')}) ORDER BY rowid`).all(...ids)]);
 }
 return digest(snapshots);
}
function audit(grant:AgentGrant,name:string,status:string,operationId?:string,details:AgentAuditDetails={}){
 const tool=findAgentTool(name);writeAgentAudit(grant.id,name,status,{event:'execution',scope:tool.scope,...details},operationId);
}
// A policy snapshot covers ID-only and multi-resource tools without trusting a caller-supplied memberId.
function policyKey(grant:AgentGrant) {
 return digest([grant.id, grant.userId, ...[grant.memberIds,grant.scopes,grant.directScopes,grant.toolNames].map(values=>[...values].sort())]);
}

// Business services also serve the UI and may return entire records. Persist only technical identifiers.
function writeReceipt(tool:string, value:unknown) {
 const receipt:Record<string,unknown>={};
 if(!value || typeof value!=='object')return receipt;
 const row=value as Record<string,unknown>;
 if(tool==='create_file_upload')return typeof row.handle==='string'?{handle:row.handle}:receipt;
 for(const key of ['id','reportId','observationId','episodeId','processId','noteId','viewId','reminderId']) {
  if(typeof row[key]==='string')receipt[key]=row[key];
 }
 for(const key of ['revision','sourceVersion','version']) {
  if(Number.isSafeInteger(row[key]))receipt[key]=row[key];
 }
 if(tool==='import_uploaded_reports'){
  for(const key of ['jobCount','pageCount'])if(Number.isSafeInteger(row[key]))receipt[key]=row[key];
 }
 if(tool==='create_report_observation' && Array.isArray(row.observationIds)) {
  receipt.observationIds=row.observationIds.filter(id=>typeof id==='string');
 }
 return receipt;
}
function operationPayload(grant:AgentGrant,raw:unknown) {
 const payload=raw?JSON.parse(String(raw)):null;
 return payload?.policy===policyKey(grant)?payload:null;
}
export function getAgentOperation(user:RequestUser,id:string){
 requireAuthenticated(user);
 cleanupAgentOperations();
 const row=getDatabase().prepare(`SELECT o.id,o.grant_id,o.tool,o.status,o.created_at,o.expires_at,o.args_json,o.result_json
  FROM agent_operations o JOIN agent_grants g ON g.id=o.grant_id WHERE o.id=? AND g.user_id=?`).get(id,user.id);
 if(!row){
  const receipt=readAgentReceipt(id);
  if(!receipt||receipt.userId!==user.id)agentError('操作不存在',404);
  return {id:receipt.id,tool:receipt.tool,status:receipt.status,result:null,args:null,available:false,description:'历史操作仅保留状态'};
 }
 const {args_json,result_json,...publicRow}=row;
 const unavailable={...publicRow,available:false,args:null,result:null};
 let grant:AgentGrant;
 try{grant=loadAgentGrant(String(row.grant_id));assertAgentTool(grant,findAgentTool(String(row.tool)),agentUser(grant));}
 catch{return unavailable;}
 const payload=operationPayload(grant,result_json);
 if(!payload)return unavailable;
 const tool=findAgentTool(String(row.tool));
 const args=row.status==='pending'?JSON.parse(String(args_json)):null;
 return {...publicRow,available:true,preview:args?agentConfirmationPreview(grant,tool.name,args):null,
  description:tool.description,secretFields:tool.secretFields??[],args,
  result:row.status==='succeeded'?writeReceipt(tool.name,payload.receipt):null};
}
export function listAgentOperations(user:RequestUser,grantId?:string,options?:AgentLogPage){
 requireAuthenticated(user);cleanupAgentOperations();
 const receipts=listAgentReceipts(user.id,Number.MAX_SAFE_INTEGER).filter(r=>!grantId||r.grantId===grantId).map(r=>({id:r.id,tool:r.tool,status:r.status,createdAt:r.createdAt}));
 const source=`WITH items AS (
  SELECT o.id,o.tool,o.status,o.created_at AS createdAt,o.expires_at AS expiresAt FROM agent_operations o JOIN agent_grants g ON g.id=o.grant_id WHERE g.user_id=? AND (? IS NULL OR g.id=?)
  UNION ALL SELECT json_extract(r.value,'$.id'),json_extract(r.value,'$.tool'),json_extract(r.value,'$.status'),json_extract(r.value,'$.createdAt'),NULL FROM json_each(?) r
  WHERE NOT EXISTS(SELECT 1 FROM agent_operations o WHERE o.id=json_extract(r.value,'$.id'))
 )`;
 const parameters=[user.id,grantId??null,grantId??null,JSON.stringify(receipts),options?.status??null,options?.status??null],filter=' FROM items WHERE (? IS NULL OR status=?)';
 const db=getDatabase(),total=Number(db.prepare(source+' SELECT count(*) AS n'+filter).get(...parameters)!.n);
 const pageSize=options?.pageSize??50,totalPages=Math.max(1,Math.ceil(total/pageSize)),page=Math.min(options?.page??1,totalPages);
 const items=db.prepare(source+' SELECT *'+filter+' ORDER BY createdAt DESC,id DESC LIMIT ? OFFSET ?').all(...parameters,pageSize,(page-1)*pageSize);
 return options?{items,total,totalPages,page,pageSize}:items;
}
function response(id:string,grant:AgentGrant,client=false){
 const row=getDatabase().prepare('SELECT tool,status,result_json,expires_at FROM agent_operations WHERE id=? AND grant_id=?').get(id,grant.id);
 if(!row)agentError('操作不存在',404);
 const saved=operationPayload(grant,row.result_json);
 let result:Record<string,unknown>|null=row.status==='succeeded'&&saved?.receipt?writeReceipt(String(row.tool),saved.receipt):null;
 if(client && row.tool==='create_file_upload' && typeof result?.handle==='string'){
  result=agentUploadInstructions(grant,result.handle);
 }
 return {operationId:id,status:row.status,expiresAt:row.expires_at,result,
  confirmationUrl:`${agentSettings().consoleUrl}/me/agent?operation=${encodeURIComponent(id)}`};
}
export function callAgentTool(original:AgentGrant,name:string,input:Record<string,unknown>){
 const started=Date.now();let tool:ReturnType<typeof findAgentTool>|undefined;
 try{tool=findAgentTool(name);}catch{}
 const internal=['get_operation','list_operations'].includes(name),safeName=tool?.name??(internal?name:'unknown_tool');
 const details:AgentAuditDetails={event:'call',mode:!tool?.write?'read':needsAgentConfirmation(tool,input,original)?'confirmation':'direct',scope:tool?.scope??'context:read',parameterFields:Object.keys(tool?.schema.properties??{}).filter(key=>Object.prototype.hasOwnProperty.call(input??{},key))};
 const done=(result:unknown)=>{
  const value=result&&typeof result==='object'?result as {status?:string;operationId?:string}:undefined;
  const status=tool?.write&&['pending','running','succeeded','failed','rejected','expired','conflict','unknown'].includes(value?.status??'')?value!.status!:'succeeded';
  writeAgentAudit(original.id,safeName,status,{...details,durationMs:Date.now()-started},tool?.write?value?.operationId:undefined);return result;
 };
 const failed=(error:unknown):never=>{const errorCode=agentAuditErrorCode(error);writeAgentAudit(original.id,safeName,errorCode==='ACCESS_DENIED'?'denied':'failed',{...details,durationMs:Date.now()-started,errorCode});throw error;};
 try{const result=dispatchAgentTool(original,name,input);return result instanceof Promise?result.then(done,failed):done(result);}catch(error){return failed(error);}
}
function dispatchAgentTool(original:AgentGrant,name:string,input:Record<string,unknown>){
 cleanupAgentOperations();
 const grant=loadAgentGrant(original.id),user=agentUser(grant);
 if(name==='list_operations'){if(Object.keys(input).length)agentError('操作参数无效');return getDatabase().prepare('SELECT id AS operationId,tool,status,created_at AS createdAt,expires_at AS expiresAt FROM agent_operations WHERE grant_id=? ORDER BY created_at DESC LIMIT 50').all(grant.id);}
 if(name==='get_operation'){
  if(Object.keys(input).some(k=>k!=='operationId')||typeof input.operationId!=='string')agentError('操作参数无效');
  const row=getDatabase().prepare('SELECT tool FROM agent_operations WHERE id=? AND grant_id=?').get(input.operationId,grant.id);
  if(!row)agentError('操作不存在',404);
  assertAgentTool(grant,findAgentTool(String(row.tool)),user);
  return response(input.operationId,grant,true);
 }
 const tool=findAgentTool(name);assertAgentTool(grant,tool,user);
 if(storageMigrationPaused())agentError('存储迁移中，请稍后重试',503);
 const {requestId,...args}=input;
 if(!tool.write&&requestId!==undefined)agentError('读取工具不接受 requestId');
 validateAgentArguments(tool,args);
 if(tool.write && typeof args.memberId==='string')assertMemberAccess(user,args.memberId);
 if(!tool.write)return tool.run(user,args,grant);
 if(typeof requestId!=='string'||requestId.length<8||requestId.length>160)agentError('写操作需要有效 requestId');
 const db=getDatabase(),hash=digest(canonical({name,args}));
 // The stored key is longer than any valid legacy request ID, so raw and hashed keys cannot collide.
 const storedKey='sha256:'+digest(requestId).padStart(160,'0');
 const existing=db.prepare('SELECT id,digest FROM agent_operations WHERE grant_id=? AND request_id IN (?,?)').get(grant.id,storedKey,requestId);
 if(existing){if(existing.digest!==hash)agentError('同一 requestId 的参数不能变更',409);return response(String(existing.id),grant,true);}
 const id=createId('agentop');
 db.prepare('INSERT INTO agent_operations(id,grant_id,request_id,tool,args_json,digest,status,result_json,created_at,expires_at) VALUES(?,?,?,?,?,?,\'pending\',?,?,?)').run(id,grant.id,storedKey,name,JSON.stringify(args),hash,JSON.stringify({policy:policyKey(grant),fingerprint:fingerprint(args)}),Date.now(),Date.now()+15*60000);
 if(!needsAgentConfirmation(tool,args,grant))executeAgentOperation(user,id);
 else audit(grant,name,'pending',id,{mode:'confirmation'});
 return response(id,grant,true);
}
export function executeAgentOperation(actor:RequestUser,id:string,reject=false,secrets:Record<string,string>={}){
 const started=Date.now();
 if(backupSnapshotActive()||isStorageMaintenanceActive())agentError('当前正在维护，请稍后重试',503);
 const record=getDatabase().prepare('SELECT * FROM agent_operations WHERE id=?').get(id);if(!record)agentError('操作不存在',404);
 const grant=loadAgentGrant(String(record.grant_id));if(grant.userId!==actor.id)agentError('只能确认自己的操作',403);
 const user=agentUser(grant),tool=findAgentTool(String(record.tool));assertAgentTool(grant,tool,user);
 const log=(status:string,errorCode?:string)=>audit(grant,tool.name,status,id,{durationMs:Date.now()-started,mode:actor.agentMemberIds?'direct':'confirmation',errorCode});
 if(storageMigrationPaused())agentError('存储迁移中，请先完成或取消迁移',503);
 if(record.status!=='pending')return response(id,grant);
 const payload=operationPayload(grant,record.result_json);
 if(!payload||Number(record.expires_at)<=Date.now()){getDatabase().prepare("UPDATE agent_operations SET status='expired',args_json='{}',result_json=NULL WHERE id=?").run(id);log('expired','EXPIRED');return response(id,grant);}
 if(reject){getDatabase().prepare("UPDATE agent_operations SET status='rejected',args_json='{}',result_json=NULL WHERE id=?").run(id);log('rejected','REJECTED_BY_USER');return response(id,grant);}
 const args=JSON.parse(String(record.args_json));validateAgentArguments(tool,args);
 if(actor.agentMemberIds && needsAgentConfirmation(tool,args,grant))agentError('请在应用中确认该操作',403);
 if(fingerprint(args)!==payload.fingerprint){getDatabase().prepare("UPDATE agent_operations SET status='conflict',args_json='{}',result_json=NULL WHERE id=?").run(id);log('conflict','DATA_CHANGED');return response(id,grant);}
 const secretFields=tool.secretFields??[];
 if(!secrets||typeof secrets!=='object'||Array.isArray(secrets)||Object.keys(secrets).some(key=>!secretFields.includes(key))||secretFields.some(key=>typeof secrets[key]!=='string'||(!tool.allowEmptySecrets&&!secrets[key])||secrets[key].length>65536))agentError('请在应用页面填写所需的敏感字段');
 const executionArgs={...args,...secrets};
 const policy=payload.policy;
 const complete=(value:unknown)=>{
  const receipt=writeReceipt(tool.name,value);
  getDatabase().prepare(`UPDATE agent_operations SET status='succeeded',args_json='{}',
    result_json=CASE WHEN result_json IS NOT NULL THEN ? ELSE NULL END
    WHERE id=? AND status IN ('pending','running')`).run(JSON.stringify({policy,receipt}),id);
  log('succeeded');
 };
 if(tool.asyncTask){
  getDatabase().prepare("UPDATE agent_operations SET status='running',args_json='{}',result_json=? WHERE id=? AND status='pending'").run(JSON.stringify({policy}),id);
  log('running');
  const token={};trackBackupMutation(token);trackStorageRequest(token);
  void new Promise<void>(resolve=>setImmediate(resolve)).then(()=>{
   const liveGrant=loadAgentGrant(grant.id),liveUser=agentUser(liveGrant);
   assertAgentTool(liveGrant,tool,liveUser);
   const running=getDatabase().prepare("SELECT result_json FROM agent_operations WHERE id=? AND status='running'").get(id);
   if(!operationPayload(liveGrant,running?.result_json))agentError('操作授权已变更',403);
   return tool.run(liveUser,executionArgs,liveGrant);
  }).then(complete).catch(error=>{
   const statusCode=error&&typeof error==='object'&&'statusCode'in error?Number(error.statusCode):500;
   const status=statusCode>=400&&statusCode<500?'failed':'unknown';
   try{
    getDatabase().prepare("UPDATE agent_operations SET status=?,result_json=NULL WHERE id=? AND status='running'").run(status,id);
    log(status,status==='unknown'?'OUTCOME_UNKNOWN':agentAuditErrorCode(error));
   }catch{/* Startup reconciles interrupted operations as unknown. */}
  }).finally(()=>{finishBackupMutation(token);finishStorageRequest(token);});
  return response(id,grant);
 }
 ensureBuiltinIndicatorCatalog();
 try{
  withAgentWriteResources(()=>runInTransaction(getDatabase(),()=>{
   const result=tool.run(user,executionArgs,grant);if(result instanceof Promise)agentError('该异步能力尚未接入持久任务',503);
   complete(result);
  }));
 }catch(error){getDatabase().prepare("UPDATE agent_operations SET status='failed',args_json='{}',result_json=NULL WHERE id=?").run(id);log('failed',agentAuditErrorCode(error));throw error;}
 return response(id,grant);
}
