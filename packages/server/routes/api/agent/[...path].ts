import { listAgentAudit, parseAgentLogPage } from '../../../services/agent-audit.service';
import { agentClientSetupScript, agentConnectionGuide, agentClientManifest, agentGuide, agentUpdateScript } from '../../../services/agent-client-setup.service';
import { isAdministrator } from '../../../domain/request-user';
import { getAppConfig } from '../../../utils/runtime-config';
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
