import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOMWrapper, flushPromises, mount } from "@vue/test-utils";
import { ref } from "vue";
import {createMemoryHistory,createRouter} from 'vue-router';
import {takeFeedbackDraft} from '../src/utils/feedback-service';

const confirmAsk = vi.hoisted(() => vi.fn());
vi.mock('../src/utils/report-feedback',async importOriginal=>({...await importOriginal<typeof import('../src/utils/report-feedback')>(),prepareReportFeedbackImage:vi.fn(async()=>new File(['pixels'],'feedback-page-1.png',{type:'image/png'}))}));
vi.mock("../src/composables/useAppContext", () => ({
  useAppContext: () => ({
    session: ref({ authenticated: true, id: "user-admin", displayName: "管理员", isAdmin: false }),
    selectedMemberId: ref(null),
    allMembers: ref([{id:"m1",permission:"manager"}]),
    refreshReminderCount: vi.fn()
  })
}));
vi.mock("../src/composables/useConfirm", () => ({ useConfirm: () => ({ ask: confirmAsk }) }));
vi.mock("../src/composables/useToast", () => ({ useToast: () => ({ show: vi.fn() }) }));
vi.mock("../src/composables/useScrollLock", () => ({ useScrollLock: () => {} }));

import {parseReferenceRules} from "../../shared/reference-rule-parser";
import FormSelect from "../src/components/FormSelect.vue";
import ReportDetail from "../src/components/ReportDetail.vue";

const observation = {
  id: "obs-1",
  sectionName: "血常规",
  itemCode: null,
  itemName: "嗜酸性细胞百分比",
  normalizedName: "嗜酸性细胞百分比",
  resultText: "5.2",
  numericValue: 5.2,
  unit: "%",
  referenceLow: null,
  referenceHigh: null,
  referenceText: "",
  abnormalFlag: "",
  abnormalReason: null,
  canonicalKey: null,
  canonicalName: null,
  canonicalUnit: null,
  manualCanonicalKey: null,
  manualReviewed: false,
  displayTier: "secondary",
  displayCategory: "medical_candidate",
  displayReason: "未命中指标字典",
  evidence: null
};

const detailPayload = {
  id: "r1",
  memberId:"m1",
  reportType: "checkup",
  status: "ready",
  sourceVersion: 7,
  title: "年度体检",
  observations: [observation],
  pages: [],
  morphologyFindings: [],
  diagnoses: [],
  medications: [],
  procedures: [],
  vaccinations: [],
  billingItems: [],
  billingSummary: null,
  structuredSections: [],
  duplicateCandidates: []
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data }), {
    status,
    headers: { "content-type": "application/json" }
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

function callsTo(urlPart: string) {
  return fetchMock.mock.calls.filter(([input]) => String(input).replace('?includeDuplicateCandidates=false', '').includes(urlPart));
}

async function mountReview(reviewObservationId: string) {
  const wrapper = mount(ReportDetail, {
    attachTo: document.body,
    props: { reportId: "r1", reviewObservationId, variant: "panel" },
    global: { stubs: { teleport: true, RouterLink: true } }
  });
  await flushPromises();
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  takeFeedbackDraft();
  confirmAsk.mockReset();
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input).replace('?includeDuplicateCandidates=false', '');
    if (url.includes("/api/reports/r1/original/status")) return jsonResponse({ status: "ready" });
    if (url.includes("/api/reports/r1/indicator-catalog")) return jsonResponse([]);
    if (url.includes("/api/reports/r1/pages/")) return jsonResponse({ pageId: "p1", lines: [] });
    if (url.endsWith("/api/reports/r1")) return jsonResponse(detailPayload);
    if (url.includes("jobs")) return jsonResponse([]);
    return jsonResponse({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function referenceInput(wrapper:ReturnType<typeof mount>,label:string) {
  return wrapper.findAll('.observation-extra-fields label').find(node=>node.find('span').text()===label)!.get('input');
}

it('offers feedback only in the warning actions, auto-attaches pages and stays on the report',async()=>{
  const router=createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{template:'<div />'}},{path:'/me/feedback',component:{template:'<div />'}}]});
  await router.push('/');await router.isReady();
  fetchMock.mockImplementation(async(input:RequestInfo|URL)=>{
    const url=String(input).replace('?includeDuplicateCandidates=false','');
    if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,pages:[{id:'page-one',pageNumber:1,mimeType:'image/png',rotation:0}]});
    if(url.includes('jobs'))return jsonResponse([{id:'ai',reportId:'r1',jobType:'ai_extract',status:'completed',createdAt:'2026-01-01',batchId:'batch',batchKind:'manual_ai',batchStartedAt:'2026-01-01',batchSequence:1,unmatchedCandidates:3}]);
    return jsonResponse([]);
  });
  const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{plugins:[router],stubs:{ReportNotesPanel:true}}});
  try{
    await flushPromises();await flushPromises();
    const entry=wrapper.get('.runtime-warning-actions [title="反馈识别问题"]');
    const reportNode=wrapper.get('.preview-stack').element;
    expect(wrapper.find('.report-detail-toolbar [title="反馈识别问题"]').exists()).toBe(false);
    await entry.trigger('click');await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/');
    expect(entry.text()).toBe('反馈识别问题');
    const draft=wrapper.findComponent({name:'FeedbackSettingsPage'}).props('composeDraft');expect(draft?.category).toBe('problem');
    expect(draft?.title).toBe('【报告识别】指标解析不完整');
    expect(draft?.description).toContain('当前已保存 1 项指标');
    expect(draft?.description).not.toContain(observation.itemName);
    expect(draft?.description).not.toContain(observation.resultText);
    expect(draft&&'reportSource' in draft?draft.reportSource?.pages:undefined).toHaveLength(1);
    expect(document.querySelectorAll('.feedback-overlay .attachment-tile')).toHaveLength(1);
    expect(callsTo('/preview')).toHaveLength(1);
    expect(callsTo('/feedback/upload')).toHaveLength(0);
    await new DOMWrapper(document.body).get('[aria-label="关闭反馈弹窗"]').trigger('click');await flushPromises();
    expect(document.querySelector('.feedback-overlay')).toBeNull();
    expect(router.currentRoute.value.fullPath).toBe('/');
    expect(wrapper.get('.report-card-title').text()).toBe(detailPayload.title);
    expect(wrapper.get('.preview-stack').element).toBe(reportNode);
  }finally{wrapper.unmount();takeFeedbackDraft();}
});

it.each([
  {name:'OCR failure',status:'failed',jobType:'ocr',pipelineVersion:undefined,pages:true},
  {name:'AI failure with saved results',status:'ready',jobType:'ai_extract',pipelineVersion:undefined,pages:true},
  {name:'failed reprocessing',status:'ready',jobType:'ai_extract',pipelineVersion:'manual-reprocess-v1',pages:true},
  {name:'failed report without task records or available pages',status:'failed',jobType:null,pipelineVersion:undefined,pages:false}
])('offers in-place feedback for $name with a failure template',async fixture=>{
  const router=createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{template:'<div />'}}]});
  await router.push('/');await router.isReady();
  fetchMock.mockImplementation(async(input:RequestInfo|URL)=>{
    const url=String(input).replace('?includeDuplicateCandidates=false','');
    if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,status:fixture.status,pages:fixture.pages?[{id:'page-one',pageNumber:1,mimeType:'image/png',rotation:0}]:[]});
    if(url.includes('jobs'))return jsonResponse(fixture.jobType?[{id:'failed-task',reportId:'r1',jobType:fixture.jobType,status:'failed',pipelineVersion:fixture.pipelineVersion,errorCode:'AI_INVALID_JSON',errorMessage:'synthetic-private-error',createdAt:'2026-01-01',batchId:'batch',batchKind:'manual_ai',batchStartedAt:'2026-01-01',batchSequence:1}]:[]);
    return jsonResponse([]);
  });
  const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{plugins:[router],stubs:{ReportNotesPanel:true}}});
  try{
    await flushPromises();await flushPromises();
    const entry=wrapper.get('.reprocess-notice [title="反馈识别问题"]');
    expect(wrapper.findAll('[title="反馈识别问题"]')).toHaveLength(1);
    expect(wrapper.find('.report-detail-toolbar [title="反馈识别问题"]').exists()).toBe(false);
    await entry.trigger('click');await flushPromises();await flushPromises();
    const draft=wrapper.findComponent({name:'FeedbackSettingsPage'}).props('composeDraft');
    expect(draft.title).toBe('【报告识别】识别失败');expect(draft.description).toContain('识别或 AI 整理失败');
    expect(draft.description).not.toContain('synthetic-private-error');expect(draft.description).not.toContain(observation.itemName);
    expect(document.querySelectorAll('.feedback-overlay .attachment-tile')).toHaveLength(fixture.pages?1:0);
    expect(callsTo('/feedback/upload')).toHaveLength(0);
    await new DOMWrapper(document.body).get('[aria-label="关闭反馈弹窗"]').trigger('click');await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/');expect(wrapper.get('.report-card-title').text()).toBe(detailPayload.title);
  }finally{wrapper.unmount();}
});
it.each([
  {name:'a read-only report',memberId:'other-member',jobs:[{id:'failure',jobType:'ocr',status:'failed'}]},
  {name:'a new running attempt',memberId:'m1',jobs:[{id:'failure',jobType:'ocr',status:'failed'},{id:'running',jobType:'ai_extract',status:'processing'}]}
])('does not expose failure feedback for $name',async fixture=>{
  fetchMock.mockImplementation(async(input:RequestInfo|URL)=>{
    const url=String(input).replace('?includeDuplicateCandidates=false','');
    if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,memberId:fixture.memberId,status:'failed',pages:[{id:'page-one',pageNumber:1,mimeType:'image/png',rotation:0}]});
    if(url.includes('jobs'))return jsonResponse(fixture.jobs.map(job=>({...job,reportId:'r1',createdAt:'2026-01-01',batchId:'batch',batchKind:'manual_ai',batchStartedAt:'2026-01-01',batchSequence:1})));
    return jsonResponse([]);
  });
  const wrapper=mount(ReportDetail,{props:{reportId:'r1',variant:'panel'},global:{stubs:{ReportNotesPanel:true,RouterLink:true}}});
  try{await flushPromises();await flushPromises();expect(wrapper.find('[title="反馈识别问题"]').exists()).toBe(false);}finally{wrapper.unmount();}
});

