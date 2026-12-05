import {mount,flushPromises} from '@vue/test-utils';
import {it,expect,vi} from 'vitest';
import Picker from '../src/components/IndicatorResultPickerDialog.vue';
const api=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../src/utils/api',()=>({request:api.request}));
vi.mock('../src/composables/useScrollLock',()=>({useScrollLock:()=>{}}));
it('returns selected results to the draft and never saves the view itself',async()=>{
 api.request.mockResolvedValue({id:'r',memberId:'member',sourceVersion:3,title:'Synthetic',observations:[{id:'existing',itemName:'已有指标',resultText:'1',unit:'U/L'},{id:'new',itemName:'新增指标',resultText:'2',unit:'U/L'}]});
 const wrapper=mount(Picker,{props:{memberId:'member',initialReportId:'r',existingIds:['existing']},global:{stubs:{teleport:true,HealthRecordPicker:true}}});
 try{
 await flushPromises();
 const boxes=wrapper.findAll('input[type=checkbox]');
 expect(boxes[0].attributes('disabled')).toBeDefined();
 await boxes[1].setValue(true);
 await wrapper.findAll('button').find(button=>button.text()==='添加到编辑中')!.trigger('click');
 expect(wrapper.emitted('confirm')).toEqual([[ [{reportId:'r',reportTitle:'Synthetic',id:'new',reportVersion:3,name:'新增指标',result:'2',unit:'U/L'}] ]]);
 expect(api.request.mock.calls.every(([path])=>path.startsWith('reports/'))).toBe(true);
 }finally{wrapper.unmount();}
});
