import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {flushPromises,shallowMount} from '@vue/test-utils';
import {ref} from 'vue';
import TrendsPage from '../src/pages/TrendsPage.vue';
import {sampleTrend,snapshotOverview,snapshotParts,snapshotKey,autoChartViewport} from './helpers/trend-snapshot';
const {request,context,show}=vi.hoisted(()=>({request:vi.fn(),context:{app:null as any},show:vi.fn()}));
vi.mock('../src/utils/api',async original=>({...await original<typeof import('../src/utils/api')>(),request,apiUrl:(path:string)=>path}));
vi.mock('../src/composables/useAppContext',()=>({useAppContext:()=>context.app}));
vi.mock('../src/composables/useToast',()=>({useToast:()=>({show})}));
vi.mock('vue-router',()=>({useRoute:()=>({path:'/trends',query:{}}),useRouter:()=>({push:vi.fn(),replace:vi.fn()})}));
let version:number,detailFailure:boolean;
const point={observationId:'excluded',reportId:'report',reportSourceVersion:7,reportTitle:'合成报告',reportIssuedAt:null,hospitalName:null,itemName:'合成项目',resultText:'2',numericValue:2,unit:'U/L',reason:'时间待确认',quality:'low',timeStatus:'pending',examinationId:'exam',sourcePage:null};
const item={...sampleTrend(['1']),excludedPoints:[point]};
let wrapper:ReturnType<typeof shallowMount>;
beforeEach(()=>{
 vi.useFakeTimers();autoChartViewport();version=1;detailFailure=false;request.mockReset();show.mockReset();
 context.app={selectedMemberId:ref('member'),selectedMember:ref({permission:'manager'}),session:ref({isAdmin:false}),dataVersion:ref(0),setTopbarSubtitle:vi.fn(),clearTopbarSubtitle:vi.fn(),setTopbarSearch:vi.fn(),clearTopbarSearch:vi.fn()};
 request.mockImplementation(async(path:string,init?:RequestInit)=>{
  if(path.startsWith('trends/snapshot/status'))return {version,status:'ready'};
  if(path==='trends/snapshot/details'){
   if(detailFailure)throw new Error('读取失败');
   return {version,items:[{key:snapshotKey(item),data:{excludedPoints:[{...point,reportSourceVersion:version===1?7:8}]}}]};
  }
  if(path==='trends/snapshot/charts')return snapshotParts([item],init,version);
  return snapshotOverview([item],[],version);
 });
});
afterEach(()=>{wrapper?.unmount();vi.unstubAllGlobals();vi.useRealTimers();});
async function open(){
 wrapper=shallowMount(TrendsPage,{global:{stubs:{RouterLink:true,Teleport:true}}});await flushPromises();
 await wrapper.get('.trend-review-toggle').trigger('click');await flushPromises();
}
it('separates the review task from explanatory details without reading records for explanation',async()=>{
 wrapper=shallowMount(TrendsPage,{global:{stubs:{RouterLink:true,Teleport:true}}});await flushPromises();
 expect(wrapper.get('.trend-review-toggle').text()).toBe('1 条未纳入');
 expect(wrapper.get('.trend-detail-toggle').text()).toBe('整理详情');
 await wrapper.get('.trend-detail-toggle').trigger('click');await flushPromises();
 expect(wrapper.get('[role="dialog"]').attributes('aria-label')).toBe('指标整理详情');
 expect(wrapper.find('.trend-excluded-point').exists()).toBe(false);
 expect(request.mock.calls.some(([path])=>path==='trends/snapshot/details')).toBe(false);
 await wrapper.get('.trend-review-toggle').trigger('click');await flushPromises();
 expect(wrapper.get('[role="dialog"]').attributes('aria-label')).toBe('未纳入记录');
 expect(wrapper.find('.trend-excluded-point').exists()).toBe(true);
 expect(wrapper.text()).not.toContain('系统整理信息');
});
it('fits the review panel within a narrow viewport independently of its anchor',async()=>{
 vi.spyOn(window,'matchMedia').mockReturnValue({matches:true} as MediaQueryList);
 const width=window.innerWidth,height=window.innerHeight;
 Object.defineProperty(window,'innerWidth',{configurable:true,value:320});
 Object.defineProperty(window,'innerHeight',{configurable:true,value:568});
 try {
  await open();const style=(wrapper.get('[role="dialog"]').element as HTMLElement).style;
  expect(style.width).toBe('296px');expect(style.left).toBe('12px');
  expect(style.bottom).toBe('82px');expect(style.maxHeight).toBe('404px');
 } finally {
  Object.defineProperty(window,'innerWidth',{configurable:true,value:width});
  Object.defineProperty(window,'innerHeight',{configurable:true,value:height});vi.restoreAllMocks();
 }
});
it('omits the task entry when the card has no pending records',async()=>{
 const normal=request.getMockImplementation()!;
 request.mockImplementation((path:string,init?:RequestInit)=>path.startsWith('trends/snapshot?')
  ? Promise.resolve(snapshotOverview([{...item,excludedPoints:[]}])) : normal(path,init));
 wrapper=shallowMount(TrendsPage,{global:{stubs:{RouterLink:true,Teleport:true}}});await flushPromises();
 expect(wrapper.find('.trend-review-toggle').exists()).toBe(false);
 expect(wrapper.find('.trend-detail-toggle').exists()).toBe(true);
});

