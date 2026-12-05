import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,vi,afterEach} from 'vitest';
import Dialog from '../src/components/ReportIndicatorViewDialog.vue';
import FormSelect from '../src/components/FormSelect.vue';
const mocks=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../src/utils/api',()=>({request:mocks.request}));
vi.mock('../src/composables/useScrollLock',()=>({useScrollLock:()=>{}}));
const props={memberId:'member',reportId:'report',reportTitle:'Synthetic',reportVersion:3,observations:[{id:'one',itemName:'Synthetic result',resultText:'1',unit:'U/L'}]};
afterEach(()=>mocks.request.mockReset());
it('defaults to all matching history results and creates without changing review status',async()=>{
 mocks.request.mockImplementation(async(path:string)=>path==='indicator-views/history'?[{id:'one',reportId:'report',reportVersion:3,name:'Synthetic',result:'1',unit:'U/L'},{id:'old',reportId:'old-report',reportVersion:1,name:'Synthetic',result:'2',unit:'U/L'}]:[]);
 const wrapper=mount(Dialog,{props,global:{stubs:{teleport:true,RouterLink:true}}});
 try{
 await flushPromises();await wrapper.get('form').trigger('submit');await flushPromises();
 const writes=mocks.request.mock.calls.filter(([path,options])=>path==='indicator-views'&&options?.method==='POST');
 expect(writes).toHaveLength(1);
 expect(writes[0][0]).toBe('indicator-views');
 expect(JSON.parse(writes[0][1].body)).toMatchObject({memberId:'member',rangeMode:'history',results:[{id:'one',reportVersion:3},{id:'old',reportVersion:1}]});
 expect(wrapper.emitted('saved')).toHaveLength(1);
 }finally{wrapper.unmount();}
});
it('previews history and saves only explicitly retained results',async()=>{
 mocks.request.mockImplementation(async(path:string)=>path.includes('history')?[{id:'one',reportId:'report',reportVersion:3,name:'Synthetic',result:'1',unit:'U/L'},{id:'old',reportId:'old-report',reportVersion:1,name:'Synthetic',result:'2',unit:'U/L',date:'2025-01-01'}]:[]);
 const wrapper=mount(Dialog,{props,global:{stubs:{teleport:true,RouterLink:true}}});
 try{
 await flushPromises();
 const range=wrapper.findAllComponents(FormSelect).find(component=>component.props('ariaLabel')==='指标数据范围')!;
 range.vm.$emit('update:modelValue','history');await flushPromises();
 expect(wrapper.findAll('input[type=checkbox]')).toHaveLength(2);
 await wrapper.findAll('input[type=checkbox]')[1].setValue(false);
 await wrapper.get('form').trigger('submit');await flushPromises();
 const call=mocks.request.mock.calls.find(([path])=>path==='indicator-views')!;
 expect(JSON.parse(call[1].body).results).toEqual([{id:'one',reportVersion:3}]);
 }finally{wrapper.unmount();}
});

it('offers optional process association after a successful creation and confirms it separately',async()=>{
 mocks.request.mockImplementation(async(path:string,options?:RequestInit)=>{
 if(path==='indicator-views/history')return [{id:'one',reportId:'report',reportVersion:3,name:'Synthetic',result:'1',unit:'U/L'}];
 if(path==='indicator-views'&&options?.method==='POST')return {id:'view'};
 if(path==='indicator-views/view')return {id:'view',memberId:'member',name:'Saved',version:1,processIds:[],results:[]};
 if(path.startsWith('health-processes?'))return [{id:'process',title:'Synthetic process'}];
 if(path==='health-processes/process')return {id:'process',memberId:'member',editToken:'token'};
 if(path==='indicator-views/link')return {};
 return [];
 });
 const wrapper=mount(Dialog,{props,global:{stubs:{teleport:true,RouterLink:true}}});
 try{
 await flushPromises();await wrapper.get('form').trigger('submit');await flushPromises();
 expect(wrapper.text()).toContain('指标视图已创建');
 expect(wrapper.emitted('close')).toBeUndefined();
 const picker=wrapper.findAllComponents(FormSelect).find(component=>component.props('ariaLabel')==='创建后关联健程')!;
 picker.vm.$emit('update:modelValue','process');await flushPromises();
 await wrapper.findAll('button').find(button=>button.text()==='关联健程')!.trigger('click');await flushPromises();
 expect(wrapper.text()).toContain('已关联到健程');
 const link=mocks.request.mock.calls.find(([path])=>path==='indicator-views/link')!;
 expect(JSON.parse(link[1].body)).toMatchObject({id:'view',processId:'process',expectedVersion:1,expectedProcessToken:'token'});
 }finally{wrapper.unmount();}
});

it('inherits history scope and retains source anchors when appending to an existing view',async()=>{
 mocks.request.mockImplementation(async(path:string)=>{
 if(path.startsWith('indicator-views?'))return [{id:'view',name:'历史视图',version:2,rangeMode:'history',sourceIds:['prior'],processIds:[],results:[{id:'prior',reportVersion:1}]}];
 if(path==='indicator-views/history')return [{id:'one',reportId:'report',reportVersion:3,name:'Synthetic',result:'1',unit:'U/L'},{id:'past',reportId:'past-report',reportVersion:1,name:'Synthetic',result:'2',unit:'U/L'}];
 return {};
 });
 const wrapper=mount(Dialog,{props,global:{stubs:{teleport:true,RouterLink:true}}});
 try{
 await flushPromises();
 wrapper.findAllComponents(FormSelect).find(c=>c.props('ariaLabel')==='保存到指标视图')!.vm.$emit('update:modelValue','view');await flushPromises();
 expect(wrapper.findAll('input[type=checkbox]')).toHaveLength(2);
 expect(wrapper.findAllComponents(FormSelect).find(c=>c.props('ariaLabel')==='指标数据范围')!.props('disabled')).toBe(true);
 await wrapper.get('form').trigger('submit');await flushPromises();
 const body=JSON.parse(mocks.request.mock.calls.find(([path])=>path==='indicator-views')![1].body);
 expect(body).toMatchObject({id:'view',rangeMode:'history',sourceIds:['prior','one']});
 expect(body.results.map((item:{id:string})=>item.id)).toEqual(['prior','one','past']);
 }finally{wrapper.unmount();}
});

it('allows switching back to only the current report',async()=>{
 mocks.request.mockImplementation(async(path:string)=>path==='indicator-views/history'?[{id:'one',reportId:'report',reportVersion:3},{id:'old',reportId:'old-report',reportVersion:1}]:[]);
 const wrapper=mount(Dialog,{props,global:{stubs:{teleport:true,RouterLink:true}}});
 try{
 await flushPromises();
 wrapper.findAllComponents(FormSelect).find(c=>c.props('ariaLabel')==='指标数据范围')!.vm.$emit('update:modelValue','current');await flushPromises();
 expect(wrapper.findAll('input[type=checkbox]')).toHaveLength(1);
 await wrapper.get('form').trigger('submit');await flushPromises();
 const body=JSON.parse(mocks.request.mock.calls.find(([path])=>path==='indicator-views')![1].body);
 expect(body.rangeMode).toBe('current');expect(body.results).toEqual([{id:'one',reportVersion:3}]);
 }finally{wrapper.unmount();}
});
