import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import QuickCamera from '../src/components/QuickCamera.vue';
import { useCameraZoom } from '../src/composables/useCameraZoom';

function camera() {
  let actual = 1;
  const apply = vi.fn(async ({ advanced }) => { actual = advanced[0].zoom; });
  const track = {
    getCapabilities: () => ({ zoom: { min: 0.5, max: 4, step: 0.25 } }),
    getSettings: () => ({ zoom: actual }),
    applyConstraints: apply,
    stop: vi.fn()
  } as unknown as MediaStreamTrack;
  return { track, apply };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shows supported stops, snaps gestures to device steps and keeps the shutter after rejection', async () => {
  const {track, apply} = camera();
  const stream = {getVideoTracks:()=>[track],getTracks:()=>[track]};
  vi.stubGlobal('navigator', {mediaDevices:{getUserMedia: async () => stream}});
  vi.spyOn(HTMLVideoElement.prototype,'srcObject','set').mockImplementation(()=>{});
  vi.spyOn(HTMLVideoElement.prototype,'play').mockImplementation(async function(this:HTMLVideoElement) {
    Object.defineProperty(this,'videoWidth',{value:1280});
  });
  const wrapper = mount(QuickCamera);
  try {
    await flushPromises();
    expect(wrapper.findAll('.zoom-bar button').map(b=>b.text())).toEqual(['0.5×','1×','2×','3×']);
    await wrapper.get('[aria-label="2×"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[aria-pressed=true]').text()).toBe('2×');
    const touch = (x:number) => ({touches:[{clientX:0,clientY:0},{clientX:x,clientY:0}]});
    await wrapper.get('video').trigger('touchstart',touch(100));
    await wrapper.get('video').trigger('touchmove',touch(138));
    await flushPromises();
    expect(wrapper.get('output').text()).toBe('2.75×');
    await wrapper.get('video').trigger('touchmove',touch(500));
    await flushPromises();
    expect(wrapper.get('output').text()).toBe('4×');
    apply.mockRejectedValueOnce(new Error('unsupported'));
    await wrapper.get('[aria-label="1×"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('.digital-label').text()).toBe('数字变焦');
    expect(wrapper.get('.shutter').attributes('disabled')).toBeUndefined();
  } finally { wrapper.unmount(); }
});

it('coalesces queued gestures and reads the actual device setting', async () => {
  const {track, apply} = camera();
  const state = useCameraZoom();
  state.initZoom(track);
  const first = state.setZoom(2);
  void state.setZoom(3);
  void state.setZoom(3.5);
  expect(state.zoom.value).toBe(3.5);
  expect(state.crop.value).toBe(3.5);
  await first;
  expect(state.crop.value).toBe(1);
  expect(apply).toHaveBeenCalledTimes(2);
  expect(state.zoom.value).toBe(3.5);
  vi.spyOn(track,'getSettings').mockReturnValue({zoom:1.75} as MediaTrackSettings);
  await state.setZoom(2);
  expect(state.zoom.value).toBe(1.75);
});

it('releases the shutter on timeout and ignores stale requests after reopening', async () => {
  vi.useFakeTimers();
  const {track, apply} = camera();
  const state = useCameraZoom();
  state.initZoom(track);
  let release!: () => void;
  apply.mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;}));
  const pending = state.setZoom(2);
  expect(state.adjusting.value).toBe(true);
  void state.setZoom(3);
  expect(state.crop.value).toBe(3);
  await vi.advanceTimersByTimeAsync(451);
  expect(state.zoom.value).toBe(3);
  expect(state.adjusting.value).toBe(false);
  expect(state.presets.value).toEqual([1,2,3]);
  state.initZoom(camera().track);
  await state.setZoom(3);
  release();
  await pending;
  expect(state.zoom.value).toBe(3);
  state.initZoom({} as MediaStreamTrack);
  expect(state.presets.value).toEqual([1,2,3]);
});

