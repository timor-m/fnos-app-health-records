import {mount,flushPromises} from '@vue/test-utils';
import {ref} from 'vue';
import {it,expect,vi,afterEach} from 'vitest';
import Page from '../src/pages/HealthProcessExportPage.vue';
const mocks=vi.hoisted(()=>({request:vi.fn()}));
const member=ref('member'),dataVersion=ref(0);
vi.mock('../src/utils/api',()=>({request:mocks.request}));
vi.mock('../src/composables/useAppContext',()=>({useAppContext:()=>({selectedMemberId:member,dataVersion})}));
vi.mock('vue-router',()=>({useRoute:()=>({params:{id:'process'}}),RouterLink:{props:['to'],template:'<a :href="to"><slot/></a>'}}));
const sample=()=>({member:{displayName:'合成成员',sex:'female',birthDate:'2000-01-02',bloodTypeAbo:'A',bloodTypeRh:'negative'},memberId:'member',processId:'process',title:'合成健程',generatedAt:'2026-01-01T00:00:00Z',fingerprint:'one',summary:null,context:{concern:'合成诉求',allergies:'',history:'',medications:''},sources:[{key:'report:r',kind:'report',id:'r',title:'合成报告'}],results:[{id:'one',reportId:'r',reportTitle:'合成报告',name:'合成指标',result:'1',unit:'U/L',date:null,review:'unreviewed',context:'',group:'合成分组',sourceKeys:['report:r']}],reports:[],records:[],warnings:['时间待确认'],trends:[{key:'series',name:'合成指标',unit:'U/L',points:[{id:'one',reportId:'r',date:'2026-01-01',result:'1',value:1}]}]});
const render=()=>mount(Page,{global:{stubs:{SubPageHeader:{template:'<header><slot/></header>'}}}});
afterEach(()=>{vi.restoreAllMocks();mocks.request.mockReset();member.value='member';dataVersion.value=0;});
it('uses one result set in both modes, exposes source links and requires regeneration after scope changes',async()=>{
 mocks.request.mockResolvedValue(sample());const wrapper=render();
 try{
 await flushPromises();expect(wrapper.text()).toContain('合成诉求');expect(wrapper.text()).toContain('时间待确认');
 expect(wrapper.find('.export-charts svg[role="img"]').exists()).toBe(false);expect(wrapper.get('.export-other-results').text()).toContain('合成指标');
 expect(wrapper.get('table a').attributes('href')).toBe('/events/detail/report/r');
 await wrapper.findAll('button').find(button=>button.text()==='家庭版')!.trigger('click');
 expect(wrapper.get('.export-other-results').text()).toContain('合成指标');expect(mocks.request).toHaveBeenCalledTimes(1);
 await wrapper.get('input[type="checkbox"]').setValue(false);
 expect(wrapper.find('.export-document').exists()).toBe(false);expect(wrapper.text()).toContain('请更新预览');
 await wrapper.findAll('button').find(button=>button.text()==='更新预览')!.trigger('click');await flushPromises();
 const query=new URLSearchParams(mocks.request.mock.calls[1][0].split('?')[1]);expect(JSON.parse(query.get('excluded')!)).toEqual(['report:r']);
 }finally{wrapper.unmount();}
});
it('clears old member content and ignores a late response',async()=>{
 let resolve!:(value:unknown)=>void;mocks.request.mockImplementationOnce(()=>new Promise(done=>resolve=done)).mockResolvedValue({...sample(),memberId:'other',title:'新成员资料'});
 const wrapper=render();try{
 await flushPromises();member.value='other';await flushPromises();expect(wrapper.text()).toContain('新成员资料');
 resolve(sample());await flushPromises();expect(wrapper.text()).not.toContain('合成健程');
 }finally{wrapper.unmount();}
});
it('clears the document on failure and supports retry',async()=>{
 mocks.request.mockResolvedValueOnce(sample()).mockRejectedValueOnce(Error('读取失败')).mockResolvedValue(sample());const wrapper=render();
 try{await flushPromises();await wrapper.findAll('button').find(button=>button.text()==='更新预览')!.trigger('click');await flushPromises();expect(wrapper.find('.export-document').exists()).toBe(false);expect(wrapper.get('[role="alert"]').text()).toContain('读取失败');await wrapper.get('[role="alert"] button').trigger('click');await flushPromises();expect(wrapper.find('.export-document').exists()).toBe(true);}finally{wrapper.unmount();}
});

