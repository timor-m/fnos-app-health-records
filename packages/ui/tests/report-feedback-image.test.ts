import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {prepareReportFeedbackImage,buildReportFeedbackDescription,hasReportRecognitionFailure} from '../src/utils/report-feedback';
const ctx={drawImage:vi.fn(),translate:vi.fn(),rotate:vi.fn()};
beforeEach(()=>{
 vi.clearAllMocks();
 vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:synthetic');
 vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
 vi.stubGlobal('Image',class{naturalWidth=200;naturalHeight=100;onload:(()=>void)|null=null;onerror:(()=>void)|null=null;set src(_value:string){queueMicrotask(()=>this.onload?.());}});
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
 vi.spyOn(HTMLCanvasElement.prototype,'toBlob').mockImplementation(callback=>callback(new Blob(['pixels-only'],{type:'image/png'})));
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
it('exports a renamed pixel image, applies orientation and releases the source URL',async()=>{
 const original=new Blob(['private-metadata'],{type:'image/jpeg'});
 const file=await prepareReportFeedbackImage(original,2,90);
 expect(file.name).toBe('feedback-page-2.png');expect(await file.text()).toBe('pixels-only');
 expect(ctx.translate).toHaveBeenCalledWith(50,100);expect(ctx.rotate).toHaveBeenCalledWith(Math.PI/2);
 expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
});
it('refuses PDF fallback and oversized images instead of passing originals through',async()=>{
 await expect(prepareReportFeedbackImage(new Blob(['pdf'],{type:'application/pdf'}),1)).rejects.toThrow('图片');
 vi.stubGlobal('Image',class{naturalWidth=10000;naturalHeight=10000;onload:(()=>void)|null=null;onerror:(()=>void)|null=null;set src(_value:string){queueMicrotask(()=>this.onload?.());}});
 await expect(prepareReportFeedbackImage(new Blob(['image'],{type:'image/png'}),1)).rejects.toThrow('尺寸过大');
 expect(HTMLCanvasElement.prototype.toBlob).not.toHaveBeenCalled();
 expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
});
it('summarizes current saved data separately from historical unmatched candidates',()=>{
 const text=buildReportFeedbackDescription({pageCount:2,reportStatus:'ready',savedIndicators:7,trendIndicators:5,reviewIndicators:2,jobsLoaded:true,jobs:[{jobType:'ocr',status:'completed'},{jobType:'ai_extract',status:'completed',unmatchedCandidates:20}]});
 expect(text).toContain('原件共 2 页');expect(text).toContain('当前已保存 7 项');expect(text).toContain('5 项可用于趋势、2 项待核对');
 expect(text).toContain('AI 整理：已完成');expect(text).toContain('历史任务记录，不等于当前仍缺少 20 项');
});
it('includes only known failure labels and never raw errors or untrusted report fields',()=>{
 const input={pageCount:1,reportStatus:'failed',savedIndicators:0,trendIndicators:0,reviewIndicators:0,jobsLoaded:true,jobs:[{jobType:'ai_extract',status:'failed',errorCode:'AI_INVALID_JSON',errorMessage:'synthetic-private-error'},{jobType:'ocr',status:'failed',errorCode:'synthetic-private-code'}],hospitalName:'synthetic-private-hospital',resultText:'synthetic-private-result'};
 const text=buildReportFeedbackDescription(input);expect(text).toContain('AI 输出格式异常');expect(text).not.toContain('synthetic-private');
 expect(buildReportFeedbackDescription({...input,jobsLoaded:false})).toContain('本次未附任务统计');
});

it.each([
 ['AI_NO_VERIFIED_OBSERVATIONS','未提取到可核实的指标'],
 ['AI_NO_VERIFIED_MEDICATIONS','未提取到可核实的药品明细'],
])('explains %s without suggesting an output format error',(errorCode,label)=>{
 const text=buildReportFeedbackDescription({pageCount:1,reportStatus:'failed',savedIndicators:0,trendIndicators:0,reviewIndicators:0,jobsLoaded:true,jobs:[{jobType:'ai_extract',status:'failed',errorCode}]});
 expect(text).toContain(label);
 expect(text).not.toContain('AI 输出格式异常');
});

it('distinguishes failed recognition from unfinished, archived and unrelated tasks',()=>{
 expect(hasReportRecognitionFailure('failed',[])).toBe(true);
 expect(hasReportRecognitionFailure('ready',[{jobType:'ai_extract',status:'failed'}])).toBe(true);
 expect(hasReportRecognitionFailure('failed',[{jobType:'ocr',status:'queued'}])).toBe(false);
 expect(hasReportRecognitionFailure('trashed',[{jobType:'ocr',status:'failed'}])).toBe(false);
 expect(hasReportRecognitionFailure('ready',[{jobType:'ai_extract',status:'completed'}])).toBe(false);
 expect(hasReportRecognitionFailure('ready',[{jobType:'maintenance',status:'failed'}])).toBe(false);
});


it('loads pixels without Image.decode in an embedded browser',async()=>{
 const file=await prepareReportFeedbackImage(new Blob(['image'],{type:'image/png'}),1);
 expect(file.size).toBeGreaterThan(0);
 expect(ctx.drawImage).toHaveBeenCalledOnce();
});
it('reports image load failures and releases the object URL',async()=>{
 vi.stubGlobal('Image',class{onload:(()=>void)|null=null;onerror:(()=>void)|null=null;set src(_value:string){queueMicrotask(()=>this.onerror?.());}});
 await expect(prepareReportFeedbackImage(new Blob(['image'],{type:'image/png'}),1)).rejects.toThrow('加载失败');
 expect(ctx.drawImage).not.toHaveBeenCalled();expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
});
it('times out a stalled embedded image load and detaches late handlers',async()=>{
 vi.useFakeTimers();
 let image:{onload:unknown;onerror:unknown}|undefined;
 vi.stubGlobal('Image',class{onload=null;onerror=null;src='';constructor(){image=this;}});
 try {
  const pending=prepareReportFeedbackImage(new Blob(['image'],{type:'image/png'}),1);
  const rejected=expect(pending).rejects.toThrow('加载超时');
  await vi.advanceTimersByTimeAsync(15_000);await rejected;
  expect(image?.onload).toBeNull();expect(image?.onerror).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
 }finally{vi.useRealTimers();}
});
it('renders a large same-origin preview at bounded size with rotation',async()=>{
 vi.stubGlobal('Image',class{naturalWidth=6000;naturalHeight=4000;complete=true;src='';});
 const scale=vi.fn();
 vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({...ctx,scale} as unknown as CanvasRenderingContext2D);
 vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((cb,type)=>cb(new Blob(['pixels'],{type})));
 const file=await prepareReportFeedbackImage('/api/preview',1,90);
 expect(file.type).toBe('image/jpeg');expect(scale).toHaveBeenCalledWith(2560/6000,2560/6000);
 expect(ctx.translate).toHaveBeenCalledWith(853.5,1280);
 expect(URL.createObjectURL).not.toHaveBeenCalled();
});
