import { createError } from 'h3';
const transfers=new Map<symbol,{grantId:string;cancel:()=>void}>();
export function reserveAgentTransfer(grantId:string,cancel:()=>void){
 if(transfers.size>=16||[...transfers.values()].filter(t=>t.grantId===grantId).length>=4)throw createError({statusCode:429,statusMessage:'同时传输的文件过多，请稍后重试'});
 const id=Symbol();transfers.set(id,{grantId,cancel});return ()=>{transfers.delete(id);};
}
export function cancelAgentGrantTransfers(grantId:string){for(const [id,transfer] of transfers)if(transfer.grantId===grantId){transfers.delete(id);try{transfer.cancel();}catch{}}}
export function cancelAllAgentTransfers(){for(const [id,transfer] of transfers){transfers.delete(id);try{transfer.cancel();}catch{}}}
