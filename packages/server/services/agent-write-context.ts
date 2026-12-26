import { AsyncLocalStorage } from 'node:async_hooks';
const resources=new AsyncLocalStorage<Array<()=>void>>();
export function onAgentWriteRollback(cleanup:()=>void){resources.getStore()?.push(cleanup);}
export function withAgentWriteResources<T>(run:()=>T):T {
 const callbacks:Array<()=>void>=[];
 try{return resources.run(callbacks,run);}catch(error){for(const cleanup of callbacks.reverse()){try{cleanup();}catch{/* Orphan cleanup may be retried by archive maintenance. */}}throw error;}
}
