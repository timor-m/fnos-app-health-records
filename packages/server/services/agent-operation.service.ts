import { requireAuthenticated } from './member.service';
import { writeAgentAudit, agentAuditErrorCode, type AgentAuditDetails, type AgentLogPage } from './agent-audit.service';
import { agentConfirmationPreview } from './agent-confirmation-preview';
import { cleanupAgentReceipts, writeAgentReceipt, readAgentReceipt, listAgentReceipts } from './agent-receipt.service';
import { isAdministrator } from '../domain/request-user';
import { withAgentWriteResources } from './agent-write-context';
import { trackStorageRequest, finishStorageRequest, storageMigrationPaused } from '../utils/storage-migration-state';
import { ensureBuiltinIndicatorCatalog } from './indicator-normalization.service';
import { createHash } from 'node:crypto';
import { getDatabase, runInTransaction } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { createId } from '../utils/identifier';
import { agentError, agentSettings, agentUser, loadAgentGrant, type AgentGrant } from './agent-access.service';
import { findAgentTool, validateAgentArguments, assertAgentTool } from './agent-tools.service';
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
export function cleanupAgentOperations(now=Date.now()){
 const db=getDatabase();
 db.prepare("UPDATE agent_operations SET status='expired',args_json='{}',result_json=NULL WHERE status='pending' AND expires_at<=?").run(now);
 // Keep request-id/digest tombstones for retry safety, clear clinical payloads after 30 days.
 db.prepare("UPDATE agent_operations SET args_json='{}',result_json=NULL WHERE created_at<? AND status NOT IN ('pending','running')").run(now-30*86400000);
 cleanupAgentReceipts(now);
}
function reconcileReceipt(id:string){
 const receipt=readAgentReceipt(id);if(!receipt||!['succeeded','unknown'].includes(receipt.status))return;
 getDatabase().prepare("UPDATE agent_operations SET status=?,result_json=? WHERE id=? AND grant_id=? AND status IN ('running','unknown')").run(receipt.status,JSON.stringify(receipt.result),id,receipt.grantId);
}
export function getAgentOperation(user:RequestUser,id:string){
 reconcileReceipt(id);
 const row=getDatabase().prepare('SELECT o.*,g.user_id FROM agent_operations o JOIN agent_grants g ON g.id=o.grant_id WHERE o.id=? AND g.user_id=?').get(id,user.id);
 if(!row){const receipt=readAgentReceipt(id);if(!receipt||(receipt.userId!==user.id&&!isAdministrator(user)))agentError('操作不存在',404);return {id:receipt.id,tool:receipt.tool,status:receipt.status,result:receipt.result,args:null,available:false,description:'维护操作结果，旧连接可能已失效，请重新授权'};}
 const {args_json,result_json,...publicRow}=row;
 let grant:AgentGrant;try{grant=loadAgentGrant(String(row.grant_id));assertAgentTool(grant,findAgentTool(String(row.tool)),agentUser(grant));}
 catch{return {...publicRow,available:false,args:null,result:null};}
 return {...publicRow,available:true,preview:agentConfirmationPreview(grant!,String(row.tool),JSON.parse(String(args_json))),description:findAgentTool(String(row.tool)).description,secretFields:findAgentTool(String(row.tool)).secretFields??[],args:JSON.parse(String(args_json)),result:result_json?JSON.parse(String(result_json)):null};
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
function response(id:string){reconcileReceipt(id);getDatabase().prepare("UPDATE agent_operations SET status='expired',result_json=NULL WHERE id=? AND status='pending' AND expires_at<=?").run(id,Date.now());const row=getDatabase().prepare('SELECT id,status,result_json,expires_at FROM agent_operations WHERE id=?').get(id)!;return {operationId:id,status:row.status,expiresAt:row.expires_at,result:row.result_json?JSON.parse(String(row.result_json)):null,confirmationUrl:`${agentSettings().consoleUrl}/me/agent?operation=${encodeURIComponent(id)}`};}
export function callAgentTool(original:AgentGrant,name:string,input:Record<string,unknown>){
 const started=Date.now();let tool:ReturnType<typeof findAgentTool>|undefined;
 try{tool=findAgentTool(name);}catch{}
 const internal=['get_operation','list_operations'].includes(name),safeName=tool?.name??(internal?name:'unknown_tool');
 const details:AgentAuditDetails={event:'call',mode:!tool?.write?'read':!tool.confirm&&!tool.secretFields?.length&&original.directScopes.includes(tool.scope)?'direct':'confirmation',scope:tool?.scope??'context:read',parameterFields:Object.keys(tool?.schema.properties??{}).filter(key=>Object.prototype.hasOwnProperty.call(input??{},key))};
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
  const row=getDatabase().prepare('SELECT id FROM agent_operations WHERE id=? AND grant_id=?').get(input.operationId,grant.id);if(!row)agentError('操作不存在',404);const stored=getDatabase().prepare('SELECT tool FROM agent_operations WHERE id=?').get(String(row.id))!;assertAgentTool(grant,findAgentTool(String(stored.tool)),user);return response(String(row.id));
 }
 const tool=findAgentTool(name);assertAgentTool(grant,tool,user);
 if(storageMigrationPaused()&&!['get_storage_status','get_storage_migration','resume_storage_migration','cancel_storage_migration'].includes(name))agentError('存储迁移中，请稍后重试',503);
 const {requestId,...args}=input;
 if(!tool.write&&requestId!==undefined)agentError('读取工具不接受 requestId');
 validateAgentArguments(tool,args);
 if(!tool.write)return tool.run(user,args,grant);
 if(typeof requestId!=='string'||requestId.length<8||requestId.length>160)agentError('写操作需要有效 requestId');
 const db=getDatabase(),hash=digest(canonical({name,args}));
 const existing=db.prepare('SELECT id,digest FROM agent_operations WHERE grant_id=? AND request_id=?').get(grant.id,requestId);
 if(existing){if(existing.digest!==hash)agentError('同一 requestId 的参数不能变更',409);return response(String(existing.id));}
 const id=createId('agentop');
 db.prepare('INSERT INTO agent_operations(id,grant_id,request_id,tool,args_json,digest,status,result_json,created_at,expires_at) VALUES(?,?,?,?,?,?,\'pending\',?,?,?)').run(id,grant.id,requestId,name,JSON.stringify(args),hash,JSON.stringify({fingerprint:fingerprint(args)}),Date.now(),Date.now()+15*60000);
 if(!tool.confirm&&!tool.secretFields?.length&&grant.directScopes.includes(tool.scope))executeAgentOperation(user,id);
 else audit(grant,name,'pending',id,{mode:'confirmation'});
 return response(id);
}
export function executeAgentOperation(actor:RequestUser,id:string,reject=false,secrets:Record<string,string>={}){
 const started=Date.now();
 if(backupSnapshotActive()||isStorageMaintenanceActive())agentError('当前正在维护，请稍后重试',503);
 const record=getDatabase().prepare('SELECT * FROM agent_operations WHERE id=?').get(id);if(!record)agentError('操作不存在',404);
 const grant=loadAgentGrant(String(record.grant_id));if(grant.userId!==actor.id)agentError('只能确认自己的操作',403);
 const user=agentUser(grant),tool=findAgentTool(String(record.tool));assertAgentTool(grant,tool,user);
 const log=(status:string,errorCode?:string)=>audit(grant,tool.name,status,id,{durationMs:Date.now()-started,mode:actor.agentMemberIds?'direct':'confirmation',errorCode});
 if(storageMigrationPaused()&&!['resume_storage_migration','cancel_storage_migration'].includes(tool.name))agentError('存储迁移中，请先完成或取消迁移',503);
 if(record.status!=='pending')return response(id);
 if(Number(record.expires_at)<=Date.now()){getDatabase().prepare("UPDATE agent_operations SET status='expired',result_json=NULL WHERE id=?").run(id);log('expired','EXPIRED');return response(id);}
 if(reject){getDatabase().prepare("UPDATE agent_operations SET status='rejected',result_json=NULL WHERE id=?").run(id);log('rejected','REJECTED_BY_USER');return response(id);}
 const args=JSON.parse(String(record.args_json));validateAgentArguments(tool,args);
 if(fingerprint(args)!==JSON.parse(String(record.result_json)).fingerprint){getDatabase().prepare("UPDATE agent_operations SET status='conflict',result_json=NULL WHERE id=?").run(id);log('conflict','DATA_CHANGED');return response(id);}
 const secretFields=tool.secretFields??[];
 if(!secrets||typeof secrets!=='object'||Array.isArray(secrets)||Object.keys(secrets).some(key=>!secretFields.includes(key))||secretFields.some(key=>typeof secrets[key]!=='string'||(!tool.allowEmptySecrets&&!secrets[key])||secrets[key].length>65536))agentError('请在应用页面填写所需的敏感字段');
 const executionArgs={...args,...secrets};
 if(tool.asyncTask){
  getDatabase().prepare("UPDATE agent_operations SET status='running',result_json=NULL WHERE id=? AND status='pending'").run(id);log('running');
  const token={};const tracking=!['create_backup','run_backup_schedule'].includes(tool.name);if(tracking){trackBackupMutation(token);trackStorageRequest(token);}
  const receipt={id,grantId:grant.id,userId:grant.userId,tool:tool.name,status:'running',createdAt:Date.now(),result:null as unknown};
  if(tool.durableReceipt)writeAgentReceipt(receipt);
  void new Promise<void>(resolve=>setImmediate(resolve)).then(()=>{const liveGrant=loadAgentGrant(grant.id),liveUser=agentUser(liveGrant);assertAgentTool(liveGrant,tool,liveUser);return tool.run(liveUser,executionArgs,liveGrant);}).then(result=>{
   if(tool.durableReceipt)writeAgentReceipt({...receipt,status:'succeeded',result:result??null});
   getDatabase().prepare("UPDATE agent_operations SET status='succeeded',result_json=? WHERE id=? AND status='running'").run(JSON.stringify(result??null),id);log('succeeded');
  }).catch(error=>{
   const statusCode=error&&typeof error==='object'&&'statusCode'in error?Number(error.statusCode):500;
   const status=statusCode>=400&&statusCode<500&&!tool.durableReceipt?'failed':'unknown';
   const result={error:{code:status==='failed'?'OPERATION_FAILED':'OPERATION_OUTCOME_UNKNOWN',message:status==='failed'&&error instanceof Error?error.message:'操作未完成，请核对任务状态，避免重复提交'}};
   if(tool.durableReceipt)try{writeAgentReceipt({...receipt,status,result});}catch{}
   try{getDatabase().prepare("UPDATE agent_operations SET status=?,result_json=? WHERE id=? AND status='running'").run(status,JSON.stringify(result),id);log(status,status==='unknown'?'OUTCOME_UNKNOWN':agentAuditErrorCode(error));}catch{}
  }).finally(()=>{if(tracking){finishBackupMutation(token);finishStorageRequest(token);}});
  return response(id);
 }
 ensureBuiltinIndicatorCatalog();
 try{
  withAgentWriteResources(()=>runInTransaction(getDatabase(),()=>{
   const result=tool.run(user,executionArgs,grant);if(result instanceof Promise)agentError('该异步能力尚未接入持久任务',503);
   getDatabase().prepare("UPDATE agent_operations SET status='succeeded',result_json=? WHERE id=? AND status='pending'").run(JSON.stringify(result??null),id);
   log('succeeded');
  }));
 }catch(error){getDatabase().prepare("UPDATE agent_operations SET status='failed',result_json=NULL WHERE id=?").run(id);log('failed',agentAuditErrorCode(error));throw error;}
 return response(id);
}
