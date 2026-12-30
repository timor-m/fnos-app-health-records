import { writeAgentAudit } from './agent-audit.service';
import { protectAgentOutput } from './agent-output';
import { backupSnapshotActive } from '../utils/backup-state';
import { storageMigrationPaused } from '../utils/storage-migration-state';
import { assertBodySize, defineEventHandler } from 'h3';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { authenticateAgent, agentSettings, agentUser, loadAgentGrant } from './agent-access.service';
import { listAgentTools } from './agent-tools.service';
import { callAgentTool } from './agent-operation.service';
const requests=new Map<string,{since:number;count:number}>();
export const handleAgentMcp=defineEventHandler(async event=>{
 if(backupSnapshotActive())return new Response('正在维护，请稍后重试',{status:503});
 const settings=agentSettings(),origin=event.req.headers.get('origin');
 if(origin&&(!settings.publicUrl||origin!==new URL(settings.publicUrl).origin))return new Response('Origin 不允许',{status:403});
 const host=event.req.headers.get('host');
 if(!settings.publicUrl||host!==new URL(settings.publicUrl).host)return new Response('Host 不允许',{status:403});
 let grant;try{grant=authenticateAgent(event.req.headers.get('authorization'));}catch{return new Response('连接授权无效',{status:401,headers:{'www-authenticate':'Bearer realm="health-records"','cache-control':'no-store'}});}
 if(event.req.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST'}});
 const now=Date.now();for(const [key,value] of requests)if(now-value.since>60000)requests.delete(key);
 const rate=requests.get(grant.id)??{since:now,count:0};requests.set(grant.id,rate);if(++rate.count>120)return new Response('请求过于频繁',{status:429,headers:{'Retry-After':'60'}});
 await assertBodySize(event,1024*1024);
 const server=new Server({name:'health-records',version:'1.0.0'},{capabilities:{tools:{}}});
 server.setRequestHandler(ListToolsRequestSchema,async request=>{
  const started=Date.now();
  const tools=[{name:'list_operations',description:'查询本连接最近 50 条操作状态',inputSchema:{type:'object' as const,properties:{},additionalProperties:false},annotations:{readOnlyHint:true}},...listAgentTools(grant,agentUser(grant)),{name:'get_operation',description:'读取本连接的写操作状态与保存结果',inputSchema:{type:'object' as const,properties:{operationId:{type:'string'}},required:['operationId'],additionalProperties:false},annotations:{readOnlyHint:true}}];
  const cursor=request.params?.cursor;if(cursor!==undefined&&!/^\d{1,6}$/.test(cursor))throw new Error('工具分页游标无效');
  const offset=Number(cursor??0);writeAgentAudit(grant.id,'mcp.tools.list','succeeded',{event:'discovery',mode:'read',scope:'context:read',durationMs:Date.now()-started});return {tools:tools.slice(offset,offset+50),...(offset+50<tools.length?{nextCursor:String(offset+50)}:{})};
 });
 server.setRequestHandler(CallToolRequestSchema,async request=>{
  try{
   const result=await callAgentTool(grant,request.params.name,request.params.arguments??{});
   const live=loadAgentGrant(grant.id);
   if(JSON.stringify(live)!==JSON.stringify(grant))throw new Error('连接授权已变更');
   const data={data:protectAgentOutput(live,result)};
   return {content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data};
  }
  catch(error){const status=error&&typeof error==='object'&&'statusCode'in error?Number(error.statusCode):500;return {isError:true,content:[{type:'text',text:status<500&&error instanceof Error?error.message:'操作未完成，请检查状态或联系管理员'}]};}
 });
 const transport=new WebStandardStreamableHTTPServerTransport({enableJsonResponse:true});
 try{await server.connect(transport);const response=await transport.handleRequest(event.req);response.headers.set('cache-control','no-store');return response;}
 finally{await transport.close();await server.close();}
});
