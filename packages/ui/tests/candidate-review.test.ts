import {mount,flushPromises} from '@vue/test-utils';
import {expect,it,vi,beforeEach} from 'vitest';
import {useToast} from '../src/composables/useToast';
import ReportCandidateReview from '../src/components/ReportCandidateReview.vue';
const mock=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../src/utils/api',()=>({request:(...args:unknown[])=>mock.request(...args),apiUrl:(path:string)=>path}));
vi.mock('../src/composables/useScrollLock',()=>({useScrollLock:()=>{}}));
const item={id:'synthetic',pageId:null,pageNumber:1,text:'Synthetic source',kind:'scalar',reason:'需对照原件',resolution:null};
beforeEach(()=>mock.request.mockReset());
it('opens the source queue and persists a reversible decision with an updated remaining count',async()=>{
 let resolution:string|null=null;
 mock.request.mockImplementation(async(_path:string,init?:{body?:string})=>{if(init?.body){resolution=JSON.parse(init.body).action==='undo'?null:'not_indicator';return {saved:true};}return {version:1,items:[{...item,resolution}],pending:resolution?0:1,unavailable:0};});
 const page=mount(ReportCandidateReview,{props:{jobId:'job',reportId:'report',open:true,revision:0,canManage:true,observations:[]},global:{stubs:{Teleport:true}}});
 try{await flushPromises();expect(page.text()).toContain('Synthetic source');await page.findAll('button').find(b=>b.text()==='无需补充')!.trigger('click');await page.findAll('button').find(b=>b.text()==='确认')!.trigger('click');await flushPromises();expect(page.emitted('pending')?.at(-1)).toEqual([0]);expect(page.text()).toContain('本轮核对已完成');useToast().invokeAction();await flushPromises();expect(page.emitted('pending')?.at(-1)).toEqual([1]);}finally{page.unmount();}
});
it('leaves a failed decision unresolved and offers a retryable error',async()=>{
 mock.request.mockImplementation(async(_path:string,init?:unknown)=>{if(init)throw Error('保存失败');return {version:1,items:[item],pending:1,unavailable:0};});
 const page=mount(ReportCandidateReview,{props:{jobId:'job',reportId:'report',open:true,revision:0,canManage:true,observations:[]},global:{stubs:{Teleport:true}}});
 try{await flushPromises();await page.findAll('button').find(b=>b.text()==='无需补充')!.trigger('click');await page.findAll('button').find(b=>b.text()==='确认')!.trigger('click');await flushPromises();expect(page.get('[role="alert"]').text()).toContain('保存失败');expect(page.emitted('pending')?.at(-1)).toEqual([1]);}finally{page.unmount();}
});
it('shows one candidate at a time and advances after confirmation without resolving skipped items',async()=>{
 const resolved=new Set<string>();
 mock.request.mockImplementation(async(path:string,init?:{body?:string})=>{if(init?.body){resolved.add(path.includes('/second')?'second':'synthetic');return {saved:true};}return {version:1,items:[item,{...item,id:'second',text:'Second source'}].map(value=>({...value,resolution:resolved.has(value.id)?'not_indicator':null})),pending:2-resolved.size,unavailable:0};});
 const page=mount(ReportCandidateReview,{props:{jobId:'job',reportId:'report',open:true,revision:0,canManage:true,observations:[]},global:{stubs:{Teleport:true}}});
 try{
  await flushPromises();expect(page.text()).toContain('待核对 1 / 2');expect(page.text()).toContain('Synthetic source');expect(page.text()).not.toContain('Second source');
  await page.findAll('button').find(b=>b.text()==='稍后处理')!.trigger('click');expect(page.text()).toContain('Second source');expect(resolved.size).toBe(0);
  await page.findAll('button').find(b=>b.text()==='无需补充')!.trigger('click');await page.findAll('button').find(b=>b.text()==='确认')!.trigger('click');await flushPromises();
  expect(page.text()).toContain('Synthetic source');expect(page.text()).not.toContain('Second source');expect(page.emitted('pending')?.at(-1)).toEqual([1]);expect(useToast().message.value).toBe('已处理，还有 1 项待核对');
 }finally{page.unmount();}
});
it('only expands the existing-indicator picker after choosing a branch',async()=>{
 mock.request.mockResolvedValue({version:1,items:[item],pending:1,unavailable:0});
 const page=mount(ReportCandidateReview,{props:{jobId:'job',reportId:'report',open:true,revision:0,canManage:true,observations:[{id:'observation',itemName:'Synthetic indicator'}]},global:{stubs:{Teleport:true}}});
 try{await flushPromises();expect(page.find('[aria-label="搜索已有指标"]').exists()).toBe(false);await page.findAll('button').find(b=>b.text()==='已有结果')!.trigger('click');expect(page.find('[aria-label="搜索已有指标"]').exists()).toBe(true);expect(page.findAll('button').find(b=>b.text()==='确认关联')!.attributes('disabled')).toBeDefined();page.findComponent({name:'FormSelect'}).vm.$emit('update:modelValue','observation');await flushPromises();expect(page.findAll('button').find(b=>b.text()==='确认关联')!.attributes('disabled')).toBeUndefined();await page.get('[aria-label=搜索已有指标]').setValue('Other');expect(page.findAll('button').find(b=>b.text()==='确认关联')!.attributes('disabled')).toBeDefined();await page.findAll('button').find(b=>b.text()==='补充指标')!.trigger('click');expect(page.find('[aria-label="搜索已有指标"]').exists()).toBe(false);}finally{page.unmount();}
});

