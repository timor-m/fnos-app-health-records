import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {getDatabase,closeDatabaseForTests} from '../database/client';
import {rebuildOcrPages,buildAiExtractionPlan,localObservationsForLine} from '../services/ai-input-planner.service';
import {normalizeOcrTableHeader} from '../services/ocr-table-columns';
import {executeAiExtractionPlan} from '../services/ai-extraction-orchestrator.service';
import {normalizeAiExtraction,aiExtractionPromptVersion,type AiExecutor} from '../services/ai-extraction.service';
import {cleanIndicatorName} from '../utils/indicator-name';
import {qualitativeLabCells,qualitativeLabRows} from './fixtures/qualitative-lab-table';

async function withReport(run:()=>void|Promise<void>) {
  const previous=process.env.STORAGE_DIR;const directory=mkdtempSync(join(tmpdir(),'qualitative-lab-'));process.env.STORAGE_DIR=directory;
  try {
    const db=getDatabase();db.exec(`INSERT INTO users(id,display_name) VALUES('owner','Synthetic');
      INSERT INTO health_members(id,display_name,created_by) VALUES('member','Synthetic','owner');
      INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('report','member','owner','Synthetic','laboratory','processing');
      INSERT INTO report_pages(id,report_id,page_number,original_name,mime_type,storage_path,file_size,sha256) VALUES('page','report',1,'synthetic.png','image/png','synthetic.png',1,'synthetic');
      INSERT INTO processing_jobs(id,report_id,page_id,job_type,status,pipeline_version,deduplication_key) VALUES('ocr','report','page','ocr','completed','synthetic','ocr'),('ai','report',NULL,'ai_extract','processing','synthetic','ai');
      INSERT INTO app_settings(setting_key,value_json) VALUES('ai.provider','{"extractionDepth":"overview"}');`);
    const cells=qualitativeLabCells();db.prepare("INSERT INTO ocr_results(id,job_id,page_id,engine,model_version,lines_json,text_length) VALUES('ocr-result','ocr','page','synthetic','synthetic',?,?)").run(JSON.stringify(cells),cells.reduce((sum,c)=>sum+c.text.length,0));
    await run();
  } finally {closeDatabaseForTests();if(previous===undefined)delete process.env.STORAGE_DIR;else process.env.STORAGE_DIR=previous;rmSync(directory,{recursive:true,force:true});}
}
function rebuilt(cells=qualitativeLabCells()) {return rebuildOcrPages([{pageId:'page',pageNumber:1,linesJson:JSON.stringify(cells)}])[0];}
const name=(value:string)=>cleanIndicatorName(value,{tableOrdinal:true}).name;

test('qualified name headers and perspective rows recover qualitative values, empty columns and source ownership after model failure',()=>withReport(()=>{
  assert.equal(normalizeOcrTableHeader('项目名称（英文缩写）'),'项目名称');
  assert.equal(normalizeOcrTableHeader('尿蛋白(PRO)'),'尿蛋白(PRO)');
  const page=rebuilt();const facts=page.lines.flatMap(localObservationsForLine);
  assert.equal(facts.length,16);assert.equal(page.candidateRowCount,16);
  qualitativeLabRows.forEach((expected,index)=>{
    const fact=facts.find(f=>name(f.itemName)===expected.name);assert.ok(fact,expected.name);
    assert.equal(fact.resultText,expected.result);assert.equal(fact.numericValue,index===0?6.4:index===3?1.018:null);
    assert.equal(fact.unit,expected.unit||null);assert.equal(fact.referenceText,expected.reference);
    assert.ok(fact.sourceMap.result.sourceLineIds.includes('result-'+index));
    assert.ok(!fact.sourceMap.result.sourceLineIds.includes('reference-'+index));
    if(expected.unit){assert.equal(fact.unit,expected.unit);assert.ok(fact.sourceMap.unit?.sourceLineIds.includes('unit-'+index));}
    assert.ok(!fact.sourceText.includes('合成人员'));assert.ok(!fact.sourceText.includes('2026-01-02'));
  });
}));

