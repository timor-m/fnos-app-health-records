import {mount,flushPromises} from '@vue/test-utils';
import {ref} from 'vue';
import {it,expect,vi,afterEach} from 'vitest';
const mocks=vi.hoisted(()=>({request:vi.fn()}));
const member=ref('member');
vi.mock('../src/utils/api',()=>({request:mocks.request}));
vi.mock('../src/composables/useAppContext',()=>({useAppContext:()=>({selectedMemberId:member,selectedMember:ref({permission:'manager'})})}));
vi.mock('vue-router',()=>({RouterLink:{props:['to'],template:'<a><slot/></a>'},useRouter:()=>({push:vi.fn()})}));
import IndicatorViews from '../src/components/IndicatorViews.vue';
afterEach(()=>{mocks.request.mockReset();member.value='member';});
it('shows only selected view records and removes stale results when switching members',async()=>{
 mocks.request.mockResolvedValue([{id:'view',memberId:'member',name:'Synthetic',version:1,deletedAt:null,processIds:[],results:[{id:'one',reportId:'report',reportVersion:1,name:'Synthetic result',result:'1',unit:'U/L',status:'available'}]}]);
 const wrapper=mount(IndicatorViews);
 try{
  await flushPromises();
  expect(wrapper.text()).toContain('Synthetic result');
  mocks.request.mockReturnValue(new Promise(()=>{}));
  member.value='second';
  await flushPromises();
  expect(wrapper.text()).not.toContain('Synthetic result');
 }finally{wrapper.unmount();}
});
it('keeps report selections in the save payload and uses a stable receipt for retry',async()=>{
 mocks.request.mockImplementation(async(path:string,init?:RequestInit)=>{
  if(path.startsWith('indicator-views?'))return [];
  if(path.startsWith('reports/'))return {id:'report',memberId:'member',sourceVersion:3,title:'Synthetic',observations:[{id:'one',itemName:'Synthetic result',resultText:'1',unit:'U/L'}]};
  if(path==='indicator-views/history')return [{id:'one',reportVersion:3,name:'Synthetic result',result:'1',unit:'U/L'}];
  if(init?.method==='POST')throw Error('保存中断');
  return [];
 });
 const wrapper=mount(IndicatorViews,{props:{reportId:'report'},global:{stubs:{HealthRecordPicker:true,teleport:true}}});
 try{
  await flushPromises();
  await wrapper.findAll('button').find(b=>b.text()==='新建视图')!.trigger('click');
  await flushPromises();
  await wrapper.get('input[maxlength]').setValue('Selected');
  await wrapper.findAll('button').find(button=>button.text()==='添加指标')!.trigger('click');
  wrapper.findComponent({name:'IndicatorResultPickerDialog'}).vm.$emit('confirm',[{id:'one',reportVersion:3,name:'Synthetic result',result:'1',unit:'U/L'}]);
  await flushPromises();
  await wrapper.get('form').trigger('submit');await flushPromises();
  expect(wrapper.text()).toContain('保存中断');
  await wrapper.get('form').trigger('submit');await flushPromises();
  const calls=mocks.request.mock.calls.filter(([path,init])=>path==='indicator-views'&&init?.method==='POST').map(([,init])=>JSON.parse(init.body));
  expect(calls).toHaveLength(2);
  expect(calls[0]).toMatchObject({memberId:'member',name:'Selected',results:[{id:'one',reportVersion:3}]});
  expect(calls[0].requestKey).toBe(calls[1].requestKey);
 }finally{wrapper.unmount();}
});

it('clears an existing-view preview and draft when navigating between processes',async()=>{
 const view={id:'view',memberId:'member',name:'Synthetic',version:1,deletedAt:null,processIds:[],results:[{id:'one',reportId:'report',reportVersion:1,name:'Selected result',result:'1',unit:'U/L',status:'available'}]};
 mocks.request.mockResolvedValue([view]);
 const wrapper=mount(IndicatorViews,{props:{processId:'first',processToken:'token',linkOnly:true}});
 try{
  await flushPromises();
  const control=wrapper.findComponent({name:'FormSelect'});
  control.vm.$emit('update:modelValue','view');await flushPromises();
  expect(wrapper.get('.view-link-preview').text()).toContain('Selected result');
  await wrapper.setProps({processId:'second',processToken:'next'});
  await flushPromises();
  expect(wrapper.find('.view-link-preview').exists()).toBe(false);
  expect(wrapper.find('form').exists()).toBe(false);
 }finally{wrapper.unmount();}
});

it('shows associated results without a view management section in the process',async()=>{
 mocks.request.mockResolvedValue([{id:'view',memberId:'member',name:'Synthetic linked results',version:1,deletedAt:null,processIds:['process'],results:[{id:'one',reportId:'report',reportVersion:1,name:'Synthetic result',result:'1',unit:'U/L',status:'available'}]}]);
 const wrapper=mount(IndicatorViews,{props:{processId:'process',processToken:'token'}});
 try{
 await flushPromises();
 expect(wrapper.text()).toContain('Synthetic linked results');
 expect(wrapper.text()).not.toContain('Synthetic result');
 expect(wrapper.find('.process-view-record').exists()).toBe(true);
 expect(wrapper.find('h3').exists()).toBe(false);
 expect(wrapper.text()).not.toContain('新建并关联');
 expect(wrapper.text()).not.toContain('回收站');
 expect(wrapper.text()).not.toContain('关联已有视图');
 expect(wrapper.findAll('button').some(button=>button.text()==='取消关联')).toBe(false);
 }finally{wrapper.unmount();}
});

