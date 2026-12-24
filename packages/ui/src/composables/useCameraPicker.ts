import { onDeactivated, onBeforeUnmount, ref, watch } from 'vue';
import { useInPageCamera } from '../utils/host-layout';
import { useScrollLock } from './useScrollLock';
import { useCameraReturn } from './useCameraReturn';
import { useCameraFailureToast } from './useCameraFailureToast';
import { useToast } from './useToast';
/** Shared capture handling for staged uploads; copy native URI bytes before reset. */
export function useCameraPicker(context:()=>string,accept:(files:File[])=>void){
 const toast=useToast(),failure=useCameraFailureToast();let generation=0;let reading=false;
 const returned=useCameraReturn(()=>toast.show('未收到拍摄照片，请重新拍照，或选择已有照片上传。',6000));
 const cameraOpen = ref(false);
 useScrollLock(cameraOpen);
 let owner: string | undefined;
 let openedAt: number | undefined;
 function invalidate(){
   generation++;
   cameraOpen.value=false;
   returned.clear();
 }
 watch(context,invalidate,{flush:'sync'});
 onDeactivated(invalidate);
 onBeforeUnmount(invalidate);
 function click(event:Event){
   if(reading){event.preventDefault();toast.show('正在读取照片，请稍候');return;}
   owner=context();
   openedAt=generation;
   if(useInPageCamera(navigator.userAgent)){
     event.preventDefault();
     returned.clear();
     cameraOpen.value=true;
     return;
   }
   if(failure.blocked(event))return;
   returned.begin(event.target as HTMLInputElement);
 }
 function confirm(file:File){
   if(!cameraOpen.value || owner!==context())return;
   invalidate();
   accept([file]);
 }
 async function pick(event:Event){
  const input=event.target as HTMLInputElement;
  if(!input.hasAttribute('capture'))return false;
  if(useInPageCamera(navigator.userAgent) || returned.duplicate(input))return true;
  if(openedAt!==undefined && (openedAt!==generation || owner!==context())){input.value='';return true;}
  returned.clear();if(reading)return true;
  const files=Array.from(input.files||[]);if(!files.length)return true;
  if(files.some(file=>file.size>40*1024*1024)){toast.show('单张照片不能超过 40 MB',5000);return true;}
  const snapshotOwner=context(),token=generation;reading=true;
  try{
   const snapshots=await Promise.all(files.map(file=>new Promise<File>((resolve,reject)=>{
    const reader=new FileReader();
    const timer=setTimeout(()=>{reject(new Error('timeout'));reader.abort();},15000);
    reader.onloadend=()=>clearTimeout(timer);
    reader.onerror=()=>reject(new Error('read'));reader.onabort=()=>reject(new Error('read'));
    reader.onload=()=>resolve(new File([reader.result as ArrayBuffer],file.name,{type:file.type,lastModified:file.lastModified}));try{reader.readAsArrayBuffer(file);}catch(error){clearTimeout(timer);reject(error);}
   })));
   if(token!==generation||snapshotOwner!==context()){toast.show('成员或账号已变化，请重新拍照后上传',5000);return true;}
   accept(snapshots);input.value='';
  }catch{toast.show('照片读取失败，请重新拍照或选择已有照片上传。',6000);}
  finally{reading=false;}
  return true;
 }
 return {cameraOpen,confirm,close:invalidate,click,pick,cancel:returned.clear,pending:returned.pending};
}