it.each([
  {name:'historical failure followed by success',sameBatch:false,expected:0},
  {name:'failure and unmatched candidates in the same batch',sameBatch:true,expected:1}
])('keeps feedback entries accurate for $name',async fixture=>{
  fetchMock.mockImplementation(async(input:RequestInfo|URL)=>{
    const url=String(input).replace('?includeDuplicateCandidates=false','');
    if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,pages:[{id:'page-one',pageNumber:1,mimeType:'image/png',rotation:0}]});
    if(url.includes('jobs'))return jsonResponse([
      {id:'failure',reportId:'r1',jobType:'ai_extract',status:'failed',createdAt:'2026-01-01',batchId:fixture.sameBatch?'latest':'previous',batchKind:'manual_ai',batchStartedAt:fixture.sameBatch?'2026-01-02':'2026-01-01',batchSequence:fixture.sameBatch?2:1},
      {id:'complete',reportId:'r1',jobType:'ai_extract',status:'completed',unmatchedCandidates:fixture.sameBatch?3:0,createdAt:'2026-01-02',batchId:'latest',batchKind:'manual_ai',batchStartedAt:'2026-01-02',batchSequence:2}
    ]);
    return jsonResponse([]);
  });
  const wrapper=mount(ReportDetail,{props:{reportId:'r1',variant:'panel'},global:{stubs:{ReportNotesPanel:true,RouterLink:true}}});
  try{await flushPromises();await flushPromises();expect(wrapper.findAll('[title="反馈识别问题"]')).toHaveLength(fixture.expected);}finally{wrapper.unmount();}
});

it('previews verified reference suggestions and updates only untouched automatic boundaries as text changes',async()=>{
 fetchMock.mockImplementation(async(input:RequestInfo|URL)=>String(input).replace('?includeDuplicateCandidates=false','').endsWith('/api/reports/r1')?jsonResponse({...detailPayload,observations:[{...observation,referenceText:'-2--1',referenceSuggestion:{low:-2,high:-1}}]}):jsonResponse([]));
 const wrapper=await mountReview('obs-1');
 try{
  expect((referenceInput(wrapper,'参考下限').element as HTMLInputElement).value).toBe('-2');
  expect((referenceInput(wrapper,'参考上限').element as HTMLInputElement).value).toBe('-1');
  await referenceInput(wrapper,'参考下限').setValue('-5');
  await referenceInput(wrapper,'参考范围原文').setValue('-4--2');
  expect((referenceInput(wrapper,'参考下限').element as HTMLInputElement).value).toBe('-5');
  expect((referenceInput(wrapper,'参考上限').element as HTMLInputElement).value).toBe('-2');
  await referenceInput(wrapper,'参考范围原文').setValue('男:0-1 女:1-2');
  expect((referenceInput(wrapper,'参考下限').element as HTMLInputElement).value).toBe('-5');
  expect((referenceInput(wrapper,'参考上限').element as HTMLInputElement).value).toBe('');
  expect(fetchMock.mock.calls.some(([,init])=>init?.method==='PUT')).toBe(false);
 }finally{wrapper.unmount();}
});

it('previews only explicit age conditions and removes the preview when absent without saving drafts',async()=>{
 const wrapper=await mountReview('obs-1');
 try{
  await referenceInput(wrapper,'参考范围原文').setValue('女性（>21岁）：合成范围');
  expect(wrapper.text()).toContain('原文年龄条件：>21岁');
  await referenceInput(wrapper,'参考范围原文').setValue('成人：合成范围');
  expect(wrapper.text()).not.toContain('原文年龄条件：');
  expect(fetchMock.mock.calls.some(([,init])=>init?.method==='PUT')).toBe(false);
 }finally{wrapper.unmount();}
});

it('does not infer from unsafe stored references or refill a manually cleared boundary',async()=>{
 fetchMock.mockImplementation(async(input:RequestInfo|URL)=>String(input).replace('?includeDuplicateCandidates=false','').endsWith('/api/reports/r1')?jsonResponse({...detailPayload,observations:[{...observation,referenceText:'0-1',referenceSuggestion:null,referenceReason:'参考范围 OCR 置信度不足'}]}):jsonResponse([]));
 const wrapper=await mountReview('obs-1');
 try{
  expect((referenceInput(wrapper,'参考下限').element as HTMLInputElement).value).toBe('');
  await referenceInput(wrapper,'参考范围原文').setValue('0-2');
  expect((referenceInput(wrapper,'参考下限').element as HTMLInputElement).value).toBe('0');
  await referenceInput(wrapper,'参考下限').setValue('');
  await referenceInput(wrapper,'参考范围原文').setValue('0-3');
  expect((referenceInput(wrapper,'参考下限').element as HTMLInputElement).value).toBe('');
  expect((referenceInput(wrapper,'参考上限').element as HTMLInputElement).value).toBe('3');
 }finally{wrapper.unmount();}
});

it.each([false,true])('reviews only selected rows after explicit confirmation, preserving selection on conflict=%s',async(conflict)=>{
 let posts=0,body:any;
 const rows=[{...observation,id:'a',itemName:'合成甲',manualReviewed:false},{...observation,id:'b',itemName:'合成乙',manualReviewed:false},{...observation,id:'c',itemName:'合成丙',manualReviewed:false},{...observation,id:'excluded',itemName:'人工排除项目',manualExcluded:true}];
 fetchMock.mockImplementation(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=String(input).replace('?includeDuplicateCandidates=false','');
  if(url.endsWith('/observations/review')){
   posts++;body=JSON.parse(String(init?.body));
   if(conflict)return new Response(JSON.stringify({message:'报告已更新，请刷新后重新选择需要核对的指标'}),{status:409,headers:{'content-type':'application/json'}});
   return jsonResponse({...detailPayload,sourceVersion:9,observations:rows.map(o=>({...o,manualReviewed:body.observationIds.includes(o.id)}))});
  }
  if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,observations:rows});
  return jsonResponse([]);
 });
 const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true,ReportProcessAssociation:true}}});
 try{
  await flushPromises();await flushPromises();
  await wrapper.findAll('button').find(b=>b.text().includes('查看全部'))!.trigger('click');await flushPromises();
  await wrapper.findAll('button').find(b=>b.text()==='多选核对')!.trigger('click');await flushPromises();
  expect(wrapper.get('input[aria-label="核对人工排除项目"]').attributes('disabled')).toBeDefined();
  await wrapper.get('input[aria-label="核对合成甲"]').setValue(true);await wrapper.get('input[aria-label="核对合成乙"]').setValue(true);
  await wrapper.findAll('button').find(b=>b.text()==='确认所选')!.trigger('click');await flushPromises();
  expect(posts).toBe(0);const confirmation=confirmAsk.mock.calls.at(-1)![0];expect(confirmation.title).toContain('2 项');
  await confirmation.run();await flushPromises();
  expect(posts).toBe(1);expect(body).toEqual({observationIds:['a','b'],expectedSourceVersion:7});
  expect(wrapper.find('.observation-review-select').exists()).toBe(conflict);
  if(conflict){expect(wrapper.text()).toContain('报告已更新');expect((wrapper.get('input[aria-label="核对合成甲"]').element as HTMLInputElement).checked).toBe(true);}
  else expect(wrapper.findAll('.observation-manual-chip')).toHaveLength(2);
 }finally{wrapper.unmount();}
});

