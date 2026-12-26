import { handleAgentClientSetup } from '../services/agent-client-setup.service';
import { defineEventHandler } from 'h3';
import { getAppConfig } from '../utils/runtime-config';
import { handleAgentMcp } from '../services/agent-mcp.service';
import { handleAgentFile } from '../services/agent-file.service';
// Docker/local auth shares the application port; Bearer authentication is handled here,
// before browser cookie, CSRF and gateway identity middleware.
export default defineEventHandler(event=>{
 const path=new URL(event.req.url).pathname;
 if(path!=='/mcp'&&!['/mcp/client-setup.sh','/mcp/manifest.json','/mcp/guide.md','/mcp/agent.md','/mcp/agent-update.py'].includes(path)&&!/^\/files\/transfer_[a-f0-9]{32}$/.test(path))return;
 if(getAppConfig().authMode!=='local')return new Response('Not Found',{status:404});
 return path==='/mcp'?handleAgentMcp(event):path.startsWith('/mcp/')?handleAgentClientSetup(event):handleAgentFile(event);
});
