import { handleAgentClientSetup } from './agent-client-setup.service';
import { cancelAllAgentTransfers } from './agent-transfer-state';
import { handleAgentFile } from './agent-file.service';
import { createServer, type Server } from 'node:http';
import { createApp, toNodeHandler, defineEventHandler } from 'h3';
import { agentUsesSharedPort, agentSettings, writeAgentSettings, agentError, type AgentSettings } from './agent-access.service';
import type { RequestUser } from '../domain/request-user';
import { handleAgentMcp } from './agent-mcp.service';
import { onDatabaseClosing } from '../database/client';
let listener:Server|undefined,activeKey='',lastError:string|null=null;let queue=Promise.resolve();
export function agentListenerStatus(){
 const settings=agentSettings();
 if(agentUsesSharedPort())return {enabled:settings.enabled,listening:settings.enabled,mode:'shared' as const,host:null,port:settings.listenPort,error:null};
 const listening=!!listener?.listening;
 return {enabled:settings.enabled,listening,mode:'independent' as const,host:activeKey.split(':')[0]||null,port:listening?(listener!.address() as {port:number}).port:null,error:settings.enabled&&!listening?lastError??'MCP 监听未启动，请重新启动':null};
}
function close(server:Server){return new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});}
async function synchronize(settings:AgentSettings){
 if(agentUsesSharedPort()){await closeAgentListener();return;}
 const key=settings.enabled?`${settings.listenMode==='lan'?'0.0.0.0':'127.0.0.1'}:${settings.listenPort}`:'';
 if(key===activeKey&&(!key||listener?.listening))return;
 if(!key){cancelAllAgentTransfers();const old=listener;listener=undefined;activeKey='';if(old)await close(old);lastError=null;return;}
 // Binding the same port to a different host cannot be prepared while the old listener owns it.
 const old=listener,oldKey=activeKey;
 const mustClose=old?.listening&&(old.address() as {port:number}).port===settings.listenPort;
 if(mustClose)await close(old!);
 const app=createApp().use(defineEventHandler(event=>new URL(event.req.url).pathname==='/mcp'?handleAgentMcp(event):['/mcp/client-setup.sh','/mcp/manifest.json','/mcp/guide.md','/mcp/agent.md','/mcp/agent-update.py'].includes(new URL(event.req.url).pathname)?handleAgentClientSetup(event):/^\/files\/transfer_[a-f0-9]{32}$/.test(new URL(event.req.url).pathname)?handleAgentFile(event):new Response('Not Found',{status:404})));
 const next=createServer(toNodeHandler(app));next.requestTimeout=900000;next.headersTimeout=10000;
 try{await new Promise<void>((resolve,reject)=>{next.once('error',reject);next.listen(settings.listenPort,key.split(':')[0],()=>{next.removeListener('error',reject);resolve();});});}
 catch{
  if(mustClose&&oldKey){await new Promise<void>((resolve,reject)=>{old!.once('error',reject);old!.listen(Number(oldKey.split(':')[1]),oldKey.split(':')[0],()=>{old!.removeListener('error',reject);resolve();});});}
  lastError=old?.listening?null:'MCP 端口无法监听，请检查端口占用或监听设置';
  agentError('MCP 端口不可用，原配置已保留',409);
 }
 listener=next;activeKey=key;lastError=null;next.on('error',()=>{if(listener===next)lastError='MCP 监听异常，请重新启动';});next.on('close',()=>{if(listener===next)lastError='MCP 监听已停止，请重新启动';});if(old&&!mustClose)await close(old);
}
export function syncAgentListener(){const next=queue.then(()=>synchronize(agentSettings()));queue=next.catch(()=>{});return next;}
export function configureAgentListener(user:RequestUser,settings:AgentSettings){
 const next=queue.then(async()=>{const before=agentSettings();writeAgentSettings(user,settings);try{await synchronize(agentSettings());}catch(error){writeAgentSettings(user,before);throw error;}return {settings:agentSettings(),listener:agentListenerStatus()};});queue=next.then(()=>{},()=>{});return next;
}
export async function closeAgentListener(){cancelAllAgentTransfers();const old=listener;listener=undefined;activeKey='';lastError=null;if(old)await close(old);}
onDatabaseClosing(()=>{void closeAgentListener();});
