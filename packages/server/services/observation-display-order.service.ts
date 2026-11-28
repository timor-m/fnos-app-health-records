import {createError} from 'h3';
import {getDatabase,runInTransaction} from '../database/client';
import type {RequestUser} from '../domain/request-user';
import {createId} from '../utils/identifier';
import {observationSourceKey,type EditableObservationFields} from './observation-field-overrides.service';
import {assertObservationReportIdle} from './observation-batch-review.service';

export const observationDisplayOrderKey='observation_display_order';
type StoredOrder={revision:string;pages:Record<string,string[]>};

function storedOrder(reportId:string):StoredOrder|null {
  const row=getDatabase().prepare('SELECT value_json FROM report_field_overrides WHERE report_id=? AND field_key=?').get(reportId,observationDisplayOrderKey);
  try {
    const value=JSON.parse(String(row?.value_json||'null'));
    return value&&typeof value.revision==='string'&&value.pages&&typeof value.pages==='object'&&!Array.isArray(value.pages)?value:null;
  } catch {return null;}
}

function observationAnchors(reportId:string) {
  const db=getDatabase();
  const pages=db.prepare('SELECT id,page_number AS number FROM report_pages WHERE report_id=?').all(reportId);
  const rows=db.prepare(`SELECT o.id,o.section_name AS sectionName,o.item_code AS itemCode,o.item_name AS itemName,
    o.unit,o.method,o.measurement_site AS measurementSite,o.measurement_laterality AS measurementLaterality,
    o.examination_modality AS examinationModality,o.evidence_json AS evidenceJson,v.source_key AS sourceKey
    FROM observations o LEFT JOIN observation_field_overrides v ON v.observation_id=o.id WHERE o.report_id=?`).all(reportId);
  return rows.map(row=>{
    let evidence:Array<{pageId?:string;pageNumber?:number;quote?:string}>=[];
    try{const value=JSON.parse(String(row.evidenceJson));if(Array.isArray(value))evidence=value;}catch{/* Unlocated rows keep their own group. */}
    const first=evidence[0];
    const page=first?.pageId?pages.find(p=>p.id===first.pageId):pages.find(p=>p.number===first?.pageNumber);
    return {id:String(row.id),pageId:page?String(page.id):'unpaged',
      key:String(row.sourceKey||observationSourceKey({...row,evidence} as unknown as EditableObservationFields & {evidence:typeof evidence},reportId))};
  });
}

export function readObservationDisplayOrder(reportId:string) {
  const saved=storedOrder(reportId);
  const pages:Record<string,string[]>={};
  if(saved){
    const anchors=observationAnchors(reportId);
    for(const [page,keys] of Object.entries(saved.pages)){
      if(!Array.isArray(keys)||!keys.every(key=>typeof key==='string'))continue;
      // Reparse may replace ids. Reattach only a unique, unchanged source in the same page.
      const ids=keys.flatMap(key=>{
        const matches=anchors.filter(item=>item.pageId===page&&item.key===key);
        return matches.length===1?[matches[0].id]:[];
      });
      if(ids.length)pages[page]=[...new Set(ids)];
    }
  }
  return {pages,revision:saved?.revision||null};
}

export function saveObservationDisplayOrder(user:RequestUser,reportId:string,input:Record<string,unknown>) {
  const db=getDatabase();
  runInTransaction(db,()=>{
    const report=assertObservationReportIdle(user,reportId);
    const old=storedOrder(reportId);
    if(!Number.isSafeInteger(input.expectedSourceVersion)||input.expectedSourceVersion!==report.version
      || input.expectedOrderRevision!==(old?.revision||null)) {
      throw createError({statusCode:409,statusMessage:'报告或显示顺序已更新，请刷新后重新调整'});
    }
    if(!input.pages||typeof input.pages!=='object'||Array.isArray(input.pages))throw createError({statusCode:400,statusMessage:'页内顺序格式无效'});
    const anchors=observationAnchors(reportId);
    const pageIds=db.prepare('SELECT id FROM report_pages WHERE report_id=?').all(reportId).map(p=>String(p.id));
    const pages:Record<string,string[]>=Object.create(null);
    for(const [page,ids] of Object.entries(input.pages)){
      if((page!=='unpaged'&&!pageIds.includes(page))||!Array.isArray(ids)
        || ids.some(id=>typeof id!=='string')||new Set(ids).size!==ids.length) {
        throw createError({statusCode:400,statusMessage:'只能调整此报告同一页内的指标顺序'});
      }
      if(!ids.length)continue; // Empty page order means restore automatic order.
      const current=anchors.filter(a=>a.pageId===page);
      if(ids.length!==current.length||ids.some(id=>!current.some(a=>a.id===id)))throw createError({statusCode:409,statusMessage:'该页指标已变化，请刷新后重新调整'});
      if(new Set(current.map(a=>a.key)).size!==current.length)throw createError({statusCode:409,statusMessage:'该页存在无法区分的来源，请先核对指标来源'});
      pages[page]=ids.map(id=>current.find(a=>a.id===id)!.key);
    }
    db.prepare(`INSERT INTO report_field_overrides(id,report_id,field_key,value_json,updated_by)
      VALUES(?,?,?,?,?) ON CONFLICT(report_id,field_key) DO UPDATE SET value_json=excluded.value_json,
      updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`).run(createId('order'),reportId,observationDisplayOrderKey,
      JSON.stringify({revision:createId('order-revision'),pages}),user.id);
    db.prepare(`INSERT INTO audit_logs(id,actor_user_id,action,target_type,target_id,detail_json)
      VALUES(?,?,'report.observation_order','report',?,?)`).run(createId('audit'),user.id,reportId,
        JSON.stringify({memberId:report.memberId,reportId,pageCount:Object.keys(pages).length}));
    // Display metadata has its own revision; clinical source_version stays unchanged.
  });
}
