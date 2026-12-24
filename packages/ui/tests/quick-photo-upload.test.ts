import { mount, flushPromises } from '@vue/test-utils';
import { ref } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import QuickAddMenu from '../src/components/QuickAddMenu.vue';

const mocks = vi.hoisted(() => ({ classify: vi.fn(), upload: vi.fn(), notify: vi.fn(), toast: vi.fn(), app: null as any }));
vi.mock('../src/utils/classify-photo', () => ({ classifyPhoto: mocks.classify }));
vi.mock('../src/utils/api', () => ({ requestUpload: (...args: unknown[]) => mocks.upload(...args) }));
vi.mock('../src/composables/useAppContext', () => ({ useAppContext: () => mocks.app }));
vi.mock('../src/composables/useToast', () => ({ useToast: () => ({ show: mocks.toast }) }));

let wrapper: ReturnType<typeof mount>;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.classify.mockResolvedValue({classification:'report'});
  mocks.app = { selectedMemberId: ref('member-a'), session: ref({ id: 'user' }), notifyDataChanged: mocks.notify };
  mocks.upload.mockResolvedValue({ memberId: 'member-a', reportId: 'synthetic-report' });
  wrapper = mount(QuickAddMenu, { props: { placement: 'mobile', canManage: true, routeKey: '/events' },
    global: { plugins: [createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div/>' } }] })], stubs: { Teleport: true, RouterLink: { props: ['to'], template: '<a><slot /></a>' } } } });
});
afterEach(() => wrapper.unmount());

async function openCamera() {
  await wrapper.get('.quick-add-trigger').trigger('click');
  const click = vi.spyOn(wrapper.get('input[capture]').element as HTMLInputElement, 'click');
  await wrapper.get('.quick-photo-entry').trigger('click');
  expect(click).toHaveBeenCalledOnce();
}
async function selectPhoto(file?: File) {
  const input = wrapper.get('input[capture]');
  Object.defineProperty(input.element, 'files', { configurable: true, value: file ? [file] : [] });
  await input.trigger('change');
  await flushPromises();
}
const photo = () => new File(['photo'], 'camera.jpg', { type: 'image/jpeg' });

it('uploads the confirmed single photo immediately with a receipt and refreshes records', async () => {
  let finish!: (result: unknown) => void;
  mocks.upload.mockImplementation((_path, _body, progress) => { progress(42); return new Promise(resolve => { finish = resolve; }); });
  await openCamera();
  await selectPhoto(photo());
  expect(mocks.upload).toHaveBeenCalledOnce();
  const [path, body] = mocks.upload.mock.calls[0];
  expect(path).toBe('uploads');
  expect(body.get('memberId')).toBe('member-a');
  expect(body.getAll('files')).toHaveLength(1);
  expect(JSON.parse(body.get('manifest'))).toEqual({ pages: [{ rotation: 0, size: 5 }] });
  expect(body.get('requestKey')).toBeTruthy();
  expect(wrapper.find('.quick-add-panel').exists()).toBe(false);
  expect(wrapper.get('[role="status"]').text()).toContain('42%');
  finish({ memberId: 'member-a' });
  await flushPromises();
  expect(mocks.notify).toHaveBeenCalledOnce();
  expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('已保存'), 3500);
  expect(wrapper.find('.quick-photo-status').exists()).toBe(false);
});

it('retains the photo and same request key for retry without duplicates', async () => {
  mocks.upload.mockRejectedValueOnce(new Error('网络中断'));
  await openCamera(); await selectPhoto(photo());
  expect(wrapper.get('[role="alert"]').text()).toContain('网络中断');
  const firstBody = mocks.upload.mock.calls[0][1];
  await wrapper.get('.quick-photo-status button').trigger('click'); await flushPromises();
  expect(mocks.upload).toHaveBeenCalledTimes(2);
  expect(mocks.upload.mock.calls[1][1].get('requestKey')).toBe(firstBody.get('requestKey'));
  const retried = mocks.upload.mock.calls[1][1].get('files') as File;
  expect(retried.name).toBe('camera.jpg');
  expect(await retried.text()).toBe(await (firstBody.get('files') as File).text());
});

it('cancelling the camera does not upload or show an error', async () => {
  await openCamera(); await selectPhoto();
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
});

it('does not refocus the navigation camera button when the photo starts uploading', async () => {
  await openCamera();
  const focus = vi.spyOn(wrapper.get('.quick-add-trigger').element as HTMLButtonElement, 'focus');
  await selectPhoto(photo());
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(focus).not.toHaveBeenCalled();
});

it('does not upload a photo to a different member after returning from the camera', async () => {
  await openCamera(); mocks.app.selectedMemberId.value = 'member-b';
  await selectPhoto(photo());
  expect(mocks.upload).not.toHaveBeenCalled();
});

it('clears failed photos on member changes so retry cannot change their owner', async () => {
  mocks.upload.mockRejectedValueOnce(new Error('网络中断'));
  await openCamera(); await selectPhoto(photo());
  mocks.app.selectedMemberId.value = 'member-b'; await flushPromises();
  expect(wrapper.find('.quick-photo-status').exists()).toBe(false);
  expect(mocks.upload).toHaveBeenCalledOnce();
});

it('rejects oversized photos and unsupported camera output before upload', async () => {
  await openCamera();
  const large = photo(); Object.defineProperty(large, 'size', { value: 40 * 1024 * 1024 + 1 });
  await selectPhoto(large);
  expect(wrapper.get('[role="alert"]').text()).toContain('40 MB');
  await selectPhoto(new File(['pdf'], 'report.pdf', { type: 'application/pdf' }));
  expect(wrapper.get('[role="alert"]').text()).toContain('照片');
  expect(mocks.upload).not.toHaveBeenCalled();
});

it('revoked management permission prevents uploading the returned photo', async () => {
  await openCamera(); await wrapper.setProps({ canManage: false }); await selectPhoto(photo());
  expect(mocks.upload).not.toHaveBeenCalled();
});

it('keeps an in-flight upload tied to its original member and ignores stale completion', async () => {
  let finish!: (result: unknown) => void;
  mocks.upload.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await openCamera(); await selectPhoto(photo());
  mocks.app.selectedMemberId.value = 'member-b'; await flushPromises();
  await selectPhoto(photo());
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(mocks.upload.mock.calls[0][1].get('memberId')).toBe('member-a');
  finish({ memberId: 'member-a' }); await flushPromises();
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(wrapper.find('.quick-photo-status').exists()).toBe(false);
});

it('protects failed photos against accidental page exit until explicitly discarded', async () => {
  mocks.upload.mockRejectedValueOnce(new Error('网络中断'));
  await openCamera(); await selectPhoto(photo());
  const leaving = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(leaving); expect(leaving.defaultPrevented).toBe(true);
  await wrapper.findAll('.quick-photo-status button')[1].trigger('click');
  const discarded = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(discarded); expect(discarded.defaultPrevented).toBe(false);
  expect(wrapper.find('.quick-photo-status').exists()).toBe(false);
});

it('keeps the camera owner when returning refreshes the same login identity',async()=>{
 await openCamera();
 mocks.app.session.value={id:'user'};
 await flushPromises();
 await selectPhoto(photo());
 expect(mocks.upload).toHaveBeenCalledOnce();
 expect(mocks.upload.mock.calls[0][1].get('memberId')).toBe('member-a');
});

it('recovers a populated camera input after Android focus returns without change',async()=>{
 vi.useFakeTimers();
 try{
  await openCamera();window.dispatchEvent(new Event('blur'));
  const input=wrapper.get('input[capture]').element as HTMLInputElement;
  Object.defineProperty(input,'files',{configurable:true,value:[photo()]});
  window.dispatchEvent(new Event('focus'));await vi.advanceTimersByTimeAsync(300);await flushPromises();
  expect(mocks.upload).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(3000);expect(mocks.upload).toHaveBeenCalledOnce();
 }finally{vi.useRealTimers();}
});
it('retains the native file input while upload is in flight',async()=>{
 let finish!:(value:unknown)=>void;mocks.upload.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 await openCamera();const input=wrapper.get('input[capture]').element as HTMLInputElement;
 const setter=vi.spyOn(HTMLInputElement.prototype,'value','set');setter.mockClear();
 try{await selectPhoto(photo());expect(setter).not.toHaveBeenCalledWith('');finish({});await flushPromises();expect(setter).toHaveBeenCalledWith('');}finally{setter.mockRestore();}
});
it('reports a missing camera return instead of silently doing nothing',async()=>{
 vi.useFakeTimers();
 try{
  await openCamera();window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(2500);
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('未收到拍摄照片'),6000);
  expect(wrapper.find('.quick-photo-status').exists()).toBe(false);
 }finally{vi.useRealTimers();}
});
it('recovers a photo with no lifecycle events and ignores a delayed native change',async()=>{
 vi.useFakeTimers();
 try{
  await openCamera();
  const input=wrapper.get('input[capture]');
  Object.defineProperty(input.element,'files',{configurable:true,value:[photo()]});
  await vi.advanceTimersByTimeAsync(550);await flushPromises();
  expect(mocks.upload).toHaveBeenCalledOnce();
  await input.trigger('change');await flushPromises();
  expect(mocks.upload).toHaveBeenCalledOnce();
 }finally{vi.useRealTimers();}
});