it('persists manual page order, reloads it and restores automatic order without moving rows between pages',async()=>{
 let saved:Record<string,string[]>={},revision:string|null=null;
 const rows=[{...observation,id:'a',itemName:'合成甲',evidence:{pageId:'p1',lineIds:[],readingRegion:[.1,.1,.4,.15]}},{...observation,id:'b',itemName:'合成乙',evidence:{pageId:'p1',lineIds:[],readingRegion:[.1,.3,.4,.35]}},{...observation,id:'c',itemName:'合成丙',evidence:{pageId:'p2',lineIds:[],readingRegion:[.1,.1,.4,.15]}}];
 const payload=()=>({...detailPayload,pages:[{id:'p1',pageNumber:1,mimeType:'image/png'},{id:'p2',pageNumber:2,mimeType:'image/png'}],observations:rows,observationDisplayOrder:{pages:saved,revision}});
 fetchMock.mockImplementation(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=String(input).replace('?includeDuplicateCandidates=false','');
  if(url.endsWith('/observations/order')){
   const body=JSON.parse(String(init?.body));expect(body.expectedSourceVersion).toBe(7);expect(body.expectedOrderRevision).toBe(revision);
   saved=Object.fromEntries(Object.entries(body.pages).filter(([,ids])=>(ids as string[]).length)) as Record<string,string[]>;revision=revision?'second':'first';return jsonResponse(payload());
  }
  if(url.endsWith('/api/reports/r1'))return jsonResponse(payload());
  if(url.includes('/ocr'))return jsonResponse({pageId:url.includes('p1')?'p1':'p2',lines:[]});
  return jsonResponse([]);
 });
 const mountOrder=async()=>{
  const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true,ReportProcessAssociation:true}}});
  await flushPromises();await flushPromises();await wrapper.findAll('button').find(b=>b.text().includes('查看全部'))!.trigger('click');await flushPromises();
  await wrapper.findAll('button').find(b=>b.text()==='原文顺序')!.trigger('click');await flushPromises();return wrapper;
 };
 let wrapper=await mountOrder();
 try{
  await wrapper.findAll('button').find(b=>b.text()==='调整页内顺序')!.trigger('click');await flushPromises();
  await wrapper.get('button[aria-label="下移合成甲"]').trigger('click');await flushPromises();
  await wrapper.findAll('button').find(b=>b.text()==='保存顺序')!.trigger('click');await flushPromises();expect(saved).toEqual({p1:['b','a']});
  wrapper.unmount();wrapper=await mountOrder();
  expect(wrapper.findAll('.observation-tier-section').at(0)!.findAll('.observation-title strong').map(n=>n.text())).toEqual(['合成乙','合成甲']);
  await wrapper.findAll('button').find(b=>b.text()==='调整页内顺序')!.trigger('click');await flushPromises();
  await wrapper.findAll('.observation-tier-section').at(0)!.findAll('button').find(b=>b.text()==='恢复自动顺序')!.trigger('click');await flushPromises();
  await wrapper.findAll('button').find(b=>b.text()==='保存顺序')!.trigger('click');await flushPromises();
  expect(saved).toEqual({});expect(wrapper.findAll('.observation-tier-section').at(0)!.findAll('.observation-title strong').map(n=>n.text())).toEqual(['合成甲','合成乙']);
  expect(wrapper.findAll('.observation-tier-section').at(1)!.text()).toContain('合成丙');
 }finally{wrapper.unmount();}
});

