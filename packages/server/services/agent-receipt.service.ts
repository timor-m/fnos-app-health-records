import { mkdirSync, readdirSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { getAppConfig } from '../utils/runtime-config';
import { atomicStorageJson } from '../utils/storage-migration-state';
export type AgentReceipt={id:string;grantId:string;userId:string;tool:string;status:string;createdAt:number;result:unknown};
function directory(){return join(getAppConfig().runtimeDir,'config','mcp-receipts');}
export function writeAgentReceipt(value:AgentReceipt){mkdirSync(directory(),{recursive:true,mode:0o700});atomicStorageJson(join(directory(),value.id+'.json'),value);}
export function readAgentReceipt(id:string):AgentReceipt|null{if(!/^agentop_[a-f0-9]{32}$/.test(id))return null;try{return JSON.parse(readFileSync(join(directory(),id+'.json'),'utf8'));}catch{return null;}}
export function listAgentReceipts(userId:string,limit=50){if(!existsSync(directory()))return [];return readdirSync(directory()).filter(name=>/^agentop_[a-f0-9]{32}\.json$/.test(name)).map(name=>readAgentReceipt(name.slice(0,-5))).filter((receipt):receipt is AgentReceipt=>!!receipt&&receipt.userId===userId).sort((a,b)=>b.createdAt-a.createdAt).slice(0,limit);}

export function cleanupAgentReceipts(now=Date.now()){
 if(!existsSync(directory()))return;
 for(const name of readdirSync(directory()).filter(name=>/^agentop_[a-f0-9]{32}\.json$/.test(name))){
  const receipt=readAgentReceipt(name.slice(0,-5));
  if(!receipt||receipt.id+'.json'!==name)continue;
  if(receipt.createdAt<now-30*86400000)rmSync(join(directory(),name),{force:true});
  else if(receipt.result!=null)writeAgentReceipt({...receipt,result:null});
 }
}