it('prints the confirmed snapshot and disables export for unconfirmed scope changes',async()=>{
 mocks.request.mockResolvedValue(sample());const output=document.implementation.createHTMLDocument();
 const popup={document:output,addEventListener:vi.fn(),focus:vi.fn(),print:vi.fn(),close:vi.fn()};vi.spyOn(window,'open').mockReturnValue(popup as unknown as Window);
 const wrapper=render();try{
 expect(wrapper.findAll('button').find(button=>button.text()==='打印／保存 PDF')!.attributes('disabled')).toBeDefined();
 await flushPromises();await wrapper.findAll('button').find(button=>button.text()==='打印／保存 PDF')!.trigger('click');await flushPromises();
 expect(popup.print).toHaveBeenCalledTimes(1);expect(output.title).toBe('健康档案-合成成员-合成健程-2026-01-01');expect(output.querySelector('a')!.getAttribute('href')).toBe('#source-1');expect(output.getElementById('source-1')).not.toBeNull();
 await wrapper.get('input[type="checkbox"]').setValue(false);
 expect(wrapper.findAll('button').find(button=>button.text()==='打印／保存 PDF')!.attributes('disabled')).toBeDefined();
 }finally{wrapper.unmount();}
});
it('shows a recoverable error when the browser blocks the print window',async()=>{
 mocks.request.mockResolvedValue(sample());vi.spyOn(window,'open').mockReturnValue(null);const wrapper=render();
 try{await flushPromises();await wrapper.findAll('button').find(button=>button.text()==='打印／保存 PDF')!.trigger('click');await flushPromises();expect(wrapper.get('[role="alert"]').text()).toContain('弹出窗口');expect(wrapper.find('.export-document').exists()).toBe(true);}finally{wrapper.unmount();}
});

it('cancels print preparation if the member changes while fonts are loading',async()=>{
 mocks.request.mockResolvedValue(sample());let finish!:()=>void;
 const output=document.implementation.createHTMLDocument();Object.defineProperty(output,'fonts',{value:{ready:new Promise<void>(resolve=>finish=resolve)}});
 const popup={document:output,addEventListener:vi.fn(),focus:vi.fn(),print:vi.fn(),close:vi.fn()};vi.spyOn(window,'open').mockReturnValue(popup as unknown as Window);
 const wrapper=render();try{
 await flushPromises();await wrapper.findAll('button').find(button=>button.text()==='打印／保存 PDF')!.trigger('click');
 member.value='other';await flushPromises();finish();await flushPromises();
 expect(popup.print).not.toHaveBeenCalled();expect(popup.close).toHaveBeenCalled();
 }finally{wrapper.unmount();}
});