describe("ReportDetail 核对指标模式", () => {
  it.each(['stale','failed'])('keeps the %s duplicate recheck inside the notice content without rerunning extraction',async status=>{
    let checked=false;
    fetchMock.mockImplementation(async(input:RequestInfo|URL)=>{
      const url=String(input).replace('?includeDuplicateCandidates=false','');
      if(url.endsWith('/api/reports/r1/duplicate-recheck')){checked=true;return jsonResponse({checked:true});}
      if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,duplicateVerification:{status:checked?'complete':status}});
      if(url.includes('/original/status'))return jsonResponse({status:'ready'});
      if(url.includes('jobs'))return jsonResponse([]);
      if(url.includes('/notes'))return jsonResponse({notes:[],canManage:false});
      return jsonResponse({});
    });
    const wrapper=await mountReview('');
    try{
      const notice=wrapper.findAll('.duplicate-warning').find(item=>item.text().includes('重新核验'))!;
      expect(notice.find(':scope > svg').exists()).toBe(true);
      expect(notice.find(':scope > p, :scope > button').exists()).toBe(false);
      expect(notice.get(':scope > div > p').text()).toContain(status==='stale'?'判重规则已更新':'重复核验暂未完成');
      const button=notice.get(':scope > div > .duplicate-actions > button');
      await button.trigger('click');await flushPromises();
      expect(callsTo('/duplicate-recheck')).toHaveLength(1);
      expect(checked).toBe(true);expect(wrapper.text()).not.toContain('判重规则已更新');
      expect(callsTo('/reprocess')).toHaveLength(0);
    }finally{wrapper.unmount();}
  });
  it('shows a compact direction warning only for stale pages without opening the original viewer', async () => {
    const pages = [1, 2].map(pageNumber => ({
      id: `p${pageNumber}`, reportId: 'r1', pageNumber, mimeType: 'image/png',
      hasThumbnail: true, rotation: pageNumber === 2 ? 90 : 0, ocrStale: pageNumber === 2
    }));
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input).replace('?includeDuplicateCandidates=false', '');
      if (url.endsWith('/api/reports/r1')) return jsonResponse({ ...detailPayload, pages });
      if (url.includes('/original/status')) return jsonResponse({ status: 'ready' });
      if (url.includes('jobs')) return jsonResponse([]);
      return jsonResponse({});
    });
    const wrapper = mount(ReportDetail, {
      attachTo: document.body, props: { reportId: 'r1', variant: 'panel' },
      global: { stubs: { RouterLink: true, ReportNotesPanel: true, ReportPageAppend: true } }
    });
    try {
      await flushPromises(); await flushPromises();
      const cards = wrapper.findAll('.original-tile-card');
      expect(cards[0]!.find('.original-orientation-warning').exists()).toBe(false);
      const warning = cards[1]!.get('.original-orientation-warning');
      expect(warning.attributes('aria-label')).toBe('查看第 2 页方向调整说明');
      expect(cards[1]!.find('.preview-hint').exists()).toBe(false);
      expect(document.querySelector('button button')).toBeNull();
      expect(document.querySelector('.indicator-hint-panel')).toBeNull();
      await warning.trigger('click'); await flushPromises();
      expect(document.querySelector('.indicator-hint-panel')?.textContent).toContain('缺少可靠的 OCR 位置');
      expect(document.querySelector('.original-viewer')).toBeNull();
      await warning.trigger('focusout', { relatedTarget: null });
      expect(document.querySelector('.indicator-hint-panel')).toBeNull();
      const anchor = cards[1]!.get('.indicator-hint-anchor');
      await anchor.trigger('mouseenter');
      await warning.trigger('click');
      expect(document.querySelector('.indicator-hint-panel')).not.toBeNull();
      await anchor.trigger('mouseleave');
      expect(document.querySelector('.indicator-hint-panel')).toBeNull();
    } finally { wrapper.unmount(); }
  });

  it.each(['image/png', 'application/pdf'])('restores OCR overlays and removes a healed warning for %s without rotating the PDF twice', async mimeType => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const pdf = mimeType === 'application/pdf';
    const page = { id: 'p1', reportId: 'r1', pageNumber: 1, mimeType, hasThumbnail: true, rotation: 90, ocrStale: true };
    const coords = pdf ? { coordWidth: 300, coordHeight: 200, box: [240, 10, 280, 40] } : { coordWidth: 200, coordHeight: 300, box: [10, 20, 40, 60] };
    const dimensions = [
      vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(coords.coordWidth),
      vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(coords.coordHeight),
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200),
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
    ];
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input).replace('?includeDuplicateCandidates=false', '');
      if (url.endsWith('/api/reports/r1')) return jsonResponse({ ...detailPayload, pages: [page] });
      if (url.endsWith('/pages/p1/ocr')) return jsonResponse({
        pageId: 'p1', pageNumber: 1, orientationChanged: false,
        coordWidth: coords.coordWidth, coordHeight: coords.coordHeight,
        lines: [{ id: 'stable-line', text: '合成文字', confidence: 0.96, box: coords.box }]
      });
      if (url.includes('/original/status')) return jsonResponse({ status: 'ready' });
      if (url.includes('jobs')) return jsonResponse([]);
      if (url.endsWith('/ocr')) return jsonResponse([]);
      return jsonResponse({});
    });
    const wrapper = mount(ReportDetail, {
      attachTo: document.body, props: { reportId: 'r1', variant: 'panel' },
      global: { stubs: { teleport: true, transition: false, RouterLink: true, ReportNotesPanel: true, ReportPageAppend: true } }
    });
    try {
      await flushPromises(); await flushPromises();
      expect(wrapper.find('.original-orientation-warning').exists()).toBe(true);
      await wrapper.findAll('button').find(button => button.text() === '校对字段')!.trigger('click');
      await flushPromises(); await flushPromises();
      expect(wrapper.find('.original-orientation-warning').exists()).toBe(false);
      const image = wrapper.get('.edit-original-image-wrapper img');
      await image.trigger('load');
      await flushPromises();
      const toggle = wrapper.findAll('.edit-original-actions button').find(button => button.text().includes('OCR'))!;
      expect(toggle.attributes('disabled')).toBeUndefined();
      await toggle.trigger('click'); await flushPromises();
      expect(wrapper.get('.ocr-text-line').text()).toBe('合成文字');
      const line = wrapper.get('.ocr-text-line').element as HTMLElement;
      expect(line.style.left).toBe(pdf ? '80%' : '5%');
      expect(line.style.top).toBe(pdf ? '5%' : `${20 / 300 * 100}%`);
      expect(wrapper.get('.edit-original-page .original-orientation-content').attributes('style')).toContain(`rotate(${pdf ? 0 : 90}deg)`);
      expect(wrapper.text()).not.toContain('标记暂不可用');
    } finally { wrapper.unmount(); dimensions.forEach(mock => mock.mockRestore()); }
  });

  it('ignores a pending OCR response from before a saved page rotation', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    let rotation = 0;
    let resolveOcr!: (response: Response) => void;
    const page = () => ({ id: 'p1', reportId: 'r1', pageNumber: 1, mimeType: 'image/png', hasThumbnail: true, rotation, ocrStale: false });
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input).replace('?includeDuplicateCandidates=false', '');
      if (url.endsWith('/pages/p1/ocr')) return new Promise<Response>(resolve => { resolveOcr = resolve; });
      if (url.endsWith('/pages/p1/rotation') && init?.method === 'PUT') {
        rotation = 90;
        return jsonResponse({ ...detailPayload, pages: [page()] });
      }
      if (url.endsWith('/api/reports/r1')) return jsonResponse({ ...detailPayload, pages: [page()] });
      if (url.includes('jobs') || url.endsWith('/ocr')) return jsonResponse([]);
      return jsonResponse({});
    });
    const wrapper = mount(ReportDetail, {
      attachTo: document.body, props: { reportId: 'r1', variant: 'panel' },
      global: { stubs: { teleport: true, RouterLink: true, ReportNotesPanel: true, ReportPageAppend: true } }
    });
    try {
      await flushPromises(); await flushPromises();
      await wrapper.findAll('button').find(button => button.text() === '校对字段')!.trigger('click');
      await flushPromises();
      await wrapper.get('.report-edit-backdrop button[title="关闭"]').trigger('click');
      await wrapper.get('.page-edit-actions button[title^="保存页面方向"]').trigger('click');
      await flushPromises();
      resolveOcr(jsonResponse({ pageId: 'p1', pageNumber: 1, orientationChanged: true, coordWidth: null, coordHeight: null, lines: [] }));
      await flushPromises(); await flushPromises();
      expect(rotation).toBe(90);
      expect(wrapper.find('.original-orientation-warning').exists()).toBe(false);
      expect(callsTo('/pages/p1/ocr')).toHaveLength(1);
    } finally { wrapper.unmount(); }
  });

  it('报告字段保存携带打开编辑器时的版本，冲突时保留输入', async () => {
    let version = 7;
    fetchMock.mockImplementation(async (input:RequestInfo|URL,init?:RequestInit) => {
      const url = String(input).replace('?includeDuplicateCandidates=false', '');
      if (url.endsWith('/api/reports/r1') && init?.method === 'PUT') {
        return new Response(JSON.stringify({error:true,message:'报告已更新，请刷新后重新校对，当前输入尚未保存'}),{status:409,headers:{'content-type':'application/json'}});
      }
      if (url.endsWith('/api/reports/r1')) return jsonResponse({...detailPayload,sourceVersion:version});
      if (url.includes('jobs')) return jsonResponse([]);
      return jsonResponse({});
    });
    const wrapper = mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true,ReportPageAppend:{emits:['stateChanged'],template:'<button data-refresh @click="$emit(\'stateChanged\', \'ocr\')">Refresh</button>'}}}});
    try {
      await flushPromises(); await flushPromises();
      await wrapper.findAll('button').find(button => button.text() === '校对字段')!.trigger('click');
      await flushPromises();
      await wrapper.get('.report-edit-form input').setValue('合成新标题');
      version = 8;
      await wrapper.get('[data-refresh]').trigger('click'); await flushPromises(); await flushPromises();
      await wrapper.get('.report-edit-form').trigger('submit'); await flushPromises();
      const call = fetchMock.mock.calls.find(([input,init]) => String(input).replace('?includeDuplicateCandidates=false', '').endsWith('/api/reports/r1') && init?.method === 'PUT')!;
      expect(JSON.parse(call[1].body)).toMatchObject({title:'合成新标题',expectedSourceVersion:7});
      expect(wrapper.get('.report-edit-form').text()).toContain('报告已更新');
      expect((wrapper.get('.report-edit-form input').element as HTMLInputElement).value).toBe('合成新标题');
    } finally {wrapper.unmount();}
  });

  it('未匹配原文提示归属于上次整理，可查看记录，后续批次不沿用旧提示', async () => {
    const oldJob = {id:'ai-old',reportId:'r1',jobType:'ai_extract',status:'completed',createdAt:'2026-01-01',batchId:'old',batchKind:'manual_ai',batchStartedAt:'2026-01-01',batchSequence:1,unmatchedCandidates:3};
    for (const state of ['partial','processing','completed']) {
      const jobs = state === 'partial' ? [oldJob] : [{...oldJob,id:'ai-new',createdAt:'2026-01-02',batchId:'new',batchStartedAt:'2026-01-02',batchSequence:2,status:state,unmatchedCandidates:0},oldJob];
      fetchMock.mockImplementation(async (input:RequestInfo|URL) => {
        const url = String(input).replace('?includeDuplicateCandidates=false', '');
        if(url.endsWith('/api/reports/r1')) return jsonResponse(detailPayload);
        if(url.includes('/notes')) return jsonResponse([]);
        if(url.endsWith('/jobs/ai-old/candidates')) return jsonResponse({version:7,pending:3,unavailable:2,items:[{id:'candidate-one',kind:'scalar',pageId:null,pageNumber:1,reason:'需核对原件',text:'Synthetic source',resolution:null}]});
        if(url.endsWith('/jobs/ai-old/events')) return jsonResponse({job:oldJob,units:[],generalEvents:[],diagnostics:null});
        if(url.includes('jobs')) return jsonResponse(jobs);
        return jsonResponse({});
      });
      const wrapper = mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true}}});
      await flushPromises(); await flushPromises();
      try {
        expect(wrapper.text().includes('有 3 处原文需要核对')).toBe(state === 'partial');
        if(state === 'partial') {
          await wrapper.findAll('button').find(button=>button.text()==='查看并处理')!.trigger('click');await flushPromises();
          await wrapper.findAll('button').find(button=>button.text()==='补充指标'&&button.attributes('aria-pressed')!==undefined)!.trigger('click');await wrapper.findAll('button').find(button=>button.text()==='继续填写')!.trigger('click');
          await flushPromises();
          expect(wrapper.find('.observation-all-backdrop').exists()).toBe(true);
          expect(wrapper.get('.observation-add-modal').attributes('aria-label')).toBe('补充指标');
          expect((wrapper.get('.observation-add-modal input').element as HTMLInputElement).value).toBe('');
          expect(callsTo('/jobs/ai-old/events')).toHaveLength(0);
          await wrapper.findAll('button').find(button=>button.attributes('title')==='查看整理日志')!.trigger('click');
          await flushPromises();
          expect(callsTo('/jobs/ai-old/events')).toHaveLength(1);
        }
      } finally {wrapper.unmount();}
    }
  });

  it('keeps the preview at ten and opens every observation in the full list', async () => {
    const observations = Array.from({length: 24}, (_, index) => ({...observation,
      id: `synthetic-${index}`, itemName: `合成指标${index + 1}`, displayTier: 'primary', displayCategory: 'standard'}));
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input).replace('?includeDuplicateCandidates=false', '');
      if (url.endsWith('/api/reports/r1')) return jsonResponse({...detailPayload, observations});
      if (url.includes('/notes')) return jsonResponse({notes: []});
      return jsonResponse([]);
    });
    const wrapper = await mountReview('');
    try {
      expect(wrapper.findAll('.observation-list article')).toHaveLength(10);
      await wrapper.findAll('button').find(button => button.text().includes('查看全部'))!.trigger('click');
      await flushPromises();
      expect(wrapper.findAll('.observation-all-body .observation-list article')).toHaveLength(24);
      expect(wrapper.get('.observation-all-body').text()).toContain('合成指标24');
    } finally { wrapper.unmount(); }
  });

  it('只展示当前待核对指标，不把历史整理诊断当作报告现状', async () => {
    let reviewed = false;
    fetchMock.mockImplementation(async (input:RequestInfo|URL,init?:RequestInit) => {
      const url = String(input).replace('?includeDuplicateCandidates=false', '');
      if (url.endsWith('/observations/obs-1') && init?.method === 'PUT') reviewed = true;
      if (url.endsWith('/api/reports/r1') || url.endsWith('/observations/obs-1')) return jsonResponse({...detailPayload,observations:[{...observation,requiresVisualReview:!reviewed,manualReviewed:reviewed}]});
      if (url.includes('jobs')) return jsonResponse([{id:'ai',reportId:'r1',jobType:'ai_extract',status:'completed',createdAt:'2026-01-01',batchId:'batch',batchKind:'manual_ai',batchStartedAt:'2026-01-01',batchSequence:1,unmatchedCandidates:11,layoutWarnings:[{pageNumber:1,pendingVisualResults:1,uncertainRows:1,ocrUnresolved:2,ocrUnretried:1}]}]);
      if (url.includes('indicator-catalog')) return jsonResponse([]);
      return jsonResponse({});
    });
    const wrapper = mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true}}});
    try {
      await flushPromises(); await flushPromises();
      expect(wrapper.text()).toContain('1 个指标需对照原图核对');
      expect(wrapper.text()).not.toContain('11 个原文候选');
      expect(wrapper.text()).not.toContain('行列归属不明');
      await wrapper.findAll('button').find(button => button.text().includes('查看全部'))!.trigger('click'); await flushPromises();
      await wrapper.get('.observation-all-list [title="编辑指标"]').trigger('click'); await flushPromises();
      await wrapper.get('.observation-editor-form').trigger('submit'); await flushPromises(); await flushPromises();
      expect(reviewed).toBe(true);
      expect(wrapper.text()).not.toContain('1 个指标需对照原图核对');
      expect(wrapper.find('.extraction-unmatched-hint').exists()).toBe(false);
    } finally {wrapper.unmount();}
  });

  it("在全部指标显示同名多时间结果，选择时定位来源而不打开编辑",async()=>{
    fetchMock.mockImplementation(async(input:RequestInfo|URL)=>{
      const url=String(input).replace('?includeDuplicateCandidates=false', '');
      if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,observations:[
        {...observation,id:'obs-1',examinationId:'e1',examinationTime:'2026-09-01'},
        {...observation,id:'obs-2',examinationId:'e2',examinationTime:'2026-09-08'}
      ]});
      if(url.includes('jobs'))return jsonResponse([]);
      return jsonResponse({});
    });
    const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true}}});
    await flushPromises();await flushPromises();
    expect(wrapper.find('.examinations-panel').exists()).toBe(false);
    const all=wrapper.findAll('button').find(button=>button.text().includes('查看全部'))!;
    await all.trigger('click');await flushPromises();
    expect(wrapper.find('.observation-panel .observation-title .observation-source-label').text()).toBe('P?·2026-09-01');
    expect(wrapper.text()).toContain('2026-09-08');
    const cards=wrapper.findAll('.observation-all-list .observation-list article');
    expect(cards).toHaveLength(2);await cards[1].trigger('click');
    expect(cards[1]!.find('.observation-title .observation-source-label').text()).toBe('P?·2026-09-08');
    expect(cards[1]!.find('.observation-meta .observation-source-label').exists()).toBe(false);
    expect(wrapper.find('.observation-edit-panel.is-open').exists()).toBe(false);
    expect(wrapper.text()).toContain('来源报告页');
    wrapper.unmount();
  });

  it("在名称右侧紧凑显示来源页与检查日期", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input).replace('?includeDuplicateCandidates=false', '');
      if (url.endsWith("/api/reports/r1")) return jsonResponse({
        ...detailPayload,
        pages: [{ id: "p1", pageNumber: 1, mimeType: "image/jpeg", hasThumbnail: false }],
        observations: [{ ...observation, examinationId: "e1", examinationTime: "2026-07-13 08:30", evidence: { pageId: "p1" } }]
      });
      if (url.includes("jobs")) return jsonResponse([]);
      return jsonResponse({});
    });
    const wrapper = mount(ReportDetail, {
      props: { reportId: "r1", variant: "panel" },
      global: { stubs: { teleport: true, RouterLink: true, ReportNotesPanel: true } }
    });
    await flushPromises();
    expect(wrapper.find(".observation-panel .observation-title .observation-source-label").text()).toBe("P1·2026-07-13");
    expect(wrapper.find(".observation-panel .observation-meta .observation-source-label").exists()).toBe(false);
    wrapper.unmount();
  });

  it("显示已确认的原件校对与推断单位来源", async () => {
    fetchMock.mockImplementation(async input => String(input).includes("/reports/r1") ? jsonResponse({
      ...detailPayload, observations: [{...observation,manualReviewed:true,agentReview:{disposition:"verify",unitSource:"inferred",reason:"核对来源"}}]
    }) : jsonResponse([]));
    const wrapper=mount(ReportDetail,{props:{reportId:"r1",variant:"panel"},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true}}});
    await flushPromises();
    expect(wrapper.get(".observation-source-label").text()).toContain("推断单位");
    expect(wrapper.text()).toContain("Agent 校对已确认");
    wrapper.unmount();
  });

  it("打开核对弹窗时直接展示编辑面板，且不查询任务进度", async () => {
    const wrapper = await mountReview("obs-1");
    expect(wrapper.find(".observation-edit-panel.is-open").exists()).toBe(true);
    expect(wrapper.text()).toContain("编辑指标");
    expect(callsTo("jobs").length).toBe(0);
    expect(callsTo("/api/reports/r1").filter(([input]) => String(input).replace('?includeDuplicateCandidates=false', '').endsWith("/api/reports/r1")).length).toBe(1);
    wrapper.unmount();
  });

  it("目标指标不存在时持续展示错误提示而不是空白弹窗", async () => {
    const wrapper = await mountReview("obs-missing");
    await flushPromises();
    expect(wrapper.find(".observation-review-loading").exists()).toBe(true);
    expect(wrapper.text()).toContain("该指标已不存在");
    expect(wrapper.find(".observation-edit-panel.is-open").exists()).toBe(false);
    wrapper.unmount();
  });
});