it.each(['still','fallback'])('Android fnOS preserves shutter pixels with %s support and uploads only on confirmation',async mode=>{
 vi.stubGlobal('ImageCapture',class{async takePhoto(){if(mode==='fallback')throw Error('unsupported');return new Blob(['still'],{type:'image/jpeg'});}});
 const ua=vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android FNAppVer/1.38.5');
 const stop=vi.fn();
 Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>({getVideoTracks:()=>[{}],getTracks:()=>[{stop}]})}});
 const src=vi.spyOn(HTMLVideoElement.prototype,"srcObject","set").mockImplementation(()=>{});
 const url=vi.spyOn(URL,"createObjectURL").mockReturnValue("blob:synthetic");
 const play=vi.spyOn(HTMLVideoElement.prototype,'play').mockImplementation(async function(this:HTMLVideoElement){
   Object.defineProperties(this,{videoWidth:{value:800},videoHeight:{value:600}});
 });
 const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({drawImage:vi.fn()} as unknown as CanvasRenderingContext2D);
 const blob=vi.spyOn(HTMLCanvasElement.prototype,'toBlob').mockImplementation(cb=>cb(new Blob(['pixels'],{type:'image/jpeg'})));
 try{
  await wrapper.get('.quick-add-trigger').trigger('click');
  await wrapper.get('.quick-photo-entry').trigger('click');await flushPromises();
  await wrapper.get('.quick-camera footer button:last-child').trigger('click');
  await flushPromises();
  expect(blob).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledOnce();expect(mocks.upload).not.toHaveBeenCalled();
  expect(wrapper.get('.quick-camera img').exists()).toBe(true);
  await wrapper.get('.quick-camera footer button:last-child').trigger('click');await flushPromises();
  expect(mocks.upload).toHaveBeenCalledOnce();
  expect(await mocks.upload.mock.calls[0][1].get('files').text()).toBe('pixels');
 }finally{vi.unstubAllGlobals();Reflect.deleteProperty(navigator,"mediaDevices");for(const spy of [ua,src,url,play,context,blob])spy.mockRestore();}
});
it('closes the in-page camera on cancel or member switch and discards late streams',async()=>{
 const ua=vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android FNAppVer/1.38.5');
 let finish!:(media:unknown)=>void;
 Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:()=>new Promise(resolve=>{finish=resolve;})}});
 try{
  for(const action of ['cancel','switch']){
   await wrapper.get('.quick-add-trigger').trigger('click');
   await wrapper.get('.quick-photo-entry').trigger('click');
   if(action==='cancel')await wrapper.get('.quick-camera > button').trigger('click');
   else mocks.app.selectedMemberId.value='member-b';
   await flushPromises();
   const stop=vi.fn();finish({getTracks:()=>[{stop}]});await flushPromises();
   expect(stop).toHaveBeenCalledOnce();expect(wrapper.find('.quick-camera').exists()).toBe(false);
   expect(mocks.upload).not.toHaveBeenCalled();
  }
 }finally{Reflect.deleteProperty(navigator,'mediaDevices');ua.mockRestore();}
});

