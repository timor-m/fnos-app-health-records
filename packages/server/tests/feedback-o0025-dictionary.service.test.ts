import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests,getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations,normalizeObservation} from '../services/indicator-normalization.service';

test('O0025 exact aliases backfill while preserving eye side, correction and antibody class',()=>{
 const previous=process.env.STORAGE_DIR;process.env.STORAGE_DIR=mkdtempSync(join(tmpdir(),'o0025-dictionary-'));
 try{
  const db=getDatabase();db.exec("INSERT INTO users(id,display_name) VALUES('o25-owner','Synthetic'); INSERT INTO health_members(id,display_name,created_by) VALUES('o25-member','Synthetic','o25-owner'); INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('o25-report','o25-member','o25-owner','Synthetic','laboratory','ready')");
  const base={id:'o25-row',reportId:'o25-report',itemCode:null,normalizedName:null,resultText:'0.75',numericValue:0.75 as number|null,unit:null as string|null,referenceText:null,reportType:'laboratory',hospitalName:null,performingDepartment:null,reportingDepartment:null};
  const approved=[
   {itemName:'矫正视力-右眼',key:'vision_corrected_right',sectionName:'眼科',resultText:'0.75',numericValue:0.75},
   {itemName:'矫正视力-左眼',key:'vision_corrected_left',sectionName:'眼科',resultText:'0.75',numericValue:0.75},
   {itemName:'EB病毒衣壳抗原IgA抗体',key:'infectious_ebv_vca_iga',sectionName:'血清学',resultText:'阴性',numericValue:null},
  ];
  for(const [index,item] of approved.entries()){
   assert.notEqual(normalizeObservation({...base,...item}).canonicalKey,item.key);
   db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,section_name) VALUES(?,'o25-report',?,?,?,?)").run(`o25-${index}`,item.itemName,item.resultText,item.numericValue,item.sectionName);
  }
  const raw=()=>db.prepare('SELECT id,report_id,item_name,item_code,result_text,numeric_value,unit,reference_text,abnormal_flag,section_name,evidence_json FROM observations ORDER BY id').all();const before=raw();
  installRemoteDictionarySnapshotForTests();
  for(const item of approved){
   const result=normalizeObservation({...base,...item});assert.equal(result.canonicalKey,item.key,item.itemName);
   if(item.numericValue===null)assert.equal(result.quality,'excluded');else assert.ok(['high','medium'].includes(result.quality));
  }
  backfillBuiltinIndicatorNormalizations();
  for(const [index,item] of approved.entries())assert.equal(db.prepare('SELECT canonical_key FROM observation_normalizations WHERE observation_id=?').get(`o25-${index}`)?.canonical_key,item.key);
  assert.deepEqual(raw(),before);
  for(const [itemName,key,unit,sectionName] of [
   ['红细胞平均体积','cbc_mcv','fL','血常规'],['肺-呼吸频率','vital_respiratory_rate','次/分','一般检查'],
   ['甲胎蛋白(定量)','tumor_afp','ng/mL','肿瘤标志物'],['有核红细胞绝对值','cbc_nucleated_rbc_count','10^9/L','血常规'],
   ['平均血红蛋白含量','cbc_mch','pg','血常规'],['淋巴细胞百分数','cbc_lymphocyte_percentage','%','血常规'],
   ['单核细胞百分数','cbc_monocyte_percentage','%','血常规'],['总前列腺特异性抗原','tumor_psa_total','ng/mL','肿瘤标志物'],
   ['游离前列腺特异性抗原','tumor_psa_free','ng/mL','肿瘤标志物'],['癌胚抗原(定量)','tumor_cea','ng/mL','肿瘤标志物'],
  ])assert.equal(normalizeObservation({...base,itemName,unit,sectionName}).canonicalKey,key,itemName);
  for(const itemName of ['EB病毒衣壳抗原IgG抗体','EB病毒衣壳抗原IgM抗体','EB病毒早期抗原IgA抗体'])assert.notEqual(normalizeObservation({...base,itemName,sectionName:'血清学',resultText:'阴性',numericValue:null}).canonicalKey,'infectious_ebv_vca_iga',itemName);
  for(const [name,key] of [['右眼裸眼视力','vision_corrected_right'],['左眼裸眼视力','vision_corrected_left']])assert.notEqual(normalizeObservation({...base,itemName:name,sectionName:'眼科'}).canonicalKey,key);
  for(const itemName of ['QT/QTc','有效次数','中位数','碳14尿素呼气试验','脉搏肺-呼吸频率','内脏脂肪等级','眼睑','既往史','其他'])assert.equal(normalizeObservation({...base,itemName,sectionName:'体检'}).canonicalKey,null,itemName);
 }finally{const storage=process.env.STORAGE_DIR!;closeDatabaseForTests();if(previous===undefined)delete process.env.STORAGE_DIR;else process.env.STORAGE_DIR=previous;rmSync(storage,{recursive:true,force:true});}
});