it("refreshes jobs and report details when the append component announces a processing phase", async () => {
  const wrapper = mount(ReportDetail, {
    props: { reportId: "r1", variant: "panel" },
    global: { stubs: { teleport: true, RouterLink: true, ReportPageAppend: {
      emits: ["stateChanged"], template: `<button data-append-state @click="$emit('stateChanged', 'ocr')">补页阶段</button>`
    } } }
  });
  try {
    await flushPromises();await flushPromises();
    const jobsBefore=callsTo('jobs?reportId=r1').length;
    const detailsBefore=fetchMock.mock.calls.filter(([input])=>String(input).replace('?includeDuplicateCandidates=false', '').endsWith('/api/reports/r1')).length;
    await wrapper.get('[data-append-state]').trigger('click');await flushPromises();await flushPromises();
    expect(wrapper.find('.report-append-notice').exists()).toBe(false);
    expect(wrapper.get('#report-processing-section').text()).not.toContain('正在识别补充页面（OCR）');
    expect(callsTo('jobs?reportId=r1').length).toBeGreaterThan(jobsBefore);
    expect(fetchMock.mock.calls.filter(([input])=>String(input).replace('?includeDuplicateCandidates=false', '').endsWith('/api/reports/r1')).length).toBeGreaterThan(detailsBefore);
  } finally { wrapper.unmount(); }
});

describe('重复报告当前暂停状态',()=>{
 async function mountDuplicate(valid=true,memberId='m1') {
  let continued=false;
  fetchMock.mockImplementation(async (input:RequestInfo|URL)=>{
   const url=String(input).replace('?includeDuplicateCandidates=false', '');
   if(url.endsWith('/duplicate-continue')) {continued=true;return jsonResponse({id:'synthetic-job',status:'queued'});}
   if(url.endsWith('/api/reports/r1')) return jsonResponse({...detailPayload,memberId,status:'needs_review',observations:[],duplicatePause:continued?null:{valid,state:valid?'paused':'expired',targetId:'r2',reason:'与已有报告的完整原件一致，已暂缓 AI 整理。',ruleId:'R0',ruleVersion:'family-v2'}});
   if(url.includes('/original/status'))return jsonResponse({status:'ready'});
   if(url.includes('jobs'))return jsonResponse([]);
   if(url.endsWith('/notes'))return jsonResponse({notes:[],canManage:false});
   if(url.endsWith('/examinations'))return jsonResponse({version:0,reportVersion:0,examinations:[],observations:[]});
   return jsonResponse({});
  });
  const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true}}});
  await flushPromises();await flushPromises();return wrapper;
 }
 it('显示当前暂停，继续时不附带排除其他候选的请求',async()=>{
  const wrapper=await mountDuplicate();
  expect(wrapper.text()).toContain('与已有报告的完整原件一致');
  await wrapper.findAll('button').find(b=>b.text()==='仍然继续整理')!.trigger('click');await flushPromises();
  const call=callsTo('duplicate-continue')[0];expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({});
  expect(wrapper.text()).not.toContain('与已有报告的完整原件一致');wrapper.unmount();
 });
 it('不是重复并继续只发送当前报告对',async()=>{
  const wrapper=await mountDuplicate();await wrapper.findAll('button').find(b=>b.text()==='不是重复并继续整理')!.trigger('click');await flushPromises();
  expect(JSON.parse((callsTo('duplicate-continue')[0][1] as RequestInit).body as string)).toEqual({distinctTarget:'r2'});wrapper.unmount();
 });
 it('失效暂停不会显示仍被拦截，无管理权限不显示继续按钮',async()=>{
  const wrapper=await mountDuplicate(false,'unmanaged');expect(wrapper.text()).toContain('原先暂停已失效');
  expect(wrapper.text()).not.toContain('与已有报告的完整原件一致');expect(wrapper.findAll('button').some(b=>b.text()==='仍然继续整理')).toBe(false);wrapper.unmount();
 });
});

it('does not show withdrawn extraction values or ask users to compare them',async()=>{
  const previous={itemName:'合成旧项',itemCode:null,sectionName:null,resultText:'12',unit:'U/L',pageNumber:null,sourceLineIds:[],sourceText:'合成旧项 12 U/L',reason:'本次未能核实'};
  fetchMock.mockImplementation(async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=String(input).replace('?includeDuplicateCandidates=false', '');
    if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,observations:[],unverifiedPreviousObservations:[previous]});
    if(url.includes('jobs')||url.includes('indicator-catalog'))return jsonResponse([]);
    return jsonResponse({});
  });
  const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true,ReportPageAppend:true}}});
  try{
    await flushPromises();await flushPromises();
    expect(wrapper.find('.extraction-comparison').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('上次识别对照');
    expect(wrapper.text()).not.toContain('合成旧项');
    expect(wrapper.text()).not.toContain('对照后补录');
    expect(wrapper.find('.observation-editor-form').exists()).toBe(false);
    expect(fetchMock.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
  }finally{wrapper.unmount();}
});