it.each(['success','failure','cancel'])('large camera preview worker handles %s without replacing original',async mode=>{
  const ua=vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android FNAppVer/1.38.5');
  const getUserMedia=vi.fn().mockRejectedValueOnce(new DOMException('','OverconstrainedError'))
    .mockRejectedValueOnce(new DOMException('','NotAllowedError'));
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia}});
  const url=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:synthetic');
  const terminate=vi.fn();
  let task: any;
  vi.stubGlobal('OffscreenCanvas',class {});
  vi.stubGlobal('Worker',class {
    terminate=terminate;
    postMessage(){task=this;}
  });
  try {
    await wrapper.get('.quick-add-trigger').trigger('click');
    await wrapper.get('.quick-photo-entry').trigger('click');
    await flushPromises();
    expect(getUserMedia).toHaveBeenNthCalledWith(2,{audio:false,video:{facingMode:{ideal:'environment'}}});
    const original=new File([new Uint8Array(2*1024*1024)],'original.jpg',{type:'image/jpeg'});
    const input=wrapper.get('.quick-camera input');
    Object.defineProperty(input.element,'files',{value:[original]});
    await input.trigger('change');
    expect(wrapper.get('.quick-camera [role=status]').text()).toContain('准备预览');
    const small=new Blob(['preview'],{type:'image/jpeg'});
    if(mode==='cancel')await wrapper.get('.quick-camera .close').trigger('click');
    if(mode==='failure')task.onerror();
    else task.onmessage({data:small});
    await flushPromises();
    expect(terminate).toHaveBeenCalledOnce();
    if(mode==='cancel'){
      expect(url).not.toHaveBeenCalled();
      expect(mocks.upload).not.toHaveBeenCalled();
      return;
    }
    expect(url).toHaveBeenCalledWith(mode==='failure'?original:small);
    await wrapper.get('.quick-camera .confirm').trigger('click');
    await flushPromises();
    expect(mocks.upload.mock.calls[0][1].get('files').size).toBe(original.size);
  } finally {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator,'mediaDevices');
    ua.mockRestore();
    url.mockRestore();
  }
});

