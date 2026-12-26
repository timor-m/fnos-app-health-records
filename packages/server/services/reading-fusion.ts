import {sourceRegion,type SourceRegion} from '../../shared/source-region';
import type {PlannedOcrLine} from './ai-input-planner.service';
import type {AiObservation,OriginalReadIssue} from './ai-extraction.service';
import {sameReading,readingUnit} from './original-reading';

// Model coordinates are always relative to the transmitted crop, never OCR pixel coordinates.
export function modelArea(value:unknown,band?:'top'|'bottom',rotation=0):SourceRegion|null {
  if(!Array.isArray(value)||value.length!==4||!value.every(Number.isInteger))return null;
  const crop=sourceRegion({box:value.map(n=>n/1000),rotation});
  if(!crop)return null;
  const [l,t,r,b]=crop.box;
  if(r-l<.02||b-t<.004||b-t>.25)return null;
  const y=(v:number)=>band?v*.54+(band==='bottom' ? .46 : 0):v;
  return sourceRegion({box:[l,y(t),r,y(b)],rotation});
}

export function localOnlyReason(lines:PlannedOcrLine[]){
  if(lines.length<3 || lines.some(l=>l.localObservation || l.localObservations?.length ||
    l.localObservationCandidates?.length || l.candidateKind || l.tableStructureUnsafe))return;
  const text=lines.map(l=>l.text.trim()).join('\n');
  const head=lines.slice(0,12).map(l=>l.text.replace(/\s/g,'')).join('\n');
  if(text.length<60 || /\d[.．]\d|[↑↓]|阳性|阴性|检查所见|诊断[:：]|参考区间|采样时间|mmol|mg\/|超声提示/i.test(text))return;
  if(/^(?:报告|体检报告)?目录$/m.test(head) && /结果|建议|章节|页码/.test(text))return 'directory';
  if(/^(?:报告阅读指南|报告阅读说明|体检报告阅读说明|报告使用说明|隐私声明|免责声明|查阅指南)$/m.test(head)
     && !/检查结果|临床诊断|异常项目|检查结论/.test(text))return 'guide';
}

// A same-row name/value pair can survive OCR column reconstruction failure.
// Require a unique, immediate result cell; never search the reference column for a matching number.
export function exactCells(lines:PlannedOcrLine[], item:AiObservation){
  const key=(s:string)=>s.normalize('NFKC').replace(/\s+/g,'');
  const matches=lines.flatMap(line=>{
    if(line.ocrResultAmbiguous || line.tableStructureUnsafe || line.lowConfidenceFields?.length ||
      line.boundary || line.localObservations?.length || line.localObservation || line.localObservationCandidates?.length)return [];
    const cells=line.sourceCells||[];
    return cells.flatMap((cell,i)=>{
      const result=cells[i+1];
      if(key(cell.text)!==key(item.itemName)||!result || !cell.sourceLineIds.length || !result.sourceLineIds.length ||
         !sameReading(item,{resultText:result.text,numericValue:null,unit:item.unit}) ||
         !item.evidence.some(e=>key(e.quote).replace(/[|｜]/g,'').includes(key(cell.text+result.text)))) return [];
      return [{...line,sourceLineIds:[...new Set([...cell.sourceLineIds,...result.sourceLineIds])]}];
    });
  });
  return matches.length===1 ? matches[0] : null;
}

export function visualHint(region?:{candidateId?:string;box?:unknown}){
  const id=region?.candidateId;
  if(!id || !/^visual:(0|90|180|270)$/.test(id))return null;
  return sourceRegion({box:region?.box,rotation:Number(id.split(':')[1])});
}

// A geometric match only groups evidence for manual review. It cannot promote
// a vision-only value to a verified reading or resolve a clinical name conflict.
export function alignReviewEvidence(
  issues:OriginalReadIssue[], items:AiObservation[], lines:PlannedOcrLine[], width:number, height:number,
){
  if(!(width>0 && height>0))return;
  const pairs=issues.flatMap(issue=>{
    if(issue.reason!=='missing'||!issue.local||!issue.lineIds.length)return [];
    const local=issue.local;
    const refs=lines.filter(l=>issue.lineIds.every(id=>l.sourceLineIds?.includes(id)));
    if(refs.length!==1)return [];
    const rect=refs[0].box;
    if(!Array.isArray(rect)||rect.length!==4||!rect.every(Number.isFinite))return [];
    const row=sourceRegion({box:rect.map((v,i)=>v/(i%2?height:width)),rotation:0});
    if(!row)return [];
    const [x,y,r,b]=row.box;
    return items.flatMap(item=>{
      const ev=item.evidence[0],area=visualHint(ev?.visionRegion);
      if(!ev?.imageOnly||!area||area.rotation!==0||!local.unit ||
        readingUnit(item.unit)!==readingUnit(local.unit)||!sameReading(item,{...local,numericValue:null}))return [];
      const [l,t,right,bottom]=area.box;
      if((y+b)/2<t||(y+b)/2>bottom||Math.min(r,right)-Math.max(x,l)<.6*(r-x))return [];
      return [{issue,item}];
    });
  });
  for(const {issue,item} of pairs){
    if(pairs.filter(p=>p.issue===issue||p.item===item).length!==1)continue;
    issue.reason='aligned';
    issue.area=item.evidence[0].visionRegion;
    issue.candidate={itemName:item.itemName,resultText:item.resultText,unit:item.unit};
  }
}