it('shows all tiers by original page and submits a page-bound supplement through the existing form', async () => {
  const pages=[1,2].map(pageNumber=>({id:`p${pageNumber}`,pageNumber,mimeType:'image/png',hasThumbnail:false,rotation:0}));
  const payload={...detailPayload,pages,observations:[
    {...observation,id:'late',itemName:'合成下行',displayTier:'primary',evidence:{pageId:'p1',lineIds:['late'],sourceText:''}},
    {...observation,id:'early',itemName:'合成上行',evidence:{pageId:'p1',lineIds:['early'],sourceText:''}}
  ]};
  fetchMock.mockImplementation(async (input:RequestInfo|URL, init?:RequestInit)=>{
    const url=String(input).replace('?includeDuplicateCandidates=false', '');
    if(url.endsWith('/api/reports/r1') || init?.method==='POST')return jsonResponse(payload);
    if(url.endsWith('/p1/ocr'))return jsonResponse({pageId:'p1',lines:[{id:'early',box:[10,10,200,20]},{id:'late',box:[10,50,200,60]}]});
    if(url.endsWith('/p2/ocr'))return jsonResponse({pageId:'p2',lines:[]});
    if(url.includes('jobs'))return jsonResponse([]);
    return jsonResponse({});
  });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',reviewObservationId:'late',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true}}});
  await flushPromises();await flushPromises();
  try {
    await wrapper.get('.observation-source-image-wrapper img').trigger('load');await flushPromises();
    const buttons=()=>wrapper.get('[aria-label="指标查看方式"]').findAll('button');
    expect(buttons().map(button=>button.text())).toEqual(['分类查看','原文顺序']);
    expect(buttons()[0].attributes('aria-pressed')).toBe('true');
    await buttons()[1].trigger('click');await flushPromises();await flushPromises();
    expect(buttons()[1].attributes('aria-pressed')).toBe('true');
    expect(buttons()[0].attributes('aria-pressed')).toBe('false');
    await buttons()[0].trigger('click');await flushPromises();
    expect(wrapper.text()).toContain('可用于趋势的指标');
    expect(buttons()[0].attributes('aria-pressed')).toBe('true');
    await buttons()[1].trigger('click');await flushPromises();
    const sections=wrapper.findAll('.observation-tier-section');
    expect(sections.map(section=>section.find('header strong').text())).toEqual(['第 1 页','第 2 页']);
    expect(sections[0].findAll('.observation-title strong').map(node=>node.text())).toEqual(['合成上行','合成下行']);
    expect(sections[0].text()).toContain('可用于趋势');
    expect(sections.every(section=>!section.find('header button').exists())).toBe(true);
    await wrapper.get('.observation-source-nav button[title="下一页"]').trigger('click');await flushPromises();
    expect(wrapper.findAll('.observation-add-button')).toHaveLength(1);
    expect(wrapper.get('.observation-add-button').text()).toBe('补充指标');
    await wrapper.get('.observation-add-button').trigger('click');await flushPromises();
    expect(wrapper.get('.observation-add-modal').attributes('role')).toBe('dialog');
    expect(wrapper.get('.observation-add-modal').attributes('aria-label')).toBe('补充指标');
    expect(wrapper.get('.observation-add-backdrop').exists()).toBe(true);
    expect(wrapper.find('.observation-edit-shade').exists()).toBe(false);
    expect(wrapper.findAllComponents({name:'FormSelect'}).find(component=>component.props('ariaLabel')==='补充指标来源页')!.props('modelValue')).toBe('p2');
    await wrapper.findAll('button').find(button=>button.attributes('title')==='取消编辑')!.trigger('click');await flushPromises();
    await buttons()[0].trigger('click');await flushPromises();
    await wrapper.get('.observation-add-button').trigger('click');await flushPromises();
    const sourceSelect=wrapper.findAllComponents({name:'FormSelect'}).find(component=>component.props('ariaLabel')==='补充指标来源页')!;
    expect(sourceSelect.props('modelValue')).toBe('p2');
    const name=wrapper.findAll('.observation-core-fields label').find(node=>node.text()==='指标名称')!.get('input');
    await name.setValue('合成补充项目');
    await wrapper.get('.observation-editor-form').trigger('submit');await flushPromises();
    const saved=callsTo('/observations').find(([,init])=>init?.method==='POST');
    expect(JSON.parse(saved![1].body)).toMatchObject({itemName:'合成补充项目',sourcePageId:'p2',expectedSourceVersion:7});
    expect(JSON.parse(saved![1].body)).not.toHaveProperty('measurementSite');
    expect(JSON.parse(saved![1].body)).not.toHaveProperty('measurementLaterality');
  } finally {wrapper.unmount();}
});

it.each([false,true])('unifies supplementation entry and protects bone density while processing=%s',async(processing)=>{
 fetchMock.mockImplementation(async(input:RequestInfo|URL)=>{
  const url=String(input).replace('?includeDuplicateCandidates=false','');
  if(url.endsWith('/api/reports/r1'))return jsonResponse(detailPayload);
  if(url.includes('jobs'))return jsonResponse(processing?[{id:'ai',reportId:'r1',jobType:'ai_extract',status:'processing',createdAt:'2026-01-01',batchId:'batch',batchKind:'manual_ai',batchStartedAt:'2026-01-01',batchSequence:1}]:[]);
  return jsonResponse([]);
 });
 const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true}}});
 try{
  await flushPromises();await flushPromises();
  await wrapper.findAll('button').find(button=>button.text().includes('查看全部'))!.trigger('click');await flushPromises();
  expect(wrapper.find('.bone-density-add-button').exists()).toBe(false);
  expect(wrapper.find('.observation-add-type').exists()).toBe(false);
  await wrapper.get('.observation-add-button').trigger('click');await flushPromises();
  const type=wrapper.findAllComponents(FormSelect).find(c=>c.props('ariaLabel')==='补充指标类型')!;
  expect(type.props('modelValue')).toBe('ordinary');
  expect(type.props('options')).toContainEqual({value:'bone_density',label:'骨密度（按部位）',disabled:processing});
  type.vm.$emit('change','bone_density');await flushPromises();
  expect(wrapper.find('.bone-density-editor').exists()).toBe(!processing);
  expect(wrapper.find('.observation-add-modal').exists()).toBe(processing);
  expect(fetchMock.mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
  if(!processing){
   await wrapper.get('.bone-density-editor button[aria-label="关闭"]').trigger('click');await flushPromises();
   expect(wrapper.find('.bone-density-editor').exists()).toBe(false);
   expect(wrapper.get('.observation-all-modal').attributes('inert')).toBeUndefined();
   expect(document.activeElement).toBe(wrapper.get('.observation-add-button').element);
   await wrapper.get('.observation-add-button').trigger('click');await flushPromises();
   expect(wrapper.find('.observation-add-modal').exists()).toBe(true);
  }
 }finally{wrapper.unmount();}
});

it('asks before switching supplementation type and preserves the draft when canceled',async()=>{
 fetchMock.mockImplementation(async(input:RequestInfo|URL)=>String(input).replace('?includeDuplicateCandidates=false','').endsWith('/api/reports/r1')?jsonResponse(detailPayload):jsonResponse([]));
 const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',reviewObservationId:'obs-1',variant:'panel'},global:{stubs:{teleport:true,RouterLink:true,ReportNotesPanel:true}}});
 try{
  await flushPromises();await flushPromises();
  await wrapper.get('.observation-add-button').trigger('click');await flushPromises();
  const name=wrapper.findAll('.observation-core-fields label').find(node=>node.text()==='指标名称')!.get('input');
  await name.setValue('合成未保存项目');
  const type=wrapper.findAllComponents(FormSelect).find(c=>c.props('ariaLabel')==='补充指标类型')!;
  confirmAsk.mockImplementationOnce(options=>queueMicrotask(()=>options.onCancel()));
  type.vm.$emit('change','bone_density');await flushPromises();
  expect(confirmAsk).toHaveBeenCalledWith(expect.objectContaining({title:'放弃未保存的修改？'}));
  expect(wrapper.find('.bone-density-editor').exists()).toBe(false);
  expect((name.element as HTMLInputElement).value).toBe('合成未保存项目');
  confirmAsk.mockImplementationOnce(options=>queueMicrotask(()=>options.run()));
  type.vm.$emit('change','bone_density');await flushPromises();
  expect(wrapper.find('.bone-density-editor').exists()).toBe(true);
 }finally{wrapper.unmount();}
});

it('teleports only supplementation into a separate dialog and returns editing to the existing column', async()=>{
 vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 const payload={...detailPayload,pages:[{id:'p1',pageNumber:1,mimeType:'image/png',hasThumbnail:false,rotation:0}],observations:[{...observation,evidence:{pageId:'p1',lineIds:[],region:[.1,.2,.3,.4],sourceText:''}}]};
 fetchMock.mockImplementation(async(input:RequestInfo|URL)=>String(input).replace('?includeDuplicateCandidates=false', '').endsWith('/api/reports/r1')?jsonResponse(payload):jsonResponse([]));
 const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',reviewObservationId:'obs-1',variant:'panel'},global:{stubs:{RouterLink:true}}});
 try {
  await flushPromises();await flushPromises();
  expect(document.querySelector('.observation-all-layout .observation-edit-panel.is-open')).not.toBeNull();
  expect(document.querySelector('.observation-edit-panel .source-region-picker')).toBeNull();
  expect(document.querySelector('[aria-label="补充指标来源页"]')).toBeNull();
  (document.querySelector('.observation-add-button') as HTMLButtonElement).click();await flushPromises();
  const dialog=document.querySelector('[role="dialog"][aria-label="补充指标"]')!;
  expect(dialog).not.toBeNull();
  expect(dialog.closest('.observation-all-layout')).toBeNull();
  expect(dialog.querySelector('.source-region-picker')).not.toBeNull();
  expect(dialog.querySelector('[aria-label="补充指标来源页"]')).not.toBeNull();
  expect(document.querySelectorAll('.observation-editor-form')).toHaveLength(1);
  dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await flushPromises();
  expect(document.querySelector('.observation-add-modal')).toBeNull();
  expect(wrapper.emitted('close')).toBeUndefined();
  (document.querySelector('button[title="编辑指标"]') as HTMLButtonElement).click();await flushPromises();
  expect(document.querySelector('.observation-all-layout .observation-edit-panel.is-open')).not.toBeNull();
  expect(document.querySelector('.observation-edit-panel .source-region-picker')).toBeNull();
  expect(document.querySelector('[aria-label="补充指标来源页"]')).toBeNull();
  expect(document.querySelector('.observation-add-backdrop')).toBeNull();
 } finally {wrapper.unmount();}
});