it.each(['still','frame'])('crops the %s at 2× when WebView hides zoom',async mode=>{
  const track={stop:vi.fn()};
  const stream={getVideoTracks:()=>[track],getTracks:()=>[track]};
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>stream}});
  vi.stubGlobal('ImageCapture',mode==='still'?class {async takePhoto(){return new Blob(['full'],{type:'image/jpeg'});}}:undefined);
  const bitmap={width:4000,height:3000,close:vi.fn()};
  vi.stubGlobal('createImageBitmap',async()=>bitmap);
  vi.spyOn(HTMLVideoElement.prototype,'srcObject','set').mockImplementation(()=>{});
  vi.spyOn(HTMLVideoElement.prototype,'play').mockImplementation(async function(this:HTMLVideoElement){
    Object.defineProperties(this,{videoWidth:{value:1600},videoHeight:{value:1200}});
  });
  const drawImage=vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage} as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'toBlob').mockImplementation(cb=>cb(new Blob(['crop'],{type:'image/jpeg'})));
  vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:preview');
  const wrapper=mount(QuickCamera);
  try{
    await flushPromises();
    expect(wrapper.get('.digital-label').text()).toBe('数字变焦');
    await wrapper.get('[aria-label="2×"]').trigger('click');
    expect(wrapper.get('video').attributes('style')).toContain('scale(2)');
    await wrapper.get('.shutter').trigger('click');
    await flushPromises();
    const w=800,h=600;
    expect(drawImage).toHaveBeenCalledWith(expect.anything(),w/2,h/2,w,h,0,0,w,h);
    await wrapper.get('.confirm').trigger('click');
    expect(await (wrapper.emitted('confirm')![0][0] as File).text()).toBe('crop');
  }finally{wrapper.unmount();}
});

it.each(['confirm','retake','preview'])('freezes immediately during slow encoding: %s',async action=>{
  const track={stop:vi.fn()};
  const stream={getVideoTracks:()=>[track],getTracks:()=>[track]};
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>stream}});
  let finish!: BlobCallback;
  const takePhoto=vi.fn();
  vi.stubGlobal('ImageCapture',class {takePhoto=takePhoto;});
  vi.stubGlobal('OffscreenCanvas',class {});
  vi.stubGlobal('Worker',class {postMessage(){} terminate(){}});
  vi.spyOn(HTMLVideoElement.prototype,'srcObject','set').mockImplementation(()=>{});
  vi.spyOn(HTMLVideoElement.prototype,'play').mockImplementation(async function(this:HTMLVideoElement){
    Object.defineProperties(this,{videoWidth:{value:1280},videoHeight:{value:720}});
  });
  const drawImage=vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage} as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'toBlob').mockImplementation(cb=>{finish=cb;});
  vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:photo');
  const wrapper=mount(QuickCamera);
  try{
    await flushPromises();
    vi.useFakeTimers();
    await wrapper.get('.shutter').trigger('pointerdown',{button:0});
    expect(track.stop).toHaveBeenCalledOnce();
    expect(takePhoto).not.toHaveBeenCalled();
    expect(drawImage).toHaveBeenCalledOnce();
    expect(wrapper.get('canvas').attributes('style')||'').not.toContain('display: none');
    expect(wrapper.find('[role=status]').exists()).toBe(false);
    expect(wrapper.get('.confirm').exists()).toBe(true);
    if(action==='preview'){
      finish(new Blob([new Uint8Array(2*1024*1024)],{type:'image/jpeg'}));
      await vi.advanceTimersByTimeAsync(0);
      expect(wrapper.find('[role=status]').exists()).toBe(false);
      await wrapper.get('.confirm').trigger('click');
      expect(wrapper.emitted('confirm')).toHaveLength(1);
      return;
    }
    await wrapper.get('.confirm').trigger('click');
    expect(wrapper.emitted('confirm')).toBeUndefined();
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined();
    if(action==='retake')await wrapper.get('.action').trigger('click');
    finish(new Blob(['frame'],{type:'image/jpeg'}));
    await vi.advanceTimersByTimeAsync(0);
    if(action==='retake'){
      expect(wrapper.emitted('confirm')).toBeUndefined();
      expect(wrapper.find('.shutter').exists()).toBe(true);
    }else{
      expect(wrapper.emitted('confirm')).toHaveLength(1);
      expect(await (wrapper.emitted('confirm')![0][0] as File).text()).toBe('frame');
    }
    expect(drawImage).toHaveBeenCalledOnce();
  }finally{wrapper.unmount();}
});

it('reconciles a late camera response without multiplying or replaying stale zoom',async()=>{
  vi.useFakeTimers();
  const state=useCameraZoom();
  const {track,apply}=camera();
  const original=apply.getMockImplementation()!;
  apply.mockImplementationOnce(async constraints=>{
    await new Promise(resolve=>setTimeout(resolve,600));
    return original(constraints);
  });
  state.initZoom(track);
  const first=state.setZoom(2);
  await vi.advanceTimersByTimeAsync(460);
  await state.setZoom(3);
  expect(state.crop.value).toBe(3);
  await vi.advanceTimersByTimeAsync(150);
  await first;
  expect(apply).toHaveBeenCalledTimes(2);
  expect(state.zoom.value).toBe(3);
  expect(state.crop.value).toBe(1);
});