it('does not ask users to resolve an unidentified historical item',async()=>{
 mock.request.mockResolvedValue({version:1,items:[{...item,text:null,referenceText:null}],pending:1,unavailable:0});
 const page=mount(ReportCandidateReview,{props:{jobId:'job',reportId:'report',open:true,revision:0,canManage:true,observations:[]},global:{stubs:{Teleport:true}}});
 try{await flushPromises();expect(page.text()).toContain('没有保留具体原文');expect(page.find('.candidate-review-choices').exists()).toBe(false);await page.findAll('button').find(b=>b.text()==='反馈此问题')!.trigger('click');expect(page.emitted('feedback')?.[0][0]).toMatchObject({id:'synthetic'});}finally{page.unmount();}
});
it('shows a clearly labelled reference when historical text cannot be verified',async()=>{
 mock.request.mockResolvedValue({version:1,items:[{...item,text:null,referenceText:'Synthetic reference row',sourceVerified:false}],pending:1,unavailable:0});
 const page=mount(ReportCandidateReview,{props:{jobId:'job',reportId:'report',open:true,revision:0,canManage:true,observations:[]},global:{stubs:{Teleport:true}}});
 try{await flushPromises();expect(page.text()).toContain('Synthetic reference row');expect(page.text()).toContain('当前原文参考');expect(page.text()).toContain('这项是否已保存在本报告中');}finally{page.unmount();}
});

it('pairs only a unique same-page proposal, previews edits and confirms selected decisions explicitly',async()=>{
 const proposal={itemName:'合成甲',resultText:'3',unit:'U'};
 const row={...item,pageId:'p',text:null,proposal,visionCandidate:'合成甲 3 U'};
 mock.request.mockImplementation(async(_path:string,init?:unknown)=>init?{saved:true}:{version:1,items:[row],pending:1,unavailable:0});
 const page=mount(ReportCandidateReview,{props:{jobId:'job',reportId:'report',open:true,revision:0,canManage:true,
  observations:[{id:'old',itemName:'合成甲',resultText:'2',unit:'U',evidence:{pageId:'p'}}]},global:{stubs:{Teleport:true,ImageViewer:true}}});
 try{
  await flushPromises();
  expect(page.text()).toContain('合成甲 2 U');
  expect(page.text()).toContain('合成甲 3 U');
  const click=(text:string)=>page.findAll('button').find(b=>b.text().includes(text))!.trigger('click');
  await click('采纳并校对');
  expect(page.emitted('manual')?.[0][0]).toMatchObject({targetId:'old',proposal});
  await page.get('input[type="checkbox"]').setValue(true);
  await click('批量核对');
  expect(mock.request).toHaveBeenCalledTimes(1);
  await click('确认保留现有内容');
  await flushPromises();
  expect(JSON.parse(mock.request.mock.calls[1][1].body)).toMatchObject({action:'existing',observationId:'old',expectedVersion:1});
 }finally{page.unmount();}
});
