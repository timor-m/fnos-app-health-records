import { onBeforeUnmount, ref } from 'vue';
/** Recover a populated input when the host returns without sending change. */
export function useCameraReturn(onMissing:()=>void){
 const pending=ref(false);
 let input:HTMLInputElement|null=null;let left=false;let timers:ReturnType<typeof setTimeout>[]=[];
 let poll:ReturnType<typeof setInterval>|undefined;
 let recovered:File|undefined;
 function check(){
  const current=input, file=current?.files?.[0];
  if(!current||!file)return false;
  clear();
  current.dispatchEvent(new Event('change',{bubbles:true}));
  recovered=file;
  return true;
 }
 function duplicate(current:HTMLInputElement){return !!recovered&&current.files?.[0]===recovered;}
 function clear(){clearInterval(poll);pending.value=false;timers.forEach(clearTimeout);timers=[];input?.removeEventListener('change',clear);input=null;left=false;}
 function resume(){if(!input||!left||document.visibilityState==='hidden')return;timers.forEach(clearTimeout);timers=[];
  for(const delay of [300,1000,2500])timers.push(setTimeout(()=>{
   const current=input;if(!current)return;
   if(check())return;
   else if(delay===2500){clear();onMissing();}
  },delay));
 }
 const leave=()=>{if(input)left=true;};
 const visibility=()=>{if(document.visibilityState==='hidden')leave();else resume();};
 window.addEventListener('blur',leave);window.addEventListener('focus',resume);document.addEventListener('visibilitychange',visibility);
 onBeforeUnmount(()=>{clear();window.removeEventListener('blur',leave);window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',visibility);});
 return {pending,duplicate,begin(value:HTMLInputElement){
  clear();recovered=undefined;value.value='';pending.value=true;input=value;
  // Some embedded pickers populate files without blur, focus or change.
  let ticks=0;
  poll=setInterval(()=>{
   if(document.visibilityState==='hidden'||check())return;
   if(++ticks>=240){clear();onMissing();}
  },500);
  input.addEventListener('change',clear,{once:true});},clear};
}