it('shows detailed process records in both preview modes and retains them in the printed snapshot',async()=>{
 const details=[{key:'symptom:s',ref:{kind:'symptom',id:'s'},title:'合成发热',category:'symptom',fields:[{label:'起始严重程度',value:'0/10'}],entries:[{id:'u1',date:'2026-01-02',title:'症状记录',fields:[{label:'体温',value:'38.2 ℃'}]},{id:'u2',date:'2026-01-03',title:'症状记录',fields:[{label:'体温',value:'37.1 ℃'}]}],temperature:[{id:'u1',date:'2026-01-02',result:'38.2',value:38.2},{id:'u2',date:'2026-01-03',result:'37.1',value:37.1}]},{key:'medication:m',ref:{kind:'medication',id:'m'},title:'合成用药',category:'medication',fields:[],entries:[{id:'i',date:'2026-01-02',title:'实际用药记录',fields:[{label:'实际用量',value:'1 片'}]}],temperature:[]},{key:'vaccination:v',ref:{kind:'vaccination',id:'v'},title:'合成接种',category:'vaccination',fields:[],entries:[{id:'v',date:'2026-01-02',title:'实际接种记录',fields:[{label:'批号',value:'SYNTHETIC'}]}],temperature:[]}];
 const records=details.map(detail=>({ref:detail.ref,title:detail.title,date:'2026-01-02',description:null}));
 mocks.request.mockResolvedValue({...sample(),details,records});const output=document.implementation.createHTMLDocument(),popup={document:output,addEventListener:vi.fn(),focus:vi.fn(),print:vi.fn(),close:vi.fn()};vi.spyOn(window,'open').mockReturnValue(popup as unknown as Window);
 const wrapper=render();try{await flushPromises();expect(wrapper.text()).toContain('38.2 ℃');expect(wrapper.text()).toContain('0/10');expect(wrapper.text()).toContain('实际用量：1 片');expect(wrapper.text()).toContain('SYNTHETIC');expect(wrapper.find('[aria-label="体温变化趋势，包含数值和日期刻度"]').exists()).toBe(true);
 await wrapper.findAll('button').find(button=>button.text()==='家庭版')!.trigger('click');expect(wrapper.find('[aria-label="体温变化趋势，包含数值和日期刻度"]').exists()).toBe(true);
 await wrapper.findAll('button').find(button=>button.text()==='打印／保存 PDF')!.trigger('click');await flushPromises();expect(output.body.textContent).toContain('38.2 ℃');expect(output.body.textContent).toContain('SYNTHETIC');expect(output.querySelectorAll('.export-detail')).toHaveLength(3);expect(output.querySelectorAll('.process-export-chart .value-tick text').length).toBeGreaterThan(2);expect(output.querySelector('.date-tick text')).not.toBeNull();
 }finally{wrapper.unmount();}
});
it('keeps only real trends in the compact chart section and groups remaining results into tables',async()=>{
 const data=sample();data.results=[{...data.results[0],id:'a',date:'2026-01-01'},{...data.results[0],id:'b',date:'2026-01-02'},{...data.results[0],id:'single',name:'单次合成指标',date:'2026-01-01'},{...data.results[0],id:'limit',name:'限值合成指标',result:'<1',date:'2026-01-01'}];
 data.trends=[{key:'real',name:'多次合成指标',unit:'U/L',points:[{id:'a',reportId:'r',date:'2026-01-01',result:'1',value:1},{id:'b',reportId:'r',date:'2026-01-02',result:'2',value:2}]},{key:'single',name:'单次合成指标',unit:'U/L',points:[{id:'single',reportId:'r',date:'2026-01-01',result:'1',value:1}]}];
 mocks.request.mockResolvedValue(data);const wrapper=render();try{await flushPromises();expect(wrapper.findAll('.export-charts .export-chart')).toHaveLength(1);expect(wrapper.findAll('.export-chart-sources a')).toHaveLength(1);expect(wrapper.get('.export-chart-sources').text()).toBe('[1]');expect(wrapper.find('.export-chart-results').exists()).toBe(false);expect(wrapper.get('.export-charts').text()).toContain('多次合成指标');expect(wrapper.get('.export-charts').text()).not.toContain('单次合成指标');expect(wrapper.get('.export-other-results').text()).toContain('单次合成指标');expect(wrapper.get('.export-other-results').text()).toContain('<1');expect(wrapper.findAll('.export-other-results tbody tr')).toHaveLength(2);}finally{wrapper.unmount();}
});

it('keeps the selected dates when saved context refreshes the material',async()=>{
 mocks.request.mockResolvedValue(sample());const wrapper=render();try{await flushPromises();
 wrapper.findAllComponents({name:'DateTimePicker'})[0].vm.$emit('update:modelValue','2026-01-01');await flushPromises();await wrapper.findAll('button').find(button=>button.text()==='更新预览')!.trigger('click');await flushPromises();
 dataVersion.value++;await flushPromises();expect(mocks.request.mock.calls[mocks.request.mock.calls.length-1][0]).toContain('from=2026-01-01');
 }finally{wrapper.unmount();}
});

