import { agentExecutionGuide, agentOnboardingManifest, agentPublicUrl, agentUpdaterScript } from './agent-onboarding.service';
import { createHash } from 'node:crypto';
import { defineEventHandler } from 'h3';
import { agentSettings } from './agent-access.service';
import { getAppConfig } from '../utils/runtime-config';
import { agentToolDefinitions } from './agent-tools.service';
export const agentClientSetupVersion='2';
const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'";
export function agentClientSetupScript(url=agentSettings().publicUrl){
 return `#!/bin/sh
# Health Records MCP client configuration v${agentClientSetupVersion}
# Configures an installed Codex CLI; no model/client binary is downloaded.
set -eu
MCP_URL=${quote(url)}
case "\${1:-configure}" in
  configure|update|--update) ;;
  --print) printf '%s\\n' ${quote(JSON.stringify({url,transport:'streamable-http',bearerTokenEnvVar:'HEALTH_RECORDS_MCP_TOKEN'}))}; exit 0 ;;
  --uninstall) codex mcp remove health-records; exit 0 ;;
  *) printf '%s\\n' 'Usage: sh client-setup.sh [configure|--update|--print|--uninstall]' >&2; exit 2 ;;
esac
if ! command -v codex >/dev/null 2>&1; then
 printf '%s\\n' 'Install the official Codex CLI first, then run this script again.' >&2
 exit 1
fi
codex mcp add health-records --url "$MCP_URL" --bearer-token-env-var HEALTH_RECORDS_MCP_TOKEN
printf '%s\\n' 'Connection configured. Set HEALTH_RECORDS_MCP_TOKEN in the environment used to start Codex.' 'No Token was saved by this script. Re-run with --update to refresh this connection address.' 'Reconnect the client to discover server capabilities; new permissions require approval in the app.'
`;
}
export function agentClientManifest(){const settings=agentSettings(),appVersion=getAppConfig().appVersion,tools=agentToolDefinitions().map(tool=>({name:tool.name,scope:tool.scope,schema:tool.schema}));return {appVersion,configurationVersion:agentClientSetupVersion,capabilityRevision:createHash('sha256').update(JSON.stringify(tools)).digest('hex'),toolCount:tools.length+2,transport:'streamable-http',endpoint:settings.publicUrl?new URL(settings.publicUrl).toString():'',scriptPath:'/mcp/client-setup.sh',guidePath:'/mcp/guide.md',...agentOnboardingManifest(settings,appVersion),grantPolicy:'New tools must be explicitly added to existing grants; reconnect clients after policy changes.'};}
export function agentGuide(){return agentExecutionGuide(agentSettings(),getAppConfig().appVersion);}
export function agentUpdateScript(){return agentUpdaterScript(agentPublicUrl(agentSettings().publicUrl,'/mcp/manifest.json'));}
export async function agentConnectionGuide(){const {useStorage}=await import('nitro/storage');return await useStorage('assets:mcp-docs').getItem<string>('MCP_USAGE.md')??'接入文档不可用，请查看项目 docs/MCP_USAGE.md。';}
export const handleAgentClientSetup=defineEventHandler(async event=>{
 const settings=agentSettings(),host=event.req.headers.get('host'),origin=event.req.headers.get('origin');
 if(!settings.enabled)return new Response('Not Found',{status:404});
 if(!settings.publicUrl||host!==new URL(settings.publicUrl).host||origin&&origin!==new URL(settings.publicUrl).origin)return new Response('Host or Origin not allowed',{status:403});
 if(event.req.method!=='GET')return new Response(null,{status:405,headers:{Allow:'GET'}});
 const path=new URL(event.req.url).pathname,headers={'cache-control':'no-store','x-content-type-options':'nosniff'};
 if(path==='/mcp/agent.md')return new Response(agentGuide(),{headers:{...headers,'content-type':'text/markdown; charset=utf-8'}});
 if(path==='/mcp/agent-update.py')return new Response(agentUpdateScript(),{headers:{...headers,'content-type':'text/x-python; charset=utf-8','content-disposition':'attachment; filename="health-records-mcp-update.py"'}});
 if(path==='/mcp/manifest.json')return Response.json(agentClientManifest(),{headers});
 if(path==='/mcp/client-setup.sh')return new Response(agentClientSetupScript(),{headers:{...headers,'content-type':'text/x-shellscript; charset=utf-8','content-disposition':'attachment; filename="health-records-mcp-setup.sh"'}});
 if(path==='/mcp/guide.md')return new Response(await agentConnectionGuide(),{headers:{...headers,'content-type':'text/markdown; charset=utf-8'}});
 return new Response('Not Found',{status:404});
});
