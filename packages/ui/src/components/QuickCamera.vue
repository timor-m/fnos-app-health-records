<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount} from 'vue';
import { X, Images, RotateCcw, Check, LoaderCircle } from '@lucide/vue';
import { useCameraZoom } from '../composables/useCameraZoom';
const { digital, presets, zoom, crop, initZoom, resetZoom, setZoom, onPinch } = useCameraZoom();
const label = (value: number) => +value.toFixed(2) + '×';
let worker: Worker | undefined;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
const preparing = ref(false);
function clearWorker(){
  clearTimeout(previewTimer);
  worker?.terminate();
  worker=undefined;
  preparing.value=false;
}
defineProps<{ staged?: boolean }>();
const emit=defineEmits<{close:[];confirm:[file:File]}>();
const video=ref<HTMLVideoElement>(),gallery=ref<HTMLInputElement>();
const frame=ref<HTMLCanvasElement>();
const frozen=ref(false), confirming=ref(false);
const ready=ref(false),error=ref(''),preview=ref('');
let stream:MediaStream|undefined, file:File|undefined, generation=0;
function releaseCamera(){
  resetZoom();
  stream?.getTracks().forEach(track=>track.stop());
  if(stream && video.value)video.value.srcObject=null;
  stream=undefined;
  ready.value=false;
}
function clearFrame(){
  frozen.value=false;
  if(frame.value)frame.value.width=frame.value.height=1;
}
function stop(){
  generation++;
  releaseCamera();
  clearWorker();
  clearFrame();
  confirming.value=false;
  if(preview.value)URL.revokeObjectURL(preview.value);
  preview.value='';
  file=undefined;
}
function fail(){
  stop();
  error.value='无法在当前页面拍摄，请用系统相机拍照保存后从相册选择。';
}
async function start(){
  stop();
  error.value='';
  const token=generation;
  const timer=setTimeout(()=>{if(token===generation&&!ready.value)fail();},15000);
  try{
    const facingMode={ideal:'environment'};
    const width=1920;
    let media: MediaStream;
    try {
      media=await navigator.mediaDevices.getUserMedia({audio:false,video:{
        facingMode, width:{ideal:width,max:width},height:{ideal:1080,max:width},
        frameRate:{ideal:30,max:30}
      }});
    } catch (err) {
      if(token!==generation || (err as Error).name!=='OverconstrainedError')throw err;
      media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode}});
    }
    if(token!==generation){media.getTracks().forEach(track=>track.stop());return;}
    stream=media;
    video.value!.srcObject=media;
    await video.value!.play();
    if(token===generation&&video.value?.videoWidth){
      ready.value=true;
      initZoom(media.getVideoTracks?.()[0]);
    }
  }catch{if(token===generation)fail();}
  finally{if(ready.value||token!==generation)clearTimeout(timer);}
}
function show(photo:File){
  releaseCamera();
  error.value='';
  file=photo;
  // An early confirmation waits for the upload file, never for the thumbnail.
  if(confirming.value){emit('confirm',photo);return;}
  const token=generation;
  function display(blob: Blob = photo){
    if(token!==generation || preview.value)return;
    clearWorker();
    preview.value=URL.createObjectURL(blob);
  }
  if(photo.size < 2*1024*1024 || typeof Worker==='undefined' || typeof OffscreenCanvas==='undefined')return display();
  preparing.value=true;
  try {
    const task=new Worker(new URL('./cameraPreview.worker.ts',import.meta.url),{type:'module'});
    worker=task;
    task.onmessage=({data})=>display(data instanceof Blob && data.size ? data : photo);
    task.onerror=()=>display();
    previewTimer=setTimeout(()=>display(),4000);
    task.postMessage(photo);
  } catch { display(); }
}
// Crop the source pixels, not the screen. Never upscale or crop the gallery file.
function drawCenter(canvas:HTMLCanvasElement, source:HTMLVideoElement, width:number, height:number, factor:number){
  const w=canvas.width=Math.max(1,Math.round(width/factor));
  const h=canvas.height=Math.max(1,Math.round(height/factor));
  canvas.getContext('2d')!.drawImage(source,Math.floor((width-w)/2),Math.floor((height-h)/2),w,h,0,0,w,h);
}
function capture(){
  const v=video.value;
  if(!ready.value||!v)return;
  const token=generation;
  const factor=crop.value;
  ready.value=false;
  // The preview and JPEG must share one frame, even if the phone moves immediately.
  const canvas=frame.value!;
  try{
    drawCenter(canvas,v,v.videoWidth,v.videoHeight,factor);
    frozen.value=true;
    releaseCamera();
    canvas.toBlob(blob=>{
      if(token!==generation)return;
      if(!blob?.size)return fail();
      show(new File([blob],'camera.jpg',{type:'image/jpeg'}));
    },'image/jpeg',0.96);
  }catch{fail();}
}
function choose(){
  const photo=gallery.value?.files?.[0];
  if(gallery.value)gallery.value.value='';
  if(photo && !frozen.value)show(photo);
}
function confirm(){
  if(confirming.value)return;
  confirming.value=true;
  if(file)emit('confirm',file);
}
onMounted(start);
onBeforeUnmount(stop);
</script>
<template>
  <div class="quick-camera" role="dialog" aria-modal="true" :aria-label="staged ? '拍照' : '快速拍照'" @keydown.esc="emit('close')">
    <button type="button" class="close" aria-label="取消" @click="emit('close')"><X /></button>
    <canvas ref="frame" v-show="frozen" aria-label="拍摄定格画面" />
    <img v-if="preview" :key="preview" @load="clearFrame" :src="preview" alt="待上传照片" decoding="async" />
    <p v-else-if="error" role="alert">{{error}}</p>
    <video v-show="!frozen&&!preview&&!error&&!preparing" ref="video" :style="crop > 1 ? {transform: 'scale('+crop+')'} : undefined" autoplay muted playsinline
      @touchstart="onPinch" @touchmove="onPinch" @touchend="onPinch" @touchcancel="onPinch" />
    <div v-if="ready && presets.length" class="zoom-bar" role="group" aria-label="相机变焦">
      <span v-if="digital && presets.includes(zoom)" class="digital-label">数字变焦</span>
      <output v-if="!presets.some(n => label(n) === label(zoom))">{{label(zoom)}}</output>
      <button v-for="n in presets" :key="n" type="button" :aria-pressed="label(n) === label(zoom)"
        :aria-label="label(n)" @pointerdown.left.prevent="setZoom(n)" @click="$event.detail === 0 && setZoom(n)">{{label(n)}}</button>
    </div>
    <p v-if="!ready&&!frozen&&!preview&&!error" role="status">
      <LoaderCircle class="spinner" />{{preparing?'正在准备预览…':'正在打开相机…'}}
    </p>
    <footer v-if="frozen||!preparing">
      <input ref="gallery" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="choose" />
      <button v-if="frozen||preview||error" type="button" class="action" @click="start"><RotateCcw/>重拍</button>
      <button v-if="frozen||preview" type="button" class="confirm" :disabled="confirming" @click="confirm">
          <template v-if="confirming"><LoaderCircle class="spinner"/>处理中</template>
          <template v-else><Check/>{{ staged ? '使用照片' : '确认上传' }}</template>
      </button>
      <template v-else>
        <button type="button" class="action" aria-label="从相册选择" @click="gallery?.click()"><Images/>相册</button>
        <button v-if="!error" type="button" class="shutter" aria-label="拍照" :disabled="!ready" @pointerdown.left.prevent="capture" @click="capture"></button>
      </template>
    </footer>
  </div>
