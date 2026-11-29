import {beforeEach,it,expect,vi} from 'vitest';
import {mount,flushPromises} from '@vue/test-utils';
import FormSelect from '../src/components/FormSelect.vue';
import ObservationReferenceRules from '../src/components/ObservationReferenceRules.vue';
import {parseReferenceRules} from '../../shared/reference-rule-parser';
const {request}=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../src/utils/api',()=>({request}));
const props=()=>({reportId:'r',observationId:'o',sourceVersion:3,referenceText:'0-10',unit:'U/L',canManage:true,
 assessment:{rules:parseReferenceRules({text:'0-10',unit:'U/L',verified:false}),context:{facts:{}},selection:{status:'needs_review' as const,ruleId:null},computed:'unresolved' as const,reviewStatus:'unconfirmed' as const,confirmedBy:null,confirmedAt:null,revision:null,fingerprint:'source'}});
beforeEach(()=>{request.mockReset();});
it('shows candidates and submits a per-observation confirmation with concurrency guards',async()=>{
 request.mockResolvedValue({});const w=mount(ObservationReferenceRules,{props:props()});
 try{
  await w.get('button').trigger('click');await w.get('input[type=radio]').setValue(true);
  const confirm=w.findAll('button').find(b=>b.text()==='确认本次范围')!;await confirm.trigger('click');await flushPromises();
  expect(request).toHaveBeenCalledWith('reports/r/observations/o/reference',expect.objectContaining({method:'PUT'}));
  const body=JSON.parse(request.mock.calls[0][1].body);expect(body.expectedSourceVersion).toBe(3);expect(body.expectedFingerprint).toBe('source');expect(body.expectedReferenceRevision).toBe(null);expect(body.ruleId).toBe('reference-1');
  expect(w.emitted('updated')).toHaveLength(1);
 }finally{w.unmount();}
});
it('retains selection and displays a conflict without emitting success',async()=>{
 let reject!:(reason:Error)=>void;request.mockReturnValue(new Promise((_resolve,no)=>{reject=no}));const w=mount(ObservationReferenceRules,{props:props()});
 try{await w.get('button').trigger('click');await w.get('input[type=radio]').setValue(true);await w.findAll('button').find(b=>b.text()==='确认本次范围')!.trigger('click');reject(new Error('报告已更新'));await flushPromises();expect(w.text()).toContain('报告已更新');expect((w.get('input[type=radio]').element as HTMLInputElement).checked).toBe(true);expect(w.emitted('updated')).toBeUndefined();}finally{w.unmount();}
});
it('viewer can inspect rules without editing controls',()=>{
 const w=mount(ObservationReferenceRules,{props:{...props(),canManage:false}});
 try{expect(w.text()).toContain('参考范围待核对');expect(w.text()).not.toContain('系统计算：无法判断');expect(w.findAll('button')).toHaveLength(0);}finally{w.unmount();}
});
it('reopens a manually revised reference instead of silently replacing it with the original text',async()=>{
 const p=props();const assessment={...p.assessment,rules:parseReferenceRules({text:'0-20',unit:'U/L',verified:true}),selection:{status:'selected' as const,ruleId:'reference-1'},computed:'normal' as const,reviewStatus:'confirmed' as const,reviewText:'0-20',history:[{action:'confirm' as const,at:'2026-01-01T00:00:00Z',by:'synthetic',ruleText:'0-20'}]};
 request.mockResolvedValue({});const w=mount(ObservationReferenceRules,{props:{...p,assessment}});
 try{expect(w.text()).toContain('确认历史');await w.get('button').trigger('click');expect(w.get('textarea').element.value).toBe('0-20');await w.findAll('button').find(b=>b.text()==='确认本次范围')!.trigger('click');await flushPromises();expect(JSON.parse(request.mock.calls[0][1].body).referenceText).toBe('0-20');}finally{w.unmount();}
});

it('keeps a draft when a sibling save updates report props and blocks stale submission',async()=>{
 const p=props();const w=mount(ObservationReferenceRules,{props:p});
 try{await w.get('button').trigger('click');await w.get('input[type=radio]').setValue(true);await w.setProps({sourceVersion:4,assessment:{...p.assessment,revision:'new-revision'}});expect((w.get('input[type=radio]').element as HTMLInputElement).checked).toBe(true);expect(w.text()).toContain('已保留当前草稿');expect(w.findAll('button').find(b=>b.text()==='确认本次范围')!.attributes('disabled')).toBeDefined();expect(request).not.toHaveBeenCalled();}finally{w.unmount();}
});


it('generates only report-defined condition controls and submits their values',async()=>{
 const referenceText='采样状态=静息：0-10；采样状态=活动：0-20';const p=props();
 const w=mount(ObservationReferenceRules,{props:{...p,referenceText,assessment:{...p.assessment,rules:parseReferenceRules({text:referenceText,unit:'U/L',verified:true})}}});request.mockResolvedValue({});
 try{
  expect(w.get('.reference-rule-source').attributes('open')).toBeUndefined();
  expect(w.get('.reference-rule-list').text()).not.toContain(referenceText);
  await w.get('button').trigger('click');
  expect(w.findAllComponents(FormSelect)).toHaveLength(1);
  const field=w.getComponent(FormSelect);expect(field.props('ariaLabel')).toBe('本次采样状态');
  expect(field.props('options')).toEqual([{value:'',label:'未确认'},{value:'静息',label:'静息'},{value:'活动',label:'活动'}]);
  expect(w.text()).not.toContain('本次绝经状态');expect(w.text()).not.toContain('本次妊娠状态');
  field.vm.$emit('update:modelValue','静息');await w.get('input[type=radio]').setValue(true);
  await w.findAll('button').find(b=>b.text()==='确认本次范围')!.trigger('click');await flushPromises();
  expect(JSON.parse(request.mock.calls[0][1].body).facts).toEqual({'report:采样状态':'静息'});
 }finally{w.unmount();}
});
it('does not invent condition fields for an unconditional range',async()=>{
 const w=mount(ObservationReferenceRules,{props:props()});try{await w.get('button').trigger('click');expect(w.findAllComponents(FormSelect)).toHaveLength(0);}finally{w.unmount();}
});

it('keeps an editable draft after refreshing an unchanged assessment', async () => {
 const p = props();
 const w = mount(ObservationReferenceRules, {props:p});
 try {
  await w.get('button').trigger('click');
  await w.get('input[type=radio]').setValue(true);
  await w.setProps({assessment: {...p.assessment}});
  const confirm = w.findAll('button').find(button => button.text() === '确认本次范围')!;
  expect(confirm.element.disabled).toBe(false);
  await confirm.trigger('click');
  expect(request).toHaveBeenCalledOnce();
 } finally { w.unmount(); }
});

it('summarizes the applied range with multiple rules collapsed', () => {
 const p = props();
 const rules = parseReferenceRules({text:'采样状态=静息：0-10；采样状态=活动：0-20',unit:p.unit,verified:true});
 const w = mount(ObservationReferenceRules, {props:{...p,assessment:{...p.assessment,rules,selection:{status:'selected',ruleId:rules[1].id}}}});
 try {
  expect(w.get('details').element.open).toBe(false);
  expect(w.get('summary').text()).toContain('0–20 U/L');
  expect(w.get('summary').text()).not.toContain('0–10');
 } finally { w.unmount(); }
});
