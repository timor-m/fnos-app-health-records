import {processingCodeLabel} from './processing-code-labels';
export const reportFeedbackTitle = '【报告识别】指标解析不完整';
export const reportFailureFeedbackTitle = '【报告识别】识别失败';
export const reportFeedbackPageLimit = 3;

type FeedbackJob = {jobType:string;status:string;unmatchedCandidates?:number|null;errorCode?:string|null};
export type ReportFeedbackSnapshot = {
  pageCount:number;reportStatus:string;savedIndicators:number;trendIndicators:number;reviewIndicators:number;
  jobsLoaded:boolean;jobs:ReadonlyArray<FeedbackJob>;
};
export function hasReportRecognitionFailure(reportStatus:string,jobs:ReadonlyArray<FeedbackJob>){
  if(reportStatus==='trashed'||jobs.some(job=>['queued','processing'].includes(job.status)))return false;
  return reportStatus==='failed'||jobs.some(job=>['ocr','ai_extract'].includes(job.jobType)&&job.status==='failed');
}
function count(value:number){return Number.isFinite(value)&&value>0?Math.floor(value):0;}
function stageSummary(jobs:ReadonlyArray<FeedbackJob>){
  if(!jobs.length)return '本轮无任务记录';
  if(jobs.some(job=>['queued','processing'].includes(job.status)))return jobs.some(job=>job.status==='failed')?'进行中，已有失败任务':'进行中';
  if(jobs.some(job=>job.status==='failed'))return jobs.every(job=>job.status==='failed')?'失败':'部分失败';
  if(jobs.every(job=>job.status==='completed'))return '已完成';
  if(jobs.some(job=>job.status==='cancelled'))return '存在已取消任务';
  return '状态待确认';
}
/** Explicit count/status whitelist: never copy report text, results or raw task errors. */
export function buildReportFeedbackDescription(snapshot:ReportFeedbackSnapshot){
  const statuses:Record<string,string>={uploading:'上传中',queued:'排队中',processing:'处理中',needs_review:'待确认归档',ready:'已归档',failed:'识别失败'};
  const lines=[
    '问题说明：',
    hasReportRecognitionFailure(snapshot.reportStatus,snapshot.jobsLoaded?snapshot.jobs:[])
      ? '这份报告识别或 AI 整理失败，未能得到完整结果，请协助排查。'
      : '这份报告疑似存在指标遗漏或解析不准确，请协助排查。',
    '请补充具体表现（例如第几页、哪些项目未显示），不要填写检查结果或个人信息。',
    '',
    '反馈时的整理情况（自动汇总，可修改）：',
    `- 原件共 ${count(snapshot.pageCount)} 页，报告状态：${statuses[snapshot.reportStatus]||'待确认'}。`,
    `- 当前已保存 ${count(snapshot.savedIndicators)} 项指标，其中 ${count(snapshot.trendIndicators)} 项可用于趋势、${count(snapshot.reviewIndicators)} 项待核对。`,
  ];
  if(snapshot.jobsLoaded){
    const ai=snapshot.jobs.filter(job=>job.jobType==='ai_extract');
    lines.push(`- 最近一轮任务：OCR 识别：${stageSummary(snapshot.jobs.filter(job=>job.jobType==='ocr'))}；AI 整理：${stageSummary(ai)}。`);
    const reasons=[...new Set(snapshot.jobs.flatMap(job=>{
      if(job.status!=='failed'||!job.errorCode)return [];
      const label=processingCodeLabel(job.errorCode);
      return typeof label==='string'&&label!==job.errorCode?[label]:[];
    }))];
    if(reasons.length)lines.push(`- 任务提示：${reasons.join('；')}。`);
    const unmatched=ai.filter(job=>job.status==='completed').reduce((total,job)=>total+count(job.unmatchedCandidates||0),0);
    if(unmatched)lines.push(`- 该轮整理记录有 ${unmatched} 个原文候选未完成匹配；这是历史任务记录，不等于当前仍缺少 ${unmatched} 项指标。`);
  }else lines.push('- 整理任务记录尚未加载完成，本次未附任务统计。');
  lines.push('','可通过“添加附件”选择相关报告页或设备图片，并使用附件上的“涂鸦 / 打码”遮挡隐私信息。');
  return lines.join('\n');
}

/** Decode and export pixels only; never hand the original file to feedback upload. */
export async function prepareReportFeedbackImage(blob: Blob | string, page: number, rotation = 0): Promise<File> {
  if (typeof blob !== 'string' && !['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) throw new Error('报告页未能转换为图片，请重试');
  const direct = typeof blob === 'string';
  const url = direct ? blob : URL.createObjectURL(blob);
  if (direct && new URL(url,location.href).origin !== location.origin) throw new Error('报告页地址无效');
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        image.onload = image.onerror = null;
        if (error) reject(error); else resolve();
      };
      const timer = setTimeout(() => finish(new Error('报告图片加载超时，请重试')), 15_000);
      // Register handlers before assigning src. Embedded browsers may not
      // expose decode(), or may reject it despite a successful image load.
      image.onload = () => finish();
      image.onerror = () => finish(new Error('报告图片加载失败，请重试'));
      image.src = url;
      if (image.complete && image.naturalWidth) finish();
    });
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > (direct ? 48_000_000 : 16_000_000) || Math.max(image.naturalWidth, image.naturalHeight) > 8192) {
      throw new Error('报告页尺寸过大，请先裁剪为相关区域后通过普通反馈添加');
    }
    const canvas = document.createElement('canvas');
    const angle = ((rotation % 360) + 360) % 360;
    if (![0,90,180,270].includes(angle)) throw new Error('报告页旋转角度无效');
    canvas.width = angle % 180 ? image.naturalHeight : image.naturalWidth;
    canvas.height = angle % 180 ? image.naturalWidth : image.naturalHeight;
    const scale = direct ? Math.min(1, 2560 / Math.max(canvas.width,canvas.height)) : 1;
    canvas.width = Math.max(1,Math.round(canvas.width*scale));
    canvas.height = Math.max(1,Math.round(canvas.height*scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器无法处理图片');
    context.translate(canvas.width / 2, canvas.height / 2);
    if(scale!==1) context.scale(scale,scale);
    context.rotate(angle * Math.PI / 180);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
    try {
      const result = await new Promise<Blob | null>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('报告图片导出超时，请重试')),15000);
        canvas.toBlob(value=>{clearTimeout(timer);resolve(value);},direct?'image/jpeg':'image/png',0.94);
      });
      if (!result?.size || result.size > 10 * 1024 * 1024) throw new Error('图片超过 10 MB 或导出失败，请裁剪后重试');
      return new File([result], `feedback-page-${page}.${result.type==='image/jpeg'?'jpg':'png'}`, {type:result.type});
    } finally {canvas.width = canvas.height = 1;}
  } finally { if(!direct) URL.revokeObjectURL(url); }
}
