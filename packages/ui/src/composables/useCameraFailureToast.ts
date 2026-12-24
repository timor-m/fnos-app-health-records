import { onMounted, onBeforeUnmount } from 'vue';
import { useToast } from './useToast';
export function useCameraFailureToast(){
  const toast=useToast();let permission:PermissionStatus|undefined;let disposed=false;
  const show=()=>toast.show('未能打开相机。若飞牛打开了相册，请到手机系统设置中允许飞牛使用相机后重试。',6000);
  onMounted(()=>{void navigator.permissions?.query({name:'camera' as PermissionName}).then(value=>{if(!disposed)permission=value;}).catch(()=>{});});
  onBeforeUnmount(()=>{disposed=true;permission=undefined;});
  // Keep picker invocation synchronous so the browser's user gesture is retained.
  function blocked(event?:Event){if(permission?.state!=='denied')return false;event?.preventDefault();show();return true;}
  return {blocked,show};
}
