import { listAgentAudit, parseAgentLogPage } from '../../../services/agent-audit.service';
import { agentClientSetupScript, agentConnectionGuide, agentClientManifest, agentGuide, agentUpdateScript } from '../../../services/agent-client-setup.service';
import { isAdministrator } from '../../../domain/request-user';
import { getAppConfig } from '../../../utils/runtime-config';
import { readFileSync } from 'node:fs';
import { agentUploadedFile } from '../../../services/agent-file.service';
import { loadAgentGrant } from '../../../services/agent-access.service';
import { detectUploadType } from '../../../services/upload.service';
import { getDatabase } from '../../../database/client';
import { getQuery } from 'h3';
import { agentToolDefinitions } from '../../../services/agent-tools.service';
import { defineEventHandler, getRouterParam, readBody } from 'h3';
import { getRequestUser } from '../../../utils/request-user';
import { ok } from '../../../utils/api-response';
import { requireAuthenticated } from '../../../services/member.service';
import { agentApplicationUrl, agentUsesSharedPort, agentSettings, agentScopes, agentError, createAgentGrant, updateAgentGrant, listAgentGrants, revokeAgentGrant, requireAgentAdministrator } from '../../../services/agent-access.service';
import { agentListenerStatus, configureAgentListener } from '../../../services/agent-listener.service';
import { executeAgentOperation, getAgentOperation, listAgentOperations } from '../../../services/agent-operation.service';
export default defineEventHandler(async event=>{
 if(event.req.headers.has('authorization'))agentError('请使用应用登录会话管理 MCP',403);
 const user=getRequestUser(event);requireAuthenticated(user);
 const path=getRouterParam(event,'path'),method=event.req.method;
 if(method==='GET'){
  if(path==='settings')return ok({capabilities:agentToolDefinitions().filter(tool=>tool.scope!=='context:read'&&(!tool.fnosOnly||getAppConfig().authMode!=='local')&&(!tool.admin||isAdministrator(user))&&(getAppConfig().authMode==='local'||!tool.name.includes('local_account'))).map(tool=>({name:tool.name,description:tool.description,scope:tool.scope,confirm:!!tool.confirm,extraScopes:tool.extraScopes??[]})),sharedPort:agentUsesSharedPort(),settings:agentSettings(),listener:agentListenerStatus(),scopes:agentScopes.filter(scope=>(scope==='identity:read'||agentToolDefinitions().some(tool=>tool.scope===scope&&(!tool.admin||isAdministrator(user))))&&(getAppConfig().authMode==='local'||!scope.startsWith('accounts:')))});
  if(path==='audit'){const query=getQuery(event);return ok(listAgentAudit(user,typeof query.grantId==='string'?query.grantId:undefined,parseAgentLogPage(query)));}
  if(path==='client-manifest')return ok(agentClientManifest());
  if(path==='client-setup')return new Response(agentClientSetupScript(),{headers:{'content-type':'text/x-shellscript; charset=utf-8','cache-control':'no-store','content-disposition':'attachment; filename="health-records-mcp-setup.sh"'}});
  if(path==='agent-guide')return new Response(agentGuide(),{headers:{'content-type':'text/markdown; charset=utf-8','cache-control':'no-store','content-disposition':'attachment; filename="health-records-agent.md"'}});
  if(path==='agent-updater')return new Response(agentUpdateScript(),{headers:{'content-type':'text/x-python; charset=utf-8','cache-control':'no-store','content-disposition':'attachment; filename="health-records-mcp-update.py"'}});
  if(path==='guide')return new Response(await agentConnectionGuide(),{headers:{'content-type':'text/markdown; charset=utf-8','cache-control':'no-store'}});
  if(path==='grants')return ok(listAgentGrants(user));
  if(path==='operations'){const query=getQuery(event);return ok(listAgentOperations(user,typeof query.grantId==='string'?query.grantId:undefined,parseAgentLogPage(query)));}
  const preview=path?.match(/^operations\/(agentop_[a-f0-9]{32})\/attachments\/(transfer_[a-f0-9]{32})$/);
  if(preview){
   const operation=getAgentOperation(user,preview[1]);
   if(!operation.available||!['create_feedback','reply_feedback'].includes(String(operation.tool))||!operation.args?.attachmentHandles?.includes(preview[2]))agentError('附件不可用',404);
   const grant=loadAgentGrant(String('grant_id'in operation?operation.grant_id:'')),file=agentUploadedFile(grant,preview[2],operation.args.memberId);
   if(file.size>10*1024*1024)agentError('反馈附件超过 10 MB',413);
   const bytes=readFileSync(file.sourcePath),type=detectUploadType(bytes);
   if(!type||!['image/jpeg','image/png','image/webp','application/pdf'].includes(type.mimeType))agentError('附件格式不支持',415);
   return new Response(bytes,{headers:{'content-type':type.mimeType,'cache-control':'no-store','x-content-type-options':'nosniff','content-disposition':type.kind==='pdf'?'attachment; filename="attachment.pdf"':'inline'}});
  }

  if(path?.startsWith('operations/'))return ok(getAgentOperation(user,path.slice(11)));
 }
 const body:any=await readBody(event)??{};
 if(method==='PUT'&&path==='settings'){requireAgentAdministrator(user);return ok(await configureAgentListener(user,{...body,consoleUrl:agentApplicationUrl(event.req.url,event.req.headers.get('origin'))}));}
 if(method==='POST'&&path==='grants')return ok(createAgentGrant(user,body));
 if(method==='PUT'&&path?.startsWith('grants/'))return ok(updateAgentGrant(user,path.slice(7),body));
 if(method==='POST'&&path==='revoke'&&typeof body.id==='string')return ok(revokeAgentGrant(user,body.id));
 if(method==='POST'&&path==='decide'&&typeof body.id==='string'&&typeof body.reject==='boolean')return ok(executeAgentOperation(user,body.id,body.reject,body.secrets??{}));
 agentError('接口不存在',404);
});
