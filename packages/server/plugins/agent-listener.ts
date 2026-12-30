import { cleanupAgentOperations, cleanupAgentTransfers } from '../services/agent-retention';
import { getDatabase } from '../database/client';
import { definePlugin } from 'nitro';
import { closeAgentListener, syncAgentListener } from '../services/agent-listener.service';
export default definePlugin(async app=>{
 app.hooks.hook('close',closeAgentListener);
 getDatabase().prepare("UPDATE agent_operations SET status='unknown',args_json='{}',result_json=NULL WHERE status='running'").run();
 cleanupAgentOperations();
 cleanupAgentTransfers();
 await syncAgentListener().catch(()=>console.error('MCP 入口未启动，请在设置中检查端口配置'));
});