it('opens the exact report observation through the existing review workflow',async()=>{
 await open();
 expect(wrapper.text()).not.toContain('确认属于此指标');
 const link=wrapper.findAll('button').find(button=>button.text()==='查看指标')!;
 await link.trigger('click');await flushPromises();
 const editor=wrapper.findComponent({name:'ReportDetail'});
 expect(editor.props('reportId')).toBe('report');expect(editor.props('reviewObservationId')).toBe('excluded');
 context.app.selectedMemberId.value='other';await flushPromises();
 expect(wrapper.findComponent({name:'ReportDetail'}).exists()).toBe(false);
});
it('reloads an open exclusion list after the snapshot changes',async()=>{
 await open();version=2;detailFailure=true;
 await vi.advanceTimersByTimeAsync(15001);await flushPromises();
 expect(wrapper.text()).toContain('读取失败');detailFailure=false;
 await wrapper.get('.inline-panel-error button').trigger('click');await flushPromises();
 expect(wrapper.find('.trend-excluded-point').exists()).toBe(true);
});
it('readers open the report without an editing shortcut',async()=>{
 context.app.selectedMember.value.permission='viewer';await open();
 await wrapper.findAll('button').find(button=>button.text()==='查看指标')!.trigger('click');
 expect(wrapper.findComponent({name:'ReportDetail'}).exists()).toBe(false);
 expect(wrapper.findComponent({name:'ReportDetailModal'}).props('reportId')).toBe('report');
});

it('waits for the saved revision and keeps review open through layout scroll',async()=>{
 await open();
 const normal=request.getMockImplementation()!;
 request.mockImplementation((path:string,init?:RequestInit)=>{
  if(path.startsWith('trends/snapshot/status') && version===1)return Promise.resolve({version,status:'updating'});
  if(path==='trends/snapshot/details' && version===2)return Promise.resolve({version,items:[{
   key:snapshotKey(item),data:{excludedPoints:[{...point,resultText:'已校对',reportSourceVersion:8}]}
  }]});
  return normal(path,init);
 });
 await wrapper.get('.trend-excluded-point button').trigger('click');
 const editor=wrapper.findComponent({name:'ReportDetail'});
 editor.vm.$emit('updated');editor.vm.$emit('close');await flushPromises();
 await wrapper.get('.trend-review-toggle').trigger('click');await flushPromises();
 expect(wrapper.text()).toContain('正在更新未纳入记录');
 expect(wrapper.find('.trend-excluded-point').exists()).toBe(false);
 window.dispatchEvent(new Event('scroll'));
 version=2;await vi.advanceTimersByTimeAsync(250);await flushPromises();
 expect(wrapper.get('.trend-excluded-point').text()).toContain('已校对');
 expect(request.mock.calls.filter(([path])=>path==='trends/snapshot/details')).toHaveLength(2);
});