it('includes member identity in both previews and the printed snapshot',async()=>{
 mocks.request.mockResolvedValue(sample());const output=document.implementation.createHTMLDocument(),popup={document:output,addEventListener:vi.fn(),focus:vi.fn(),print:vi.fn(),close:vi.fn()};vi.spyOn(window,'open').mockReturnValue(popup as unknown as Window);
 const wrapper=render();try{await flushPromises();expect(wrapper.get('.export-member-info').text()).toContain('合成成员');expect(wrapper.get('.export-member-info').text()).toContain('2000年01月02日');
 await wrapper.findAll('button').find(button=>button.text()==='家庭版')!.trigger('click');expect(wrapper.get('.export-member-info').text()).toContain('女');
 await wrapper.findAll('button').find(button=>button.text()==='打印／保存 PDF')!.trigger('click');await flushPromises();expect(output.querySelector('.export-member-info')!.textContent).toContain('合成成员');
 }finally{wrapper.unmount();}
});

it('splits indicator tables into at most four date columns for portrait A4',async()=>{
 const data=sample();
 data.results=Array.from({length:5},(_,index)=>({...data.results[0],id:'result-'+index,reportId:'report-'+index,date:'2026-01-0'+(index+1)}));
 mocks.request.mockResolvedValue(data);
 const wrapper=render();
 try{
  await flushPromises();
  const tables=wrapper.findAll('.export-other-results table');
  expect(tables).toHaveLength(2);
  expect(tables.map(table=>table.findAll('thead th').length)).toEqual([5,2]);
  expect(tables.flatMap(table=>table.findAll('thead a'))).toHaveLength(5);
 }finally{wrapper.unmount();}
});

it('uses one conclusion module and distinguishes findings from explicit conclusions',async()=>{
 const data=sample();data.reports=[
 {id:'r',title:'合成报告',date:'2026-01-01',sections:[{title:'检查所见',text:'合成所见'}]},
 {id:'pathology',title:'合成病理报告',date:null,sections:[{title:'病理诊断',text:'合成明确结论'},{title:'建议',text:'合成建议'}]},
 ];
 mocks.request.mockResolvedValue(data);const wrapper=render();
 try{
  await flushPromises();
  expect(wrapper.findAll('h3').filter(title=>title.text()==='检查结论')).toHaveLength(1);
  expect(wrapper.text()).not.toContain('检查报告结果');
  expect(wrapper.findAll('.export-report')[0].text()).toContain('未提取到明确检查结论');
  expect(wrapper.findAll('.export-report')[0].text()).toContain('合成所见');
  expect(wrapper.findAll('.export-report')[1].text()).not.toContain('未提取到明确检查结论');
  expect(wrapper.findAll('.export-report')[1].text()).toContain('合成明确结论');
  expect(wrapper.findAll('.export-report')[1].text()).toContain('合成建议');
 }finally{wrapper.unmount();}
});

it('shows the same formatted dates in preview and print without mutating source timestamps',async()=>{
 const data=sample();data.reports=[{id:'r',title:'合成报告',date:'2026-01-02T01:05:59Z',sections:[]}];
 mocks.request.mockResolvedValue(data);const wrapper=render();
 try{
  await flushPromises();
  const time=wrapper.get('.export-report time');
  expect(time.text()).toBe('2026年01月02日 09:05');
  expect(time.attributes('datetime')).toBe('2026-01-02T01:05:59Z');
  expect(wrapper.get('.export-document-header').text()).toContain('2000年01月02日');
  expect(wrapper.get('.export-document-header').text()).toContain('2026年01月01日 08:00');
  expect(data.reports[0].date).toBe('2026-01-02T01:05:59Z');
 }finally{wrapper.unmount();}
});