it('previews a measurement through quick capture without creating a report', async()=>{
  await wrapper.get('.quick-add-trigger').trigger('click');
  mocks.classify.mockResolvedValueOnce({classification:'measurement',digest:'fixture',metadata:{},values:{},time:''});
  await wrapper.get('.quick-photo-entry').trigger('click');
  await selectPhoto(photo());
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.classify).toHaveBeenCalledOnce();
  expect(wrapper.get('.measurement-review-body').html()).toContain('<article');
  mocks.app.selectedMemberId.value='other';
  await flushPromises();
  expect(wrapper.find('.measurement-review-body').exists()).toBe(false);
});

it('asks before sending uncertain images to the report pipeline',async()=>{
  mocks.classify.mockResolvedValueOnce({classification:'uncertain',metadata:{},values:{},time:''});
  await openCamera();
  await selectPhoto(photo());
  expect(mocks.upload).not.toHaveBeenCalled();
  await wrapper.get('.measurement-review-body .primary-button').trigger('click');
  await flushPromises();
  expect(mocks.upload.mock.calls[0][0]).toBe('uploads');
});

it('discards late classifications after a member change',async()=>{
  let finish!: (v:unknown)=>void;
  mocks.classify.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await openCamera();
  await selectPhoto(photo());
  mocks.app.selectedMemberId.value='other';
  finish({classification:'report'});
  await flushPromises();
  expect(mocks.upload).not.toHaveBeenCalled();
});
