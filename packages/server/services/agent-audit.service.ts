import { getDatabase } from '../database/client';
import type { RequestUser } from '../domain/request-user';
import { requireAuthenticated } from './member.service';
import { agentError } from './agent-access.service';

export type AgentAuditDetails = {
 event?: 'call'|'execution'|'grant'|'discovery';
 mode?: 'read'|'direct'|'confirmation'|'policy';
 scope?: string;
 durationMs?: number;
 parameterFields?: string[];
 errorCode?: string;
};
const statuses = ['succeeded','failed','denied','pending','running','rejected','expired','conflict','unknown','replayed'];
const errorCodes = ['ACCESS_DENIED','INVALID_ARGUMENTS','NOT_FOUND','CONFLICT','RATE_LIMITED','SERVICE_UNAVAILABLE','EXECUTION_FAILED','OUTCOME_UNKNOWN','REJECTED_BY_USER','DATA_CHANGED','EXPIRED'];
export function agentAuditErrorCode(error: unknown) {
 const code=error&&typeof error==='object'&&'statusCode' in error?Number(error.statusCode):500;
 return ({400:'INVALID_ARGUMENTS',401:'ACCESS_DENIED',403:'ACCESS_DENIED',404:'NOT_FOUND',409:'CONFLICT',413:'INVALID_ARGUMENTS',429:'RATE_LIMITED',503:'SERVICE_UNAVAILABLE'} as Record<number,string>)[code]??'EXECUTION_FAILED';
}
export function writeAgentAudit(grantId:string,tool:string,status:string,details:AgentAuditDetails={},operationId?:string) {
 // Only trusted metadata and fixed error categories belong here. Never log values or error.message.
 const safe:AgentAuditDetails={};
 if(['call','execution','grant','discovery'].includes(details.event??''))safe.event=details.event;
 if(['read','direct','confirmation','policy'].includes(details.mode??''))safe.mode=details.mode;
 if(details.scope&&/^[a-z_]+:(read|write)$/.test(details.scope))safe.scope=details.scope;
 if(Number.isFinite(details.durationMs))safe.durationMs=Math.max(0,Math.round(details.durationMs!));
 if(details.parameterFields)safe.parameterFields=details.parameterFields.slice(0,100);
 if(errorCodes.includes(details.errorCode??''))safe.errorCode=details.errorCode;
 const db=getDatabase();
 db.prepare('INSERT INTO agent_audit(grant_id,tool,status,operation_id,occurred_at,details_json) VALUES(?,?,?,?,?,?)').run(grantId,tool,status,operationId??null,Date.now(),JSON.stringify(safe));
 db.prepare('DELETE FROM agent_audit WHERE id NOT IN (SELECT id FROM agent_audit ORDER BY id DESC LIMIT 10000)').run();
}
export type AgentLogPage={page:number;pageSize:number;status?:string;snapshot?:number};
export function parseAgentLogPage(query:Record<string,unknown>):AgentLogPage {
 if(query.grantId!==undefined&&(typeof query.grantId!=='string'||query.grantId.length>100))agentError('日志授权参数无效');
 const page=Number(query.page??1),pageSize=Number(query.pageSize??20);
 if(!Number.isInteger(page)||page<1||page>1000000||!Number.isInteger(pageSize)||pageSize<1||pageSize>100||query.status!==undefined&&(typeof query.status!=='string'||!statuses.includes(query.status)))agentError('日志分页或状态参数无效');
 const snapshot=query.snapshot===undefined?undefined:Number(query.snapshot);if(snapshot!==undefined&&(!Number.isSafeInteger(snapshot)||snapshot<0))agentError('日志快照参数无效');
 return {page,pageSize,...(query.status?{status:String(query.status)}:{}),...(snapshot!==undefined?{snapshot}:{})};
}
export function listAgentAudit(user:RequestUser,grantId:string|undefined,options:AgentLogPage){
 requireAuthenticated(user);
 const db=getDatabase(),snapshot=options.snapshot??Number(db.prepare('SELECT COALESCE(max(id),0) AS id FROM agent_audit').get()!.id),filter='FROM agent_audit a JOIN agent_grants g ON g.id=a.grant_id WHERE g.user_id=? AND (? IS NULL OR g.id=?) AND (? IS NULL OR a.status=?) AND a.id<=?';
 const parameters=[user.id,grantId??null,grantId??null,options.status??null,options.status??null,snapshot];
 const total=Number(db.prepare('SELECT count(*) AS n '+filter).get(...parameters)!.n),totalPages=Math.max(1,Math.ceil(total/options.pageSize)),page=Math.min(options.page,totalPages);
 const rows=db.prepare('SELECT a.id,a.tool,a.status,a.operation_id AS operationId,a.occurred_at AS occurredAt,a.details_json AS detailsJson,g.name AS grantName '+filter+' ORDER BY a.id DESC LIMIT ? OFFSET ?').all(...parameters,options.pageSize,(page-1)*options.pageSize) as unknown as Array<{id:number;tool:string;status:string;operationId:string|null;occurredAt:number;detailsJson:string;grantName:string}>;
 const items=rows.map(({detailsJson,...row})=>({...row,details:JSON.parse(String(detailsJson??'{}')) as AgentAuditDetails}));
 return {items,total,totalPages,page,pageSize:options.pageSize,snapshot};
}
