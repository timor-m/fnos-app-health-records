import { mount,flushPromises } from '@vue/test-utils';
import { defineComponent,h } from 'vue';
import { afterEach,expect,it,vi } from 'vitest';
import { useCameraPicker } from '../src/composables/useCameraPicker';
const mocks=vi.hoisted(()=>({toast:vi.fn()}));
vi.mock('../src/composables/useToast',()=>({useToast:()=>({show:mocks.toast})}));
afterEach(()=>vi.restoreAllMocks());
function harness(){const accept=vi.fn();const wrapper=mount(defineComponent({setup(){const picker=useCameraPicker(()=>'synthetic-context',accept);return()=>h('input',{capture:'environment',type:'file',onChange:(event:Event)=>void picker.pick(event)});}}));return {wrapper,accept};}
it('copies camera bytes before resetting the native input and staging them for upload',async()=>{
 const {wrapper,accept}=harness();try{
  const original=new File(['synthetic-pixels'],'camera.jpg',{type:'image/jpeg'});
  Object.defineProperty(wrapper.element,'files',{configurable:true,value:[original]});
  await wrapper.trigger('change');await new Promise(r=>setTimeout(r,30));await flushPromises();
  expect(accept).toHaveBeenCalledOnce();const copied=accept.mock.calls[0][0][0];expect(copied).not.toBe(original);expect(copied.size).toBe(original.size);expect(copied.type).toBe('image/jpeg');
 }finally{wrapper.unmount();}
});
it('shows a toast on native-file read failure instead of staging a broken photo',async()=>{
 const {wrapper,accept}=harness();try{
  vi.spyOn(FileReader.prototype,'readAsArrayBuffer').mockImplementation(()=>{throw Error('synthetic-read-error');});
  Object.defineProperty(wrapper.element,'files',{configurable:true,value:[new File(['pixels'],'camera.jpg',{type:'image/jpeg'})]});
  await wrapper.trigger('change');await flushPromises();expect(accept).not.toHaveBeenCalled();expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('照片读取失败'),6000);
 }finally{wrapper.unmount();}
});
