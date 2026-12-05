import {mount,flushPromises} from '@vue/test-utils';
import {ref} from 'vue';
import {it,expect,vi,afterEach} from 'vitest';
import Summary from '../src/components/ProcessExportVisitSummary.vue';
import {prepareProcessPrintDocument} from '../src/utils/process-export-print';
import type {ProcessExport} from '../../shared/health-process-export';
const mocks=vi.hoisted(()=>({request:vi.fn(),copy:vi.fn()}));
const member=ref('member'),selected=ref({permission:'manager'});
vi.mock('../src/utils/api',()=>({request:mocks.request}));
vi.mock('../src/utils/clipboard',()=>({copyTextToClipboard:mocks.copy}));
vi.mock('../src/composables/useAppContext',()=>({useAppContext:()=>({selectedMemberId:member,selectedMember:selected})}));
vi.mock('vue-router',()=>({useRoute:()=>({fullPath:'/health-processes/process/export'}),RouterLink:{props:['to'],template:'<a><slot/></a>'}}));
const data=():ProcessExport=>({member:{displayName:'合成成员',sex:'female',birthDate:'2000-01-02',bloodTypeAbo:'A',bloodTypeRh:'negative'},processId:'process',memberId:'member',title:'合成健程',generatedAt:'2026-01-01',fingerprint:'one',sources:[],results:[],reports:[],records:[],warnings:[],trends:[],summary:null,context:{processId:'process',memberId:'member',version:'context-v1',concern:'合成诉求',allergies:'未确认',history:'',medications:''},details:[{key:'prescription:r',category:'medication',ref:{kind:'report',id:'r'},title:'合成处方',fields:[],entries:[{id:'one',date:'2026-01-02',title:'合成药品',fields:[{label:'计划剂量',value:'1 片'}]}],temperature:[]}]});
const button=(wrapper:ReturnType<typeof mount>,text:string)=>wrapper.findAll('button').find(item=>item.text()===text)!;
afterEach(()=>{mocks.request.mockReset();mocks.copy.mockReset();member.value='member';selected.value={permission:'manager'};});
it('copies a scoped summary with explicit prescription provenance and removes controls from printing',async()=>{
 mocks.copy.mockResolvedValue(true);const wrapper=mount(Summary,{props:{data:data(),range:'2026-01-02 ～ 2026-01-02'}});
 try{await button(wrapper,'复制摘要').trigger('click');await flushPromises();expect(mocks.copy.mock.calls[0][0]).toContain('成员：合成成员');expect(mocks.copy.mock.calls[0][0]).toContain('性别：女');expect(mocks.copy.mock.calls[0][0]).toContain('出生日期：2000-01-02');expect(mocks.copy.mock.calls[0][0]).toContain('资料范围：2026-01-02 ～ 2026-01-02');expect(mocks.copy.mock.calls[0][0]).toContain('处方方案，不代表实际使用');expect(wrapper.text()).toContain('摘要已复制');
 const output=document.implementation.createHTMLDocument();prepareProcessPrintDocument(wrapper.element as HTMLElement,output);expect(output.body.textContent).toContain('合成诉求');expect(output.querySelector('.visit-summary-actions')).toBeNull();expect(output.querySelector('.visit-background-edit')).toBeNull();
 }finally{wrapper.unmount();}
});
it('edits only the visit concern and preserves the draft and request receipt after a failed save',async()=>{
 mocks.request.mockRejectedValueOnce(Error('保存失败')).mockResolvedValue({});const wrapper=mount(Summary,{props:{data:data(),range:'全部'}});
 try{await button(wrapper,'编辑诉求').trigger('click');await wrapper.get('textarea').setValue('修改后的合成诉求');await wrapper.get('form').trigger('submit');await flushPromises();expect(wrapper.text()).toContain('保存失败');expect(wrapper.get('textarea').element).toHaveProperty('value','修改后的合成诉求');
 await wrapper.get('form').trigger('submit');await flushPromises();const calls=mocks.request.mock.calls.map(([,options])=>JSON.parse(options.body));expect(calls[0]).toMatchObject({memberId:'member',version:'context-v1',concern:'修改后的合成诉求'});expect(calls[0]).not.toHaveProperty('allergies');expect(calls[0].requestKey).toBe(calls[1].requestKey);expect(wrapper.emitted('updated')).toHaveLength(1);expect(wrapper.find('form').exists()).toBe(false);
 }finally{wrapper.unmount();}
});
it('allows viewers to copy, prevents editing and hides old member data immediately on a switch',async()=>{
 selected.value={permission:'viewer'};const wrapper=mount(Summary,{props:{data:data(),range:'全部'}});
 try{expect(wrapper.find('.visit-context-edit').exists()).toBe(false);expect(button(wrapper,'复制摘要').exists()).toBe(true);member.value='other';await flushPromises();expect(wrapper.text()).not.toContain('合成诉求');}finally{wrapper.unmount();}
});

it('separates generated subsection labels from their content in preview and print without changing copied facts',async()=>{
 const value=data();value.details![0].entries[0].fields.push({label:'备注',value:'合成内容：保留冒号'});mocks.copy.mockResolvedValue(true);
 const wrapper=mount(Summary,{props:{data:value,range:'全部'}});try{
 expect(wrapper.get('.visit-summary-item dt').text()).toBe('用药记录');expect(wrapper.get('.visit-summary-item dd').text()).toContain('合成内容：保留冒号');expect(wrapper.get('.visit-summary-item dd').text()).not.toMatch(/^用药记录：/);
 await button(wrapper,'复制摘要').trigger('click');await flushPromises();expect(mocks.copy.mock.calls[0][0]).toContain('用药记录：');expect(mocks.copy.mock.calls[0][0]).toContain('合成内容：保留冒号');
 const output=document.implementation.createHTMLDocument();prepareProcessPrintDocument(wrapper.element as HTMLElement,output);expect(output.querySelector('.visit-summary-item dt')!.textContent).toBe('用药记录');expect(output.querySelector('.visit-summary-item dd')!.textContent).toContain('合成内容：保留冒号');
 }finally{wrapper.unmount();}
});
