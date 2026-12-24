import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mount,flushPromises,DOMWrapper} from '@vue/test-utils';
import {defineComponent,h,ref} from 'vue';
import Picker from '../src/components/FeedbackAttachmentPicker.vue';
const mocks=vi.hoisted(()=>({prepare:vi.fn()}));
vi.mock('../src/utils/report-feedback',()=>({reportFeedbackPageLimit:3,prepareReportFeedbackImage:mocks.prepare}));
const Editor=defineComponent({name:'FeedbackImageEditor',props:['file'],emits:['save','cancel'],template:'<div class="test-editor" />'});
let wrapper:ReturnType<typeof mount>;
let files=ref<File[]>([]);
const dom=()=>new DOMWrapper(document.body);
beforeEach(()=>{vi.clearAllMocks();files=ref([]);mocks.prepare.mockImplementation(async()=>new File(['decoded'],'feedback-page-1.png',{type:'image/png'}));vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Blob(['original'],{type:'image/png'}))));});
afterEach(()=>{wrapper?.unmount();vi.unstubAllGlobals();document.body.innerHTML='';});
async function open(autoAttachReport=false){
 wrapper=mount(defineComponent({setup:()=>()=>h(Picker,{autoAttachReport,reportSource:{reportId:'private-report',pages:Array.from({length:4},(_,i)=>({id:`page-${i+1}`,pageNumber:i+1}))},modelValue:files.value,'onUpdate:modelValue':value=>files.value=value})}),{attachTo:document.body,global:{stubs:{FeedbackImageEditor:Editor}}});await flushPromises();await flushPromises();
}
async function chooseReport(){await dom().get('.attachment-add').trigger('click');await dom().findAll('button').find(b=>b.text()==='从当前报告添加')!.trigger('click');}
it('uses the normal attachment list and editor, without an automatic editing step',async()=>{
 await open();expect(fetch).not.toHaveBeenCalled();expect(dom().find('.attachment-report-pages').exists()).toBe(false);
 await chooseReport();await dom().get('[aria-label="添加第 1 页"]').trigger('click');await flushPromises();
 expect(fetch).toHaveBeenCalledOnce();expect(await files.value[0].text()).toBe('decoded');
 expect(dom().findAll('.attachment-grid').at(0)!.findAll('.attachment-tile')).toHaveLength(1);
 expect(wrapper.findComponent(Editor).exists()).toBe(false);
 await dom().get('.attachment-edit').trigger('click');await flushPromises();
 expect(wrapper.findComponent(Editor).attributes('solid-mask')).toBeUndefined();
 wrapper.findComponent(Editor).vm.$emit('save',new File(['edited'],'edited.png',{type:'image/png'}));await flushPromises();
 expect(await files.value[0].text()).toBe('edited');
});
it('keeps the three-attachment limit and supports retrying a failed page',async()=>{
 await open();await chooseReport();vi.mocked(fetch).mockRejectedValueOnce(new Error('synthetic failure'));
 await dom().get('[aria-label="添加第 1 页"]').trigger('click');await flushPromises();expect(dom().get('[role=alert]').text()).toBe('synthetic failure');
 for(let i=1;i<=4;i++){if(!dom().find('.attachment-report-pages').exists())await chooseReport();await dom().get(`[aria-label="添加第 ${i} 页"]`).trigger('click');await flushPromises();}
 expect(files.value).toHaveLength(3);expect(dom().get('[role=alert]').text()).toContain('最多添加 3 个');
});
it('allows adding a removed report page again after editing',async()=>{
 await open();await chooseReport();await dom().get('[aria-label="添加第 1 页"]').trigger('click');await flushPromises();
 await dom().get('.attachment-edit').trigger('click');await flushPromises();wrapper.findComponent(Editor).vm.$emit('save',new File(['changed'],'safe.png',{type:'image/png'}));await flushPromises();
 await dom().get('.attachment-remove').trigger('click');await flushPromises();expect(files.value).toHaveLength(0);
 await chooseReport();
 expect(dom().get('[aria-label="添加第 1 页"]').attributes('disabled')).toBeUndefined();
});
it('aborts reads on disposal and ignores late results',async()=>{
 await open();await chooseReport();let finish!:(value:Response)=>void;vi.mocked(fetch).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 await dom().get('[aria-label="添加第 1 页"]').trigger('click');const signal=vi.mocked(fetch).mock.calls[0][1]!.signal!;
 wrapper.unmount();expect(signal.aborted).toBe(true);finish(new Response(new Blob(['late'],{type:'image/png'})));await flushPromises();expect(files.value).toHaveLength(0);
});
it('automatically prepares the first three pages without uploading or opening the editor',async()=>{
 await open(true);
 expect(files.value).toHaveLength(3);expect(fetch).toHaveBeenCalledTimes(3);
 expect(vi.mocked(fetch).mock.calls.every(([input,init])=>String(input).endsWith('/preview')&&!init?.method)).toBe(true);
 expect(wrapper.findComponent(Editor).exists()).toBe(false);
 expect(dom().get('[role=status]').text()).toContain('报告共 4 页');
 expect(wrapper.findComponent(Picker).emitted('busy')!.at(-1)).toEqual([false]);
});
it('retains prepared pages and explicitly reports a failed automatic attachment',async()=>{
 vi.mocked(fetch).mockResolvedValueOnce(new Response(new Blob(['image'],{type:'image/png'}))).mockRejectedValueOnce(new Error('synthetic failure'));
 await open(true);
 expect(files.value).toHaveLength(2);expect(fetch).toHaveBeenCalledTimes(3);
 expect(dom().get('[role=alert]').text()).toContain('第 2 页未能自动附带');
});
it('stops the automatic sequence when feedback is closed during preparation',async()=>{
 let finish!:(value:Response)=>void;
 vi.mocked(fetch).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 await open(true);
 const signal=vi.mocked(fetch).mock.calls[0][1]!.signal!;
 wrapper.unmount();expect(signal.aborted).toBe(true);
 finish(new Response(new Blob(['late'],{type:'image/png'})));await flushPromises();
 expect(fetch).toHaveBeenCalledOnce();expect(files.value).toHaveLength(0);
});
it('prepares Android pages directly from local preview URLs before submission',async()=>{
 const ua=vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android FNAppVer/1.0');
 try{
  await open(true);
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.prepare).toHaveBeenCalledWith(expect.stringContaining('/pages/page-1/preview'),1,0);
  expect(files.value).toHaveLength(3);
 }finally{ua.mockRestore();}
});
