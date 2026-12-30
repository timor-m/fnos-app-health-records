import { agentToolCatalog } from './agent-tool-catalog';
import { cleanupAgentTransfers, invalidateAgentPayloads } from './agent-retention';
import { getAppConfig } from '../utils/runtime-config';
import { getDeploymentIdentity } from '../utils/deployment-identity';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createError } from 'h3';
import { getDatabase, runInTransaction } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { isAdministrator } from '../domain/request-user';
import { assertMemberAccess, isUsableMemberAccount, requireAuthenticated } from './member.service';
import { createId } from '../utils/identifier';

export function agentError(message:string,statusCode=400):never {throw createError({statusCode,statusMessage:message});}
export type AgentSettings={enabled:boolean;listenMode:'local'|'lan';listenPort:number;publicUrl:string;consoleUrl:string};
export type AgentGrant={id:string;userId:string;name:string;memberIds:string[];scopes:string[];directScopes:string[];toolNames:string[];expiresAt:number};
export const agentScopeDomains=['members','reports','measurements','symptoms','medications','vaccinations','processes','trends','reminders','notifications'] as const;
export const agentScopes=[...agentScopeDomains.flatMap(domain=>[`${domain}:read`,`${domain}:write`]),'identity:read','overview:read','records:read','maintenance:read','files:write','trash:read'];
// Intersect persisted snapshots with the current catalog. Never replace a removed tool by a new one.
function currentScopes(json:unknown):string[]{return JSON.parse(String(json)).filter((scope:string)=>agentScopes.includes(scope));}
function currentTools(json:unknown):string[]{
 const catalog=new Set(agentToolCatalog().map(tool=>tool.name));
 return JSON.parse(String(json)).filter((name:string)=>catalog.has(name));
}
const key='agent.settings';
export function agentUsesSharedPort(){return getAppConfig().authMode==='local';}
function sharedSettings(value:AgentSettings):AgentSettings{return agentUsesSharedPort()?{...value,listenMode:'local',listenPort:getAppConfig().appPort??3334}:value;}
export function agentSettings():AgentSettings{
 const row=getDatabase().prepare('SELECT value_json AS json FROM app_settings WHERE setting_key=?').get(key);
 const {consoleUrlMode:_legacyMode,...settings}=row?JSON.parse(String(row.json)):{enabled:false,listenMode:'local',listenPort:3346,publicUrl:'',consoleUrl:''};
 return sharedSettings(settings);
}
export function agentApplicationUrl(requestUrl:string,originHeader?:string|null){
 let url:URL;try{url=new URL(originHeader||requestUrl);}catch{agentError('当前应用地址无效');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||(originHeader&&originHeader!==url.origin))agentError('当前应用地址无效');
 return url.origin+getAppConfig().gatewayPrefix;
}
export function requireAgentAdministrator(user:RequestUser){requireAuthenticated(user);if(!isAdministrator(user))agentError('仅管理员可配置 MCP 入口',403);}
export function writeAgentSettings(user:RequestUser,input:AgentSettings){
 requireAgentAdministrator(user);
 input=sharedSettings(input);
 if(typeof input.enabled!=='boolean'||!['local','lan'].includes(input.listenMode)||!Number.isInteger(input.listenPort)||input.listenPort<1024||input.listenPort>65535)agentError('MCP 监听配置无效');
 for(const [name,value] of [['MCP 地址',input.publicUrl],['确认页面地址',input.consoleUrl]]){
  if(!value&&!input.enabled)continue;
  let url:URL;try{url=new URL(value);}catch{agentError(`${name}无效`);}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)agentError(`${name}无效`);
 }
 if(input.enabled&&new URL(input.publicUrl).pathname!=='/mcp')agentError('MCP 地址路径应为 /mcp');
 const next:AgentSettings={enabled:input.enabled,listenMode:input.listenMode,listenPort:input.listenPort,publicUrl:input.publicUrl,consoleUrl:input.consoleUrl.replace(/\/$/,'')};
 getDatabase().prepare('INSERT INTO app_settings(setting_key,value_json) VALUES(?,?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json').run(key,JSON.stringify(next));return next;
}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export function listAgentGrants(user:RequestUser){requireAuthenticated(user);return getDatabase().prepare(`SELECT id,name,member_ids_json AS members,scopes_json AS scopes,direct_scopes_json AS directScopes,tools_json AS toolNames,created_at AS createdAt,expires_at AS expiresAt,revoked_at AS revokedAt,last_used_at AS lastUsedAt FROM agent_grants WHERE user_id=? ORDER BY created_at DESC`).all(user.id).map(row=>({...row,members:JSON.parse(String(row.members)),scopes:currentScopes(row.scopes),directScopes:currentScopes(row.directScopes),toolNames:currentTools(row.toolNames)}));}
type GrantInput={name:string;memberIds:string[];scopes:string[];directScopes?:string[];toolNames?:string[];days:number};
function validateGrantPolicy(user:RequestUser,input:GrantInput){
 requireAuthenticated(user);
 if(user.mustChangePassword)agentError("请先完成密码修改",403);
 if(!input.name?.trim()||input.name.length>80||!Array.isArray(input.memberIds)||input.memberIds.length>100||!Array.isArray(input.scopes)||!input.scopes.length||input.scopes.some(scope=>!agentScopes.includes(scope))||![7,30,90,365].includes(input.days))agentError('连接授权参数无效');
 for(const id of input.memberIds)assertMemberAccess(user,id);
 const direct=input.directScopes??[];
 if(!Array.isArray(direct)||direct.some(scope=>!input.scopes.includes(scope)||!scope.endsWith(':write')))agentError('直接执行范围无效');
 const adminDomains=['backups','maintenance','settings','accounts','audit','member_admin'];
 if(input.scopes.some(scope=>adminDomains.includes(scope.split(':')[0]))&&!isAdministrator(user))agentError('该范围需要管理员权限',403);
 const available=agentToolCatalog().filter(tool=>tool.scope!=='context:read'&&input.scopes.includes(tool.scope)&&(!tool.fnosOnly||getAppConfig().authMode!=='local')&&(!tool.admin||isAdministrator(user))&&(!tool.extraScopes||tool.extraScopes.every(scope=>input.scopes.includes(scope)))&&(getAppConfig().authMode==='local'||!tool.name.includes('local_account'))).map(tool=>tool.name);
 const toolNames=input.toolNames??available;if(!Array.isArray(toolNames)||toolNames.some(name=>!available.includes(name)))agentError('操作能力范围无效');
 return {direct,toolNames};
}
function auditGrantPolicy(id:string,action:string){getDatabase().prepare('INSERT INTO agent_audit(grant_id,tool,status,occurred_at,details_json) VALUES(?,?,?,?,?)').run(id,'grant.'+action,'succeeded',Date.now(),JSON.stringify({event:'grant',mode:'policy'}));}
export function createAgentGrant(user:RequestUser,input:GrantInput){
 const {direct,toolNames}=validateGrantPolicy(user,input);
 const active=getDatabase().prepare('SELECT count(*) AS n FROM agent_grants WHERE user_id=? AND revoked_at IS NULL AND expires_at>?').get(user.id,Date.now())!;
 if(Number(active.n)>=100)agentError('有效连接过多，请先撤销不再使用的连接',429);
 const id=createId('grant'),token='hr_mcp_'+randomBytes(32).toString('base64url'),expiresAt=Date.now()+input.days*86400000;
 getDatabase().prepare(`INSERT INTO agent_grants(id,user_id,name,token_hash,member_ids_json,scopes_json,direct_scopes_json,tools_json,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,user.id,input.name.trim(),hash(token),JSON.stringify([...new Set(input.memberIds)]),JSON.stringify([...new Set(input.scopes)]),JSON.stringify([...new Set(direct)]),JSON.stringify([...new Set(toolNames)]),Date.now(),expiresAt);
 auditGrantPolicy(id,'create');return {id,token,expiresAt};
}
export function updateAgentGrant(user:RequestUser,id:string,input:Parameters<typeof createAgentGrant>[1]){
 requireAuthenticated(user);const db=getDatabase(),existing=db.prepare('SELECT * FROM agent_grants WHERE id=? AND user_id=? AND revoked_at IS NULL AND expires_at>?').get(id,user.id,Date.now());if(!existing)agentError('连接不存在、已撤销或已过期',404);
 const {direct,toolNames}=validateGrantPolicy(user,input);
 const next=[input.memberIds,input.scopes,direct,toolNames].map(values=>JSON.stringify([...new Set(values)].sort()));
 const before=[existing.member_ids_json,existing.scopes_json,existing.direct_scopes_json,existing.tools_json];
 const changed=before.some((value,i)=>JSON.stringify(JSON.parse(String(value)).sort())!==next[i]);
 runInTransaction(db,()=>{
  db.prepare('UPDATE agent_grants SET name=?,member_ids_json=?,scopes_json=?,direct_scopes_json=?,tools_json=? WHERE id=? AND user_id=?').run(input.name.trim(),...next,id,user.id);
  if(changed)invalidateAgentPayloads(id);
  auditGrantPolicy(id,'update');
 });
 if(changed)cleanupAgentTransfers();
 return {updated:true};
}
export function revokeAgentGrant(user:RequestUser,id:string){
 requireAuthenticated(user);
 const db=getDatabase();
 const revoked=runInTransaction(db,()=>{
  const result=db.prepare('UPDATE agent_grants SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL').run(Date.now(),id,user.id);
  if(!result.changes)return false;
  invalidateAgentPayloads(id);
  auditGrantPolicy(id,'revoke');
  return true;
 });
 if(revoked)cleanupAgentTransfers();
 return {revoked};
}
export function loadAgentGrant(id:string):AgentGrant{
 if(!agentSettings().enabled)agentError('MCP 接入已停用',401);
 const row=getDatabase().prepare('SELECT * FROM agent_grants WHERE id=? AND revoked_at IS NULL AND expires_at>?').get(id,Date.now());
 if(!row||!isUsableMemberAccount(String(row.user_id)))agentError('连接授权已失效',401);
 const account=getDatabase().prepare('SELECT must_change_password FROM local_accounts WHERE user_id=?').get(String(row.user_id));
 if(account?.must_change_password)agentError('请先在应用中完成密码修改',401);
 const liveUser:RequestUser={id:String(row.user_id),displayName:'',provider:'local',authenticated:true,isGatewayAdmin:false};
 for(const memberId of JSON.parse(String(row.member_ids_json)))assertMemberAccess(liveUser,memberId);
 return {id:String(row.id),userId:String(row.user_id),name:String(row.name),memberIds:JSON.parse(String(row.member_ids_json)),scopes:currentScopes(row.scopes_json),directScopes:currentScopes(row.direct_scopes_json),toolNames:currentTools(row.tools_json),expiresAt:Number(row.expires_at)};
}
export function authenticateAgent(header:string|null){
 const token=header?.match(/^Bearer (hr_mcp_[A-Za-z0-9_-]{43})$/)?.[1];if(!token)agentError('连接凭据无效',401);
 const digest=hash(token),row=getDatabase().prepare('SELECT id,token_hash FROM agent_grants WHERE token_hash=?').get(digest);
 if(!row||!timingSafeEqual(Buffer.from(String(row.token_hash)),Buffer.from(digest)))agentError('连接凭据无效',401);
 const grant=loadAgentGrant(String(row.id));getDatabase().prepare('UPDATE agent_grants SET last_used_at=? WHERE id=?').run(Date.now(),grant.id);return grant;
}
export function agentUser(grant:AgentGrant):RequestUser {
 const current=loadAgentGrant(grant.id),row=getDatabase().prepare('SELECT display_name,is_gateway_admin FROM users WHERE id=?').get(current.userId)!;
 const mode=getAppConfig().authMode,prefix=getDeploymentIdentity().identityDomain+':';
 const fnosIdentity=mode==='fnos'?getDatabase().prepare("SELECT subject FROM user_identities WHERE user_id=? AND provider='fnos_gateway' AND substr(subject,1,?)=?").get(current.userId,prefix.length,prefix):undefined;
 const subject=String(fnosIdentity?.subject??'');
 const fnosUid=subject.startsWith(prefix)?subject.slice(prefix.length):undefined;
 return {fnosUid,id:current.userId,displayName:String(row.display_name),provider:mode==='fnos'?'fnos_gateway':mode==='development'?'development':'local',authenticated:true,isAdmin:Boolean(row.is_gateway_admin),isGatewayAdmin:false,agentMemberIds:current.memberIds};
}
