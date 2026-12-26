import type { AiObservation, OriginalReadIssue } from "./ai-extraction.service";
import { getDatabase } from "../database/client";
import { parseExactMeasurement } from "../utils/measurement-bound";
import { unitFromResultCell } from "./measurement-units.service";

/** Strict comparison only. Never rescale a value or infer a unit from a reference range. */
type Reading = {resultText:string; numericValue:number|null; unit:string|null};
const compact = (text:string) => text.normalize("NFKC").replace(/\s+/g,"");
export function readingUnit(value:string|null|undefined) {
  return compact((value || "").replace(/10([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/gu,"10^$1"))
    .replace(/(^|\/)([munμdp]?)l(?=$|[/.·])/gu,"$1$2L")
    .replace(/^([×x*])(?=10\^)/,"");
}
const numeric = /^(<=|>=|≤|≥|<|>)?([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/;
const bound = (text:string) => text.replace(/^<=/,"≤").replace(/^>=/,"≥");

export function splitReading<T extends Reading>(row:T, knownUnit?:string|null):T {
  const raw = row.resultText.replace(/10([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/gu,"10^$1").normalize("NFKC").trim();
  const arrow = raw.match(/[↑↓⬆⬇▲▼]/u)?.[0];
  const cleaned = raw.replace(/^[↑↓⬆⬇▲▼]\s*/u,"");
  const prefix = cleaned.match(/^(<=|>=|≤|≥|<|>)?\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))/);
  if (!prefix) return row;
  const comparator = prefix[1] || "";
  const unit = row.unit || knownUnit || unitFromResultCell(cleaned);
  const exact = parseExactMeasurement(cleaned.slice(comparator.length).trim(),unit || null,readingUnit);
  if (exact === null || exact !== Number(prefix[2]) || (row.numericValue !== null && exact !== row.numericValue)) return row;
  const suffix = cleaned.slice(prefix[0].length).replace(/[↑↓⬆⬇▲▼]/gu,"").trim();
  return {...row, resultText:comparator+prefix[2], unit:row.unit || (suffix && readingUnit(suffix) === readingUnit(unit) ? unit : null),
    ...(arrow && "abnormalFlag" in row && !row.abnormalFlag
      ? {abnormalFlag:/[↑⬆▲]/.test(arrow) ? "high" : "low"} : {})};
}

export function sameReading(a:Reading,b:Reading) {
  const x = splitReading(a,b.unit), y = splitReading(b,a.unit);
  if (x.unit && y.unit && readingUnit(x.unit)!==readingUnit(y.unit)) return false;
  const left = bound(compact(x.resultText)), right = bound(compact(y.resultText));
  if (x.numericValue !== null && y.numericValue !== null && x.numericValue !== y.numericValue) return false;
  if (left === right) return true;
  const l = left.match(numeric), r = right.match(numeric);
  return !!l && !!r && l[1] === r[1] && Number(l[2]) === Number(r[2]) &&
    (x.numericValue === null || Number(l[2]) === x.numericValue) &&
    (y.numericValue === null || Number(r[2]) === y.numericValue);
}

export function directBudget(rowCount:number, characters:number, dense:boolean) {
  const estimate = Math.max(rowCount * 440, Math.ceil(characters * 2.5));
  const cap = Number(process.env.AI_MAX_OUTPUT_TOKENS);
  return Math.min(Number.isSafeInteger(cap) && cap >= 1024 ? cap : 24576,
    Math.max(dense ? 16384 : 12288, Math.min(24576,8192+estimate)));
}

const nameKey = (name:string) => compact(name).replace(/^[★☆*]+/,"");
const hasSummaryLabel = (item:AiObservation) => /汇总|总检|摘要|小结|体检结论|综述|健康建议|异常项目|复查建议/.test(
  [item.sectionName,...item.evidence.map(e=>e.quote)].join(" "));

export function summaryPageNumbers(pages: Array<{pageNumber:number; lines:Array<{text:string}>}>) {
  return new Set(pages.filter(page => /汇总|总检|异常结果.{0,6}建议|异常项目/.test(
    page.lines.slice(0,15).map(line=>line.text).join("|")
  )).map(page=>page.pageNumber));
}

/** Suppress a summary only if its result has exactly one compatible detailed source. */
export function preferTableReadings(items:AiObservation[], summaryPages = new Set<number>()) {
  const isSummary = (item:AiObservation) => hasSummaryLabel(item) ||
    item.evidence.some(e=>e.imageOnly && e.pageNumber != null && summaryPages.has(e.pageNumber));
  const detail = items.filter(x=>!isSummary(x) && x.evidence.some(e=>e.visionRegion?.sourceLineIds.length && !e.imageOnly));
  return items.filter(x=>{
    if (!isSummary(x)) return true;
    const matches=detail.filter(y=>{
      if (nameKey(x.itemName)!==nameKey(y.itemName) || !sameReading(x,y) ||
          x.measurementLaterality!==y.measurementLaterality || x.measurementSite!==y.measurementSite ||
          x.examinationModality!==y.examinationModality || (x.method && y.method && x.method!==y.method)) return false;
      return (["timeText","specimen","method","sampledAt","examinedAt","issuedAt"] as const).every(k=>
        !x.examination?.[k] || x.examination[k]===y.examination?.[k]);
    });
    return matches.length!==1;
  });
}

/** Re-reading a populated report is a comparison. Keep every published ID and its review links. */
export function compareExistingReadings(reportId:string,jobId:string) {
  const db=getDatabase();
  if (db.prepare("SELECT 1 FROM processing_jobs WHERE id=? AND pipeline_version='page-append-v1'").get(jobId) ||
      db.prepare("SELECT 1 FROM report_page_appends WHERE report_id=? AND published=1 AND result_version IS NULL AND state='ocr_only'").get(reportId)) return null;
  const existing=db.prepare(`SELECT item_name AS name, result_text AS resultText, numeric_value AS numericValue,
    unit, evidence_json AS evidence FROM observations WHERE report_id=?`).all(reportId) as Array<Reading & {name:string;evidence:string}>;
  if (!existing.length) return null;
  const rows=existing.map(row=>{
    let pages:number[]=[];
    try { pages=JSON.parse(row.evidence).map((e:{pageNumber:number})=>e.pageNumber); } catch { /* require review */ }
    return {...row,pages};
  });
  return (items:AiObservation[]):OriginalReadIssue[] => items.flatMap(item=>{
    const source=item.evidence[0];
    const matches=rows.filter(old=>nameKey(old.name)===nameKey(item.itemName)
      && old.pages.includes(source?.pageNumber) && sameReading(old,item)
      && readingUnit(old.unit)===readingUnit(item.unit));
    if (matches.length===1) return [];
    return [{area:source?.imageOnly?source.visionRegion:undefined,lineIds:source?.visionRegion?.sourceLineIds || [],reason:"proposal" as const,
      candidate:{itemName:item.itemName,resultText:item.resultText,unit:item.unit}}];
  });
}
