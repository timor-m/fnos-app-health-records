import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { memberId,members,session,reports,reportDetail,observations,processes,processDetail,feed,reminders,overview,trendSeries } from './screenshot-data.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const prefix='/app/fnos-app-health-records';
const apiPort=Number(process.env.SCREENSHOT_API_PORT||4885),webPort=Number(process.env.SCREENSHOT_WEB_PORT||4886);
const groups=[{key:'laboratory',name:'检验指标',indicatorCount:14,matchCount:14,configuredIndicatorCount:14,indicatorKeys:trendSeries.map(x=>x.indicatorKey),searchText:'检验',children:[]}];
const section={key:'laboratory',name:'检验指标',sortOrder:0,count:14,pointCount:84,abnormalCount:2,subgroups:[]};
const page=items=>({version:1,status:'ready',desiredRevision:1,groups,sections:[section],items,total:items.length,pointCount:items.length*6,pinnedCount:3,hasMore:false,nextCursor:null});
function reportImage(){return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#fff"/><g font-family="sans-serif" fill="#253e46"><text x="80" y="120" font-size="42">青禾健康中心</text><text x="80" y="185" font-size="32">健康体检 · 检验报告</text><text x="80" y="245" font-size="22" fill="#687b81">林予安　男　36岁　　报告日期：2026-11-26</text><path d="M80 290H1120" stroke="#18a39b" stroke-width="3"/><text x="80" y="345" font-size="24">检验项目</text><text x="650" y="345" font-size="24">结果</text><text x="850" y="345" font-size="24">参考区间</text>${observations.map((o,i)=>`<text x="80" y="${410+i*68}" font-size="23">${o.itemName}</text><text x="650" y="${410+i*68}" font-size="23" fill="${o.abnormalFlag==='normal'?'#253e46':'#bd7340'}">${o.resultText}${o.abnormalFlag==='high'?' ↑':''}</text><text x="850" y="${410+i*68}" font-size="21">${o.referenceText} ${o.unit}</text>`).join('')}<path d="M80 1390H1120" stroke="#d8e4e3"/><text x="80" y="1460" font-size="22" fill="#879491">演示资料 · 所有人物、机构与检验数据均为虚构</text></g></svg>`;}
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://127.0.0.1');const path=url.pathname.replace(`${prefix}/api/`,'').replace(/^\/api\//,'');
 let body={};if(req.method==='POST'||req.method==='PUT'){let raw='';for await(const chunk of req)raw+=chunk;try{body=JSON.parse(raw)}catch{}}
 if(/reports\/.*\/pages\/.*\/(thumbnail|preview|original)/.test(path)){res.writeHead(200,{'content-type':'image/svg+xml'});res.end(reportImage());return;}
 let data;
 if(path==='session')data=session;
 else if(path==='members')data=members;
 else if(path==='account/preferences')data={defaultMemberId:memberId,theme:'light'};
 else if(path==='setup/status')data={guideDismissed:true,ocrInstalled:true,aiConfigured:true,storageConfigured:true};
 else if(path==='overview')data=overview;
 else if(path==='reminders')data=reminders;
 else if(path==='notifications')data=[];
 else if(path==='health-records'){let items=feed;if(url.searchParams.get('category'))items=items.filter(x=>x.category===url.searchParams.get('category'));const offset=Number(url.searchParams.get('cursor')||0);data={items:items.slice(offset,offset+20),hasMore:offset+20<items.length,nextCursor:offset+20<items.length?String(offset+20):null};}
 else if(/^health-records\/documents\/[^/]+$/.test(path)){const id=path.split('/')[2];data={memberId,category:'report',documents:[{id,title:reportDetail(id).title}],detail:reportDetail(id)};}
 else if(path==='health-records/associations')data={memberId,subject:{kind:url.searchParams.get('kind'),id:url.searchParams.get('id')},processes:[processes[0]],records:[],evidence:[]};
 else if(path==='reports/summary')data={totalReports:28,readyReports:28,needsReviewReports:0,processingReports:0,failedReports:0,totalPages:reports.reduce((s,r)=>s+r.pageCount,0),observationCount:168,abnormalObservationCount:16,latestReportIssuedAt:'2026-11-26'};
 else if(path==='reports')data={items:reports,nextCursor:null,hasMore:false};
 else if(/^reports\/[^/]+$/.test(path))data=reportDetail(path.split('/')[1]);
 else if(/reports\/.*\/duplicate-candidates$/.test(path))data={...reportDetail(path.split('/')[1]),duplicateCandidates:[],duplicateSearch:{status:'completed',candidateCount:0}};
 else if(/reports\/.*\/original\/status/.test(path))data={status:'available'};
 else if(/reports\/.*\/notes$/.test(path))data={notes:[],canManage:true};
 else if(/reports\/.*\/page-appends$/.test(path))data=[];
 else if(/reports\/.*\/ocr$/.test(path))data=[];
 else if(path==='jobs')data=[];
 else if(path==='ocr/status')data={available:true,installed:true};
 else if(path==='health-processes')data={items:processes,total:processes.length,hasMore:false,nextCursor:null};
 else if(/^health-processes\/[^/]+$/.test(path))data=processDetail(path.split('/')[1]);
 else if(/health-processes\/.*\/activity/.test(path)){const processId=path.split('/')[1];data={processId,memberId,fingerprint:'demo-v1',care:{data:{processId,memberId,fingerprint:'demo-v1',summaryText:'已整理 6 次检验与复查，完整保留每次检查的原始资料与指标。',summaryReady:true,symptoms:[],medications:[],temperature:null}},observations:{data:{processId,memberId,items:[],total:0,counts:{symptom:0,temperature:0,intake:0},nextCursor:null}},reminders:{data:reminders.slice(0,1)}};}
 else if(/health-processes\/.*\/care/.test(path))data={processId:path.split('/')[1],memberId,fingerprint:'demo-v1',summaryText:'共关联 6 次检验与复查，原件、指标和检查时间已整理。',summaryReady:true,symptoms:[],medications:[],temperature:null};
 else if(/health-processes\/.*\/followups/.test(path))data=reminders.slice(0,1);
 else if(/health-processes\/.*\/observations/.test(path))data={processId:path.split('/')[1],memberId,items:[],total:0,counts:{symptom:0,temperature:0,intake:0},nextCursor:null};
 else if(path==='trends/snapshot'){data={...page([]),total:14,pointCount:84,pinned:page(trendSeries.filter(x=>x.pinned)),firstSection:{...page(trendSeries.filter(x=>!x.pinned)),key:'laboratory'}};}
 else if(path==='trends/snapshot/series')data=page(trendSeries.filter(x=>url.searchParams.get('pin')==='only'?x.pinned:!x.pinned));
 else if(path==='trends/snapshot/status')data={version:1,status:'ready'};
 else if(path==='trends/snapshot/charts')data={version:1,items:(body.keys||[]).map(key=>({key,data:trendSeries.find(x=>x.snapshotKey===key)?.points||[]}))};
 else if(path==='trends/snapshot/details')data={version:1,items:(body.keys||[]).map(key=>({key,data:{excludedPoints:[]}}))};
 else if(path==='maintenance/indicator-normalization/metrics')data={unresolvedCount:0,eligibleCount:168,normalizedCount:168};
 else if(path==='audit/system/client')data=null;
 else {console.log('Unmapped preview API:',req.method,path);data=[];}
 res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({ok:true,data}));
});
await new Promise(resolve=>server.listen(apiPort,'127.0.0.1',resolve));
process.env.APP_PORT=String(apiPort);process.env.WEB_PORT=String(webPort);
const {createServer:createViteServer}=await import('vite');
const vite=await createViteServer({configFile:join(root,'packages/ui/vite.config.ts'),server:{host:'127.0.0.1',port:webPort,proxy:{[`${prefix}/api`]:{target:`http://127.0.0.1:${apiPort}`}}}});
await vite.listen();console.log(`Screenshot-only mock preview: http://127.0.0.1:${webPort}${prefix}/overview`);
async function stop(){await vite.close();server.close();process.exit(0)}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