it('manages views as collapsed branches and searches indicator names across them',async()=>{
 mocks.request.mockResolvedValue([{id:'one',memberId:'member',name:'合成视图甲',version:1,deletedAt:null,processIds:[],results:[{id:'a',name:'合成血糖',result:'1',unit:'U/L',status:'available',reportId:'r'}]},{id:'two',memberId:'member',name:'合成视图乙',version:1,deletedAt:null,processIds:[],results:[]}]);
 const wrapper=mount(IndicatorViews,{props:{treeMode:true,trendFilterOnly:true}});
 try{
 await flushPromises();
 expect(wrapper.findAll('.view-tree-heading')).toHaveLength(2);
 expect(wrapper.get('.view-tree-heading').attributes('aria-expanded')).toBe('false');
 await wrapper.get('input[aria-label="搜索指标视图"]').setValue('血糖');
 expect(wrapper.findAll('.view-tree-heading')).toHaveLength(1);
 expect(wrapper.get('.view-tree-heading').attributes('aria-expanded')).toBe('true');
 expect(wrapper.get('.view-tree-children').isVisible()).toBe(true);
 await wrapper.get('input[aria-label="搜索指标视图"]').setValue('');
 expect(wrapper.findAll('.view-tree-heading')).toHaveLength(2);
 expect(wrapper.get('.view-tree-heading').attributes('aria-expanded')).toBe('false');
 }finally{wrapper.unmount();}
});

it('opens editing in a dialog without expanding or inserting a form into the tree',async()=>{
 mocks.request.mockResolvedValue([{id:'view',memberId:'member',name:'合成视图',version:1,deletedAt:null,processIds:[],results:[]}]);
 const wrapper=mount(IndicatorViews,{props:{treeMode:true,trendFilterOnly:true},global:{stubs:{teleport:true}}});
 try{
 await flushPromises();
 await wrapper.get('.view-tree-row>.soft-action-button').trigger('click');await flushPromises();
 expect(wrapper.get('[role="dialog"][aria-label="编辑指标视图"]').find('form').exists()).toBe(true);
 expect(wrapper.get('.view-tree-node').find('form').exists()).toBe(false);
 expect(wrapper.get('.view-tree-heading').attributes('aria-expanded')).toBe('false');
 }finally{wrapper.unmount();}
});

it('collapses multiple source results under their indicator while leaving single results visible',async()=>{
 const result=(id:string,name:string)=>({id,reportId:'report',reportVersion:1,reportTitle:'合成来源报告',name,result:'1',unit:'U/L',recordedAt:'2026-01-01',status:'available'});
 mocks.request.mockResolvedValue([{id:'view',memberId:'member',name:'合成视图',version:1,deletedAt:null,processIds:[],results:[result('a','指标甲'),result('b','指标甲'),result('c','指标乙')]}]);
 const wrapper=mount(IndicatorViews,{props:{treeMode:true},global:{stubs:{teleport:true}}});
 try{
 await flushPromises();await wrapper.get('.view-tree-row>.soft-action-button').trigger('click');await flushPromises();
 const editor=wrapper.get('[aria-label="编辑指标视图"]');
 expect(editor.findAll('details.view-result-group')).toHaveLength(1);
 expect(editor.get('details.view-result-group').attributes('open')).toBeUndefined();
 expect(editor.get('details summary').text()).toContain('2 条结果');
 expect(editor.get('.view-single-indicator').text()).toBe('指标乙');
 expect(editor.findAll('.view-source-link')).toHaveLength(3);
 expect(editor.get('.view-source-link').text()).toBe('合成来源报告');
 }finally{wrapper.unmount();}
});

it('expands newly added indicators in a history view, preserves existing exclusions and retries failed lookups',async()=>{
 const result=(id:string,name:string)=>({id,reportId:'report',reportVersion:1,name,result:'1',unit:'U/L',status:'available'});
 const view={id:'view',memberId:'member',name:'历史视图',version:1,rangeMode:'history',sourceIds:['old'],deletedAt:null,processIds:[],results:[result('old','旧指标')]};
 let attempts=0;
 mocks.request.mockImplementation(async(path:string)=>{
  if(path.startsWith('indicator-views?'))return [view];
  if(path==='indicator-views/history'){if(++attempts===1)throw Error('历史读取失败');return [result('new','新指标'),result('past','新指标')];}
  return {};
 });
 const wrapper=mount(IndicatorViews,{props:{treeMode:true},global:{stubs:{teleport:true,IndicatorResultPickerDialog:true}}});
 try{
 await flushPromises();await wrapper.get('.view-tree-row>.soft-action-button').trigger('click');await flushPromises();
 await wrapper.findAll('button').find(b=>b.text()==='移除')!.trigger('click');
 await wrapper.findAll('button').find(b=>b.text()==='添加指标')!.trigger('click');
 wrapper.findComponent({name:'IndicatorResultPickerDialog'}).vm.$emit('confirm',[result('new','新指标')]);await flushPromises();
 expect(wrapper.text()).toContain('历史读取失败');
 expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined();
 await wrapper.findAll('button').find(b=>b.text()==='重试')!.trigger('click');await flushPromises();
 expect(wrapper.get('details summary').text()).toContain('2 条结果');
 expect(wrapper.get('[aria-label="编辑指标视图"]').text()).not.toContain('旧指标');
 await wrapper.get('form').trigger('submit');await flushPromises();
 const body=JSON.parse(mocks.request.mock.calls.find(([path])=>path==='indicator-views')![1].body);
 expect(body.results.map((item:{id:string})=>item.id)).toEqual(['new','past']);
 expect(body.sourceIds).toEqual(['old','new']);expect(body.rangeMode).toBe('history');
 }finally{wrapper.unmount();}
});