it('corrects an other document through a type-only dialog while preserving unrelated metadata',async()=>{
 let current={...detailPayload,reportType:'other',observations:[],summary:'合成原有结论'};
 fetchMock.mockImplementation(async(input:RequestInfo|URL,options?:RequestInit)=>{
  if(String(input).replace('?includeDuplicateCandidates=false', '').endsWith('/api/reports/r1')){if(options?.method==='PUT')current={...current,...JSON.parse(String(options.body)),sourceVersion:8};return jsonResponse(current);}
  if(String(input).replace('?includeDuplicateCandidates=false', '').includes('jobs'))return jsonResponse([]);return jsonResponse({});
 });
 const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{RouterLink:true,ReportNotesPanel:true,ReportPageAppend:true}}});
 try{await flushPromises();await flushPromises();expect(wrapper.text()).toContain('暂归为其他资料');
 await wrapper.findAll('button').find(button=>button.text()==='修改类型')!.trigger('click');await flushPromises();
 const dialog=new DOMWrapper(document.body).get('.report-type-form');wrapper.findAllComponents(FormSelect).find(select=>select.props('ariaLabel')==='资料类型')!.vm.$emit('update:modelValue','outpatient');await flushPromises();
 await dialog.trigger('submit');await flushPromises();
 const call=fetchMock.mock.calls.find(([,options])=>options?.method==='PUT')!;
 expect(JSON.parse(String(call[1].body))).toEqual({reportType:'outpatient',expectedSourceVersion:7});
 expect(document.querySelector('.report-type-form')).toBeNull();expect(current.summary).toBe('合成原有结论');
 }finally{wrapper.unmount();}
});
it('offers confirmation on outpatient and inpatient clinical facts and links an already recorded vaccination',async()=>{
 for(const reportType of ['outpatient','inpatient']){
 const vaccinations=[{id:'v',vaccineName:'合成疫苗',doseNumber:'1',evidence:[],manualFields:[],confirmedVaccinationId:'confirmed'}];
 fetchMock.mockImplementation(async(input:RequestInfo|URL)=>String(input).replace('?includeDuplicateCandidates=false', '').endsWith('/api/reports/r1')?jsonResponse({...detailPayload,reportType,observations:[],medications:[{id:'m',medicationName:'合成药品',evidence:[],manualFields:[]}],vaccinations}):String(input).replace('?includeDuplicateCandidates=false', '').includes('jobs')?jsonResponse([]):jsonResponse({}));
 const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{RouterLink:{props:['to'],template:'<a><slot/></a>'},ReportNotesPanel:true,ReportPageAppend:true}}});
 try{await flushPromises();await flushPromises();expect(wrapper.text()).toContain('报告所列用药');expect(wrapper.text()).toContain('确认实际使用');expect(wrapper.text()).toContain('查看已记录接种');expect(wrapper.text()).not.toContain('核对并记录');}finally{wrapper.unmount();}
 }
});

it.each([
 {key:'hip_axis_length_left',name:'左侧髋关节中轴长度',site:null,showSite:false},
 {key:'hip_axis_length_right',name:'右侧髋关节中轴长度',site:null,showSite:false},
 {key:'dxa_bmd',name:'DXA 左侧股骨全部 BMD',site:'femur_total',showSite:true},
 {key:'qus_bone_t_score',name:'合成历史待核对项',site:null,showSite:true}
])('keeps $key editing scoped to its own measurement fields',async ({key,name,site,showSite})=>{
 const original=fetchMock.getMockImplementation()!;
 fetchMock.mockImplementation(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=String(input).replace('?includeDuplicateCandidates=false','');
  if(url.endsWith('/api/reports/r1'))return jsonResponse({...detailPayload,observations:[{...observation,itemName:name,canonicalName:name,canonicalKey:key,canonicalUnit:key==='dxa_bmd'?'g/cm2':'mm',unit:key==='dxa_bmd'?'g/cm2':'mm',method:'DXA',measurementSite:site,measurementLaterality:'left',displayTier:'primary'}]});
  return original(input,init);
 });
 const wrapper=await mountReview('obs-1');
 try{
  expect(wrapper.findAllComponents({name:'FormSelect'}).some(component=>component.props('ariaLabel')==='检查部位')).toBe(showSite);
  expect(wrapper.get('.observation-editor-form').text()).toContain('数值结果');
  expect(wrapper.get('.observation-editor-form').text()).toContain('单位');
 }finally{wrapper.unmount();}
});


it.each(['容积法',''])('edits cardiac site, examination modality and measurement method (%s) without exposing bone controls',async methodValue=>{
 const original=fetchMock.getMockImplementation()!;
 fetchMock.mockImplementation(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=String(input).replace('?includeDuplicateCandidates=false','');
  if(url.endsWith('/api/reports/r1') && !init?.method)return jsonResponse({...detailPayload,observations:[{...observation,itemName:'左室射血分数',canonicalKey:'cardiac_lvef',canonicalName:'左室射血分数',method:'二维Simpson双平面法',measurementSite:'left_ventricle',examinationModality:'超声心动图',displayTier:'primary'}]});
  return original(input,init);
 });
 const wrapper=await mountReview('obs-1');
 try{
  const picks=wrapper.findAllComponents(FormSelect);
  expect(picks.find(c=>c.props('ariaLabel')==='心脏测量部位')?.props('modelValue')).toBe('left_ventricle');
  expect(picks.find(c=>c.props('ariaLabel')==='检查方式')?.props('modelValue')).toBe('超声心动图');
  expect(picks.some(c=>c.props('ariaLabel')==='左右侧')).toBe(false);
  expect((wrapper.get('input[aria-label="测量方法"]').element as HTMLInputElement).value).toBe('二维Simpson双平面法');
  picks.find(c=>c.props('ariaLabel')==='检查方式')!.vm.$emit('update:modelValue','MRI');
  await wrapper.get('input[aria-label="测量方法"]').setValue(methodValue);
  await wrapper.get('.observation-editor-form').trigger('submit');await flushPromises();
  const put=fetchMock.mock.calls.find(([url,init])=>String(url).includes('/observations/obs-1') && init?.method==='PUT');
  expect(put).toBeTruthy();const body=JSON.parse(String(put![1]?.body));expect(body.examinationModality).toBe('MRI');expect(body.method).toBe(methodValue || null);expect(body.measurementSite).toBe('left_ventricle');
 }finally{wrapper.unmount();}
});

it('preserves an explicit bone measurement method during an ordinary value edit',async()=>{
 const original=fetchMock.getMockImplementation()!;
 fetchMock.mockImplementation(async(input:RequestInfo|URL,init?:RequestInit)=>{
  if(String(input).replace('?includeDuplicateCandidates=false','').endsWith('/api/reports/r1') && !init?.method)return jsonResponse({...detailPayload,observations:[{...observation,itemName:'DXA 骨密度',canonicalName:'DXA 骨密度',canonicalKey:'dxa_bmd',unit:'g/cm2',canonicalUnit:'g/cm2',method:'合成方法A',examinationModality:'DXA',measurementSite:'femur_total',measurementLaterality:'left',displayTier:'primary'}]});
  return original(input,init);
 });
 const wrapper=await mountReview('obs-1');
 try{
  expect(wrapper.findAllComponents(FormSelect).some(c=>c.props('ariaLabel')==='检查部位')).toBe(true);
  expect(wrapper.findAllComponents(FormSelect).some(c=>c.props('ariaLabel')==='心脏测量部位')).toBe(false);
  await wrapper.get('.observation-editor-form').trigger('submit');await flushPromises();
  const put=fetchMock.mock.calls.find(([url,init])=>String(url).includes('/observations/obs-1') && init?.method==='PUT')!;const body=JSON.parse(String(put[1]?.body));
  expect(body.method).toBe('合成方法A');expect(body.examinationModality).toBe('DXA');expect(body.measurementSite).toBe('femur_total');
 }finally{wrapper.unmount();}
});