test('missing, conflicting and low-confidence results remain unresolved without contaminating adjacent rows or borrowing a reference',()=>withReport(()=>{
  for(const variant of ['missing','conflicting','weak'] as const){
    let cells=qualitativeLabCells();
    if(variant==='missing')cells=cells.filter(c=>c.id!=='result-6');
    if(variant==='conflicting'){const value=cells.find(c=>c.id==='result-6')!;cells.push({...value,id:'conflict',text:'阳性(+)'});}
    if(variant==='weak')cells.find(c=>c.id==='result-6')!.confidence=.4;
    const page=rebuilt(cells);const facts=page.lines.flatMap(localObservationsForLine);
    assert.equal(facts.length,15,variant);assert.ok(!facts.some(f=>name(f.itemName)==='尿胆红素(BIL)'),variant);
    const unresolved=page.lines.find(l=>l.sourceLineIds.includes('name-6'));assert.ok(unresolved?.candidate,variant);assert.equal(unresolved.localObservations.length,0);
    assert.ok(facts.some(f=>name(f.itemName)==='尿酮体(KET)'));
  }
}));

test('history columns and shared-code hints never create a guessed current result',()=>withReport(()=>{
  const cells=qualitativeLabCells();cells.find(c=>c.id==='header-2')!.text='上次结果';
  assert.ok(!rebuilt(cells).lines.some(l=>l.projectHeaderCells&&!l.tableStructureUnsafe&&l.localObservations.length));
  assert.equal(normalizeOcrTableHeader('项目名称(未知限定)'),'项目名称(未知限定)');
}));

test('perspective recalibration rechecks result uniqueness instead of promoting a newly conflicting cell',()=>withReport(()=>{
  const cells=qualitativeLabCells();const last=cells.find(c=>c.id==='result-15')!;
  cells.push({...last,id:'perspective-conflict',text:'阳性(+)',box:last.box.map((value,index)=>index%2?value-8:value)});
  const page=rebuilt(cells);const facts=page.lines.flatMap(localObservationsForLine);
  assert.equal(facts.length,15);
  assert.ok(!facts.some(f=>name(f.itemName)==='尿沉渣镜检管形(CAST/LPF)'));
  assert.ok(page.lines.some(line=>line.candidate&&line.sourceLineIds.includes('name-15')&&!line.localObservations.length));
}));

test('overview and detailed execution retain all verified text findings even if AI omits them, without supplement calls',()=>withReport(async()=>{
  let calls=0;
  const executor:AiExecutor=async()=>{calls++;const normalized=normalizeAiExtraction({reportType:'laboratory',observations:[]});return {...normalized,provider:'synthetic',model:'synthetic',promptVersion:'synthetic',rawResponseJson:'{}',promptTokens:0,completionTokens:0,elapsedMs:0};};
  for(const depth of ['overview','detailed']){
    getDatabase().prepare("UPDATE app_settings SET value_json=? WHERE setting_key='ai.provider'").run(JSON.stringify({extractionDepth:depth}));
    const before=calls;const result=await executeAiExtractionPlan('ai','report',executor);
    assert.equal(result.result.fields.observations.length,16,depth);
    assert.equal(result.unmatchedCandidates,0,depth);assert.equal(result.result.recovery?.supplementUnits,0,depth);
    assert.equal(calls-before,result.plan.units.filter(u=>u.unitType!=='supplement').length);
  }
  assert.equal(buildAiExtractionPlan('report').pages[0].localObservationCount,16);
}));

test('an unresolved qualitative row is audited as partial in overview and retained without repeated calls on resume',()=>withReport(async()=>{
  const cells=qualitativeLabCells().filter(c=>c.id!=='result-6');
  getDatabase().prepare("UPDATE ocr_results SET lines_json=? WHERE id='ocr-result'").run(JSON.stringify(cells));
  let calls=0;
  const executor:AiExecutor=async()=>{calls++;return {...normalizeAiExtraction({reportType:'laboratory',observations:[]}),provider:'synthetic',model:'synthetic',promptVersion:aiExtractionPromptVersion,rawResponseJson:'{}',promptTokens:0,completionTokens:0,elapsedMs:0};};
  const first=await executeAiExtractionPlan('ai','report',executor);
  assert.equal(first.result.fields.observations.length,15);
  assert.equal(first.unmatchedCandidates,1);assert.ok(first.warningUnits>0);
  assert.equal(first.result.recovery?.supplementUnits,0);
  const unresolved=getDatabase().prepare("SELECT source_line_ids_json AS ids,status FROM ai_extraction_candidates WHERE job_id='ai' AND status='unresolved'").all();
  assert.equal(unresolved.length,1);assert.ok(JSON.parse(String(unresolved[0].ids)).includes('name-6'));
  assert.equal(getDatabase().prepare("SELECT COUNT(*) AS n FROM ai_extraction_units WHERE job_id='ai' AND status='warning'").get()!.n,first.warningUnits);
  const previousCalls=calls;const resumed=await executeAiExtractionPlan('ai','report',executor);
  assert.equal(resumed.unmatchedCandidates,1);assert.equal(calls,previousCalls);
}));