</template>
<style scoped>
.quick-camera {
  --top: calc(12px + var(--safe-top, 0px));
  --bottom: calc(24px + env(safe-area-inset-bottom, 0px));
  position:fixed; inset:0; z-index:10000; overflow:hidden; background:#050607; color:white;
  display:grid; place-items:center; isolation:isolate; overscroll-behavior:contain;
}
.quick-camera video,.quick-camera img,.quick-camera canvas {position:absolute; inset:0; width:100%; height:100%; max-height:none; object-fit:cover; z-index:-1}
.quick-camera footer {
  position:absolute; bottom:0; left:0; right:0; display:flex; align-items:center; justify-content:space-between;
  padding:42px max(24px,env(safe-area-inset-right)) var(--bottom) max(24px,env(safe-area-inset-left));
  background:linear-gradient(transparent,rgba(0,0,0,.74)); min-height:76px; box-sizing:content-box;
}
.quick-camera button {display:flex; align-items:center; justify-content:center; color:white; background:#141819a6; border:0; border-radius:40px; padding:0; touch-action:manipulation; transition:transform .12s}
.quick-camera button:active {transform:scale(.92)}
.quick-camera button:disabled {opacity:.48}
.quick-camera .close {position:absolute; top:var(--top); left:max(16px,env(safe-area-inset-left)); width:46px; height:46px; z-index:1}
.quick-camera .action {width:58px; height:58px; flex-direction:column; gap:3px; font-size:12px}
.quick-camera .confirm {height:50px; padding:0 20px; gap:6px; background:#80efce; color:#07382c; font-weight:600}
.quick-camera .shutter {position:absolute; left:calc(50% - 38px); width:76px; height:76px; border:4px solid white; padding:5px; background:white content-box; box-shadow:0 1px 10px #0004; box-sizing:border-box}
.quick-camera p {display:flex; align-items:center; gap:8px; margin:24px; background:#0009; padding:12px 18px; border-radius:18px; color:white}
.quick-camera video {touch-action:none}
.zoom-bar {position:absolute; bottom:calc(var(--bottom) + 96px); display:flex; padding:4px; border-radius:30px; background:#101012a8; font-variant-numeric:tabular-nums}
.zoom-bar button {transition:background-color .12s,color .12s,transform .12s;background:transparent; width:46px; height:44px; font:600 14px system-ui}
.zoom-bar button[aria-pressed="true"],.zoom-bar output {color:#ffda66; background:#ffffff26}
.zoom-bar .digital-label,.zoom-bar output {position:absolute; white-space:nowrap; font-size:12px; bottom:calc(100% + 10px); left:50%; transform:translateX(-50%); padding:6px 12px; border-radius:22px; background:#101012be; font-weight:600}
.spinner {animation:rotate 1s linear infinite}
@keyframes rotate {to {transform:rotate(360deg)}}
@media (orientation:landscape) {
  .zoom-bar {bottom:auto; right:calc(110px + env(safe-area-inset-right)); flex-direction:column}
  .zoom-bar .digital-label,.zoom-bar output {left:auto; bottom:50%; right:calc(100% + 10px); transform:translateY(50%)}
  .quick-camera footer {left:auto; top:0; flex-direction:column-reverse; padding:var(--top) max(16px,env(safe-area-inset-right)) var(--bottom) 40px; width:80px; min-height:0; background:linear-gradient(90deg,transparent,#0009)}
  .quick-camera .shutter {left:42px; top:calc(50% - 38px)}
  .quick-camera .confirm {width:72px; height:72px; font-size:12px; flex-direction:column; padding:0}
}
</style>
