import { cleanupAgentTransfers } from './agent-retention';
import { reserveAgentTransfer } from './agent-transfer-state';
import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync, rmSync, existsSync, statSync, statfsSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { defineEventHandler } from 'h3';
import { getDatabase } from '../database/client';
import { getAppConfig } from '../utils/runtime-config';
import { createId } from '../utils/identifier';
import { agentSettings, agentUser, agentError, loadAgentGrant, authenticateAgent, type AgentGrant } from './agent-access.service';
import { assertMemberAccess, assertMemberManage } from './member.service';
import { backupSnapshotActive, trackBackupMutation, finishBackupMutation } from '../utils/backup-state';
import { storageMigrationPaused, trackStorageRequest, finishStorageRequest } from '../utils/storage-migration-state';
const maxSize=40*1024*1024;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export function openAgentTransfer(grant:AgentGrant,input:{memberId:string;originalName:string;size:number}){
 cleanupAgentTransfers();
 if(!grant.scopes.includes('files:write')||!grant.toolNames.includes('create_file_upload'))agentError('未获准上传文件',403);
 if(!input.memberId||!Number.isSafeInteger(input.size)||input.size<1||input.size>maxSize)agentError('文件大小超出限制');
 assertMemberManage(agentUser(grant),input.memberId);
 const active=getDatabase().prepare('SELECT count(*) AS n FROM agent_transfers WHERE grant_id=? AND direction=\'upload\' AND expires_at>?').get(grant.id,Date.now())!;
 const reserved=getDatabase().prepare("SELECT COALESCE(SUM(size),0) AS bytes FROM agent_transfers WHERE grant_id=? AND (direction='upload' OR resource_kind IN ('export','feedback','diagnostic')) AND expires_at>?").get(grant.id,Date.now())!;
 if(Number(reserved.bytes)+input.size>2*1024*1024*1024)agentError('本连接待处理文件总大小超过 2 GB',413);
 if(Number(active.n)>=1000)agentError('待传文件过多，请先完成或清理',429);
 const id=createId('transfer'),root=join(getAppConfig().storageDir,'upload-staging','mcp');mkdirSync(root,{recursive:true,mode:0o700});
 const disk=statfsSync(root);if(disk.bavail*disk.bsize<input.size+64*1024*1024)agentError('存储空间不足',507);
 const path=join(root,id),expiresAt=Date.now()+3600000;
 getDatabase().prepare('INSERT INTO agent_transfers(id,grant_id,subject_member_id,resource_kind,resource_id,direction,token_hash,original_name,path,size,complete,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,grant.id,input.memberId,null,null,'upload','',basename(input.originalName).slice(0,240),path,input.size,0,expiresAt);
 return {handle:id};
}

// Only the authenticated MCP client can request a fresh transfer secret. Never persist it in an operation.
export function agentUploadInstructions(grant:AgentGrant,id:string) {
 const db=getDatabase();
 const row=db.prepare(`SELECT subject_member_id,expires_at,size,complete FROM agent_transfers
  WHERE id=? AND grant_id=? AND direction='upload' AND resource_kind IS NULL AND expires_at>?`).get(id,grant.id,Date.now());
 if(!row)return null;
 assertMemberManage(agentUser(grant),String(row.subject_member_id));
 if(row.complete)return {handle:id,complete:true};
 const token=randomBytes(32).toString('base64url');
 db.prepare('UPDATE agent_transfers SET token_hash=? WHERE id=?').run(hash(token),id);
 return {handle:id,url:new URL('/files/'+id,agentSettings().publicUrl).toString(),method:'PUT',headers:{'X-MCP-Transfer':token},requiresAuthorization:'Use the same Authorization Bearer header as MCP',expiresAt:row.expires_at,size:row.size};
}
export function agentUploadedFile(grant:AgentGrant,id:string,memberId:string){
 loadAgentGrant(grant.id);assertMemberManage(agentUser(grant),memberId);
 const row=getDatabase().prepare("SELECT * FROM agent_transfers WHERE id=? AND grant_id=? AND subject_member_id=? AND direction='upload' AND resource_kind IS NULL AND complete=1 AND expires_at>?").get(id,grant.id,memberId,Date.now());
 if(!row||!existsSync(String(row.path))||statSync(String(row.path)).size!==row.size)agentError('文件句柄无效或已过期',404);
 return {originalName:String(row.original_name),sourcePath:String(row.path),size:Number(row.size)};
}
export const handleAgentFile=defineEventHandler(async event=>{
 if(backupSnapshotActive()||storageMigrationPaused())return new Response('正在维护',{status:503});
 const settings=agentSettings();if(!settings.publicUrl||event.req.headers.get('host')!==new URL(settings.publicUrl).host)return new Response('Host 不允许',{status:403});
 const origin=event.req.headers.get('origin');if(origin&&origin!==new URL(settings.publicUrl).origin)return new Response('Origin 不允许',{status:403});
 let grant;try{grant=authenticateAgent(event.req.headers.get('authorization'));}catch{return new Response('连接授权无效',{status:401});}
 const id=new URL(event.req.url).pathname.slice(7),row=getDatabase().prepare('SELECT * FROM agent_transfers WHERE id=? AND grant_id=? AND token_hash=? AND expires_at>?').get(id,grant.id,hash(event.req.headers.get('x-mcp-transfer')??''),Date.now());
 if(!row)return new Response('传输句柄无效',{status:404});
 const user=agentUser(grant);
 if(row.subject_member_id)assertMemberAccess(user,String(row.subject_member_id));
 // Reject retired transfers even when a previously issued handle has not expired.
 if(row.direction!=='upload'||row.resource_kind!==null||!row.subject_member_id||!grant.toolNames.includes('create_file_upload'))return new Response('传输已停用',{status:403});
 if(event.req.method!=='PUT'||row.direction!=='upload')return new Response(null,{status:405});
 if(!grant.scopes.includes('files:write'))return new Response('无上传权限',{status:403});
 if(row.subject_member_id)assertMemberManage(user,String(row.subject_member_id));
 if(row.complete)return new Response('已完成，请查询文件状态',{status:409});
 if(!event.req.body)return new Response('文件为空',{status:400});
 const length=Number(event.req.headers.get('content-length'));if(length&&length!==row.size)return new Response('文件大小不符',{status:400});
 let aborted=false;let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;const release=reserveAgentTransfer(grant.id,()=>{aborted=true;void reader?.cancel().catch(()=>{});});
 let file;try{file=await open(String(row.path),'wx',0o600);}catch{release();return new Response('文件正在接收或已存在',{status:409});}
 trackBackupMutation(event.req);trackStorageRequest(event.req);let bytes=0;
 reader=event.req.body.getReader();
 try{
  while(true){if(aborted)agentError('连接已撤销',401);const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.byteLength;if(bytes>Number(row.size)||bytes>maxSize)agentError('文件超出限制',413);let offset=0;while(offset<chunk.value.byteLength){const saved=await file.write(chunk.value,offset,chunk.value.byteLength-offset);if(!saved.bytesWritten)agentError('文件写入失败');offset+=saved.bytesWritten;}}
  if(bytes!==row.size)agentError('文件未完整接收');await file.sync();if(aborted)agentError('授权已变化',403);assertMemberManage(agentUser(grant),String(row.subject_member_id));
  if(!getDatabase().prepare("UPDATE agent_transfers SET complete=1,token_hash='' WHERE id=? AND expires_at>?").run(id,Date.now()).changes)agentError('传输已过期',403);
  return new Response(JSON.stringify({complete:true,size:bytes}),{headers:{'content-type':'application/json','cache-control':'no-store'}});
 }catch{rmSync(String(row.path),{force:true});return new Response('文件未保存，请重新上传',{status:400});}
 finally{await file.close();reader.releaseLock();finishBackupMutation(event.req);finishStorageRequest(event.req);release();}
});