describe('local original narrative grouping',()=>{
 const readyDetail={...detailPayload,originalNarrativeSourceStatus:'ready',pages:[{id:'p1',pageNumber:1,mimeType:'image/png'}]};
 it.each([
  ['no_pages', [], '缺少报告原件'],
  ['missing_ocr', readyDetail.pages, '请先完成本地识别'],
 ] as const)('prevents submitting original grouping when the source is %s',async(status,pages,message)=>{
  fetchMock.mockImplementation(async(input:RequestInfo|URL)=>String(input).includes('/api/reports/r1?')
   ? jsonResponse({...readyDetail,originalNarrativeSourceStatus:status,pages})
   : String(input).endsWith('/notes') ? jsonResponse({notes:[],canManage:false}) : jsonResponse([]));
  const wrapper=await mountReview('');
  try {
   const button=wrapper.findAll('button').find(b=>b.text()==='仅更新原文分组')!;
   expect(button.attributes('disabled')).toBeDefined();
   expect(wrapper.text()).toContain(message);
   await button.trigger('click');
   expect(callsTo('/refresh-original-narratives')).toHaveLength(0);
  }finally{wrapper.unmount();}
 });
 it('updates the four-field display locally without submitting AI or reprocess jobs',async()=>{
  let refreshed=false;
  fetchMock.mockImplementation(async (input:RequestInfo|URL)=>{
   const url=String(input).replace('?includeDuplicateCandidates=false','');
   if(url.endsWith('/refresh-original-narratives')) {refreshed=true;return jsonResponse({updatedFields:['impression'],protectedFields:['summary'],unresolvedFields:[],sourceVersion:8});}
   if(url.endsWith('/api/reports/r1')) return jsonResponse({...readyDetail,summary:'人工概述原文。',impression:refreshed?'【第 1 页 · 胸部CT · 结论】\n完整结论原文。':'旧结论',sourceVersion:refreshed?8:7});
   if(url.includes('jobs'))return jsonResponse([]);
   if(url.includes('/original/status'))return jsonResponse({status:'ready'});
   return jsonResponse({},404);
  });
  const wrapper=await mountReview('');
  try {
   const button=wrapper.findAll('button').find(b=>b.text()==='仅更新原文分组')!;
   expect(button.attributes('title')).toContain('不调用 AI');
   await button.trigger('click');await flushPromises();await flushPromises();
   const call=callsTo('/refresh-original-narratives');expect(call).toHaveLength(1);
   expect(JSON.parse(String(call[0][1]?.body))).toEqual({sourceVersion:7});
   expect(wrapper.text()).toContain('完整结论原文。');expect(wrapper.text()).toContain('人工概述原文。');
   expect(wrapper.emitted('updated')).toHaveLength(1);
   expect(fetchMock.mock.calls.filter(([url,options])=>options?.method==='POST' && !String(url).endsWith('/refresh-original-narratives'))).toHaveLength(0);
  }finally{wrapper.unmount();}
 });
 it('keeps the displayed report on conflict and allows retry instead of triggering a full rerun',async()=>{
  fetchMock.mockImplementation(async (input:RequestInfo|URL)=>{
   const url=String(input).replace('?includeDuplicateCandidates=false','');
   if(url.endsWith('/refresh-original-narratives'))return new Response(JSON.stringify({ok:false,error:{message:'报告已发生变化，请刷新后重试'}}),{status:409,headers:{'content-type':'application/json'}});
   if(url.endsWith('/api/reports/r1'))return jsonResponse({...readyDetail,impression:'原有结论。'});
   if(url.includes('jobs'))return jsonResponse([]);
   if(url.includes('/original/status'))return jsonResponse({status:'ready'});
   return jsonResponse({},404);
  });
  const wrapper=await mountReview('');
  try {
   const button=wrapper.findAll('button').find(b=>b.text()==='仅更新原文分组')!;
   await button.trigger('click');await flushPromises();
   expect(wrapper.text()).toContain('原有结论。');expect(wrapper.find('[role="alert"]').exists()).toBe(true);
   expect(button.attributes('disabled')).toBeUndefined();expect(wrapper.emitted('updated')).toBeUndefined();
   expect(callsTo('/refresh-original-narratives')).toHaveLength(1);
  }finally{wrapper.unmount();}
 });
});


it('shows grouped references once in overview cards and suppresses repeated indicator names',async()=>{
 const referenceText='采样状态=静息：2-8；采样状态=活动：3-9';
 const rules=parseReferenceRules({text:referenceText,unit:'U/L',verified:true});
 fetchMock.mockImplementation(async(input:RequestInfo|URL)=>String(input).replace('?includeDuplicateCandidates=false','').endsWith('/api/reports/r1')?jsonResponse({...detailPayload,observations:[{...observation,sectionName:observation.itemName,unit:'U/L',referenceText,referenceRules:{rules,selection:{status:'missing_context',ruleId:null},reviewStatus:'unconfirmed',computed:'unresolved',context:{facts:{}}}}]}):String(input).endsWith('/notes')?jsonResponse({notes:[],canManage:false}):jsonResponse([]));
 const w=await mountReview('');
 try{const panel=w.get('.observation-panel');expect(panel.findAll('.reference-rule-summary')).toHaveLength(1);expect(panel.text()).toContain('采样状态：静息');expect(panel.text()).not.toContain(referenceText);expect(panel.find('.observation-meta').exists()).toBe(false);}finally{w.unmount();}
});

it('guards reference drafts when closing all observations by button or backdrop', async () => {
 const referenceText = '采样状态=静息：2-8；采样状态=活动：3-9';
 const rules = parseReferenceRules({text:referenceText, unit:'U/L', verified:true});
 const row = {...observation, referenceText, referenceRules:{rules,selection:{status:'missing_context',ruleId:null},reviewStatus:'unconfirmed',computed:'unresolved',context:{facts:{}}}};
 fetchMock.mockImplementation(async (input:RequestInfo|URL) =>
  String(input).split('?')[0].endsWith('/api/reports/r1')
   ? jsonResponse({...detailPayload,observations:[row]})
   : String(input).endsWith('/notes') ? jsonResponse({notes:[],canManage:false}) : jsonResponse([]));
 const wrapper = await mountReview('');
 try {
  await wrapper.findAll('button').find(button => button.text().includes('查看全部'))!.trigger('click');
  const panel = wrapper.get('.reference-rules-panel');
  await panel.get('summary').trigger('click');
  await panel.get('button').trigger('click');
  await panel.get('input[type=checkbox]').setValue(true);
  await panel.get('textarea').setValue('0-2');
  confirmAsk.mockImplementationOnce(options => queueMicrotask(() => options.onCancel()));
  await wrapper.get('.observation-all-actions button[title="关闭"]').trigger('click');
  await flushPromises();
  expect(wrapper.get('.reference-rules-panel textarea').element.value).toBe('0-2');
  confirmAsk.mockImplementationOnce(options => queueMicrotask(() => options.run()));
  await wrapper.get('.observation-all-backdrop').trigger('click');
  await flushPromises();
  expect(confirmAsk).toHaveBeenCalledTimes(2);
  expect(wrapper.find('.observation-all-modal').exists()).toBe(false);
 } finally { wrapper.unmount(); }
});

it('opens the indicator view creator directly from the all-observations action',async()=>{
 const wrapper=await mountReview('');
 try{
 await wrapper.findAll('button').find(button=>button.text().includes('查看全部'))!.trigger('click');
 await flushPromises();
 await wrapper.get('.observation-all-actions .observation-create-view-button').trigger('click');
 await flushPromises();
 expect(wrapper.find('[aria-label="创建指标视图"]').exists()).toBe(true);
 expect(wrapper.get('.observation-all-modal').attributes('inert')).toBeDefined();
 expect(wrapper.get('.indicator-view-dialog').text()).toContain(observation.itemName);
 }finally{wrapper.unmount();}
});

it('links a candidate only after manual supplementation is saved and clears the pending warning',async()=>{
 let saved=false,resolved=false;
 const job={id:'ai-review',reportId:'r1',jobType:'ai_extract',status:'completed',createdAt:'2026-01-01',batchId:'batch',batchKind:'manual_ai',batchStartedAt:'2026-01-01',batchSequence:1,unmatchedCandidates:1};
 const report=()=>({...detailPayload,sourceVersion:saved?8:7,observations:saved?[{...observation,id:'new-observation',itemName:'Synthetic'}]:[]});
 fetchMock.mockImplementation(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=String(input).replace('?includeDuplicateCandidates=false','');
  if(url.endsWith('/jobs/ai-review/candidates/candidate-one')&&init?.method==='PUT'){const body=JSON.parse(String(init.body));expect(body).toMatchObject({action:'supplemented',observationId:'new-observation',expectedVersion:8});expect(saved).toBe(true);resolved=true;return jsonResponse({saved:true});}
  if(url.endsWith('/jobs/ai-review/candidates'))return jsonResponse({version:saved?8:7,pending:resolved?0:1,unavailable:0,items:[{id:'candidate-one',kind:'scalar',pageId:null,pageNumber:1,reason:'需核对',text:'Synthetic source',resolution:resolved?'supplemented':null}]});
  if(url.endsWith('/reports/r1/observations')&&init?.method==='POST'){saved=true;return jsonResponse(report());}
  if(url.endsWith('/reports/r1'))return jsonResponse(report());
  if(url.includes('jobs'))return jsonResponse([job]);return jsonResponse([]);
 });
 const wrapper=mount(ReportDetail,{attachTo:document.body,props:{reportId:'r1',variant:'panel'},global:{stubs:{RouterLink:true,ReportNotesPanel:true}}});
 const surface=new DOMWrapper(document.body);
 try{
  await flushPromises();await flushPromises();await wrapper.findAll('button').find(b=>b.text()==='查看并处理')!.trigger('click');await flushPromises();
  await surface.findAll('button').find(b=>b.text()==='补充指标'&&b.attributes('aria-pressed')!==undefined)!.trigger('click');await surface.findAll('button').find(b=>b.text()==='继续填写')!.trigger('click');await flushPromises();
  expect(surface.find('.candidate-review-panel .observation-add-modal').exists()).toBe(true);
  expect(surface.findAll('.candidate-review-panel [role=dialog]')).toHaveLength(0);
  await surface.get('[aria-label=返回核对]').trigger('click');await flushPromises();
  expect(surface.find('.candidate-review-panel .observation-add-modal').exists()).toBe(false);
  await surface.findAll('button').find(b=>b.text()==='继续填写')!.trigger('click');await flushPromises();
  await surface.get('.observation-add-modal input').setValue('Synthetic');await surface.get('.observation-add-modal form').trigger('submit');await flushPromises();await flushPromises();
  expect(resolved).toBe(true);expect(wrapper.text()).toContain('本轮待核对内容已处理');
 }finally{wrapper.unmount();}
});
