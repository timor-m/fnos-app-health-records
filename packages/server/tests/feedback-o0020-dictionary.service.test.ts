import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests,getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations,normalizeObservation} from '../services/indicator-normalization.service';

const aliases=[
  ['嗜酸性粒细胞比率','cbc_eosinophil_percentage','%','血常规'],
  ['嗜碱性粒细胞比率','cbc_basophil_percentage','%','血常规'],
  ['嗜碱性粒细胞绝对数','cbc_basophil_count','10^9/L','血常规'],
  ['单核细胞绝对数','cbc_monocyte_count','10^9/L','血常规'],
  ['红细胞体积分布变异系数','cbc_rdw_cv','%','血常规'],
  ['中性粒细胞绝对数','cbc_neutrophil_count','10^9/L','血常规'],
  ['嗜酸性粒细胞绝对数','cbc_eosinophil_count','10^9/L','血常规'],
  ['淋巴细胞绝对数','cbc_lymphocyte_count','10^9/L','血常规'],
  ['胃蛋白酶原I/胃蛋白酶原II','laboratory_pepsinogen_ratio',null,'胃功能'],
  ['胆碱脂酶','laboratory_cholinesterase','U/L','生化'],
  ['游离前列腺特异抗原','tumor_psa_free','ng/mL','肿瘤标志物'],
] as const;

test('O0020 aliases backfill existing observations without merging counts, percentages, concentrations or ratio identities',()=>{
  const previous=process.env.STORAGE_DIR,storage=mkdtempSync(join(tmpdir(),'o0020-dictionary-'));process.env.STORAGE_DIR=storage;
  try{
    const db=getDatabase();
    db.exec("INSERT INTO users(id,display_name) VALUES('o20-owner','Synthetic'); INSERT INTO health_members(id,display_name,created_by) VALUES('o20-member','Synthetic','o20-owner'); INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('o20-report','o20-member','o20-owner','Synthetic','laboratory','ready')");
    const base={id:'o20-row',reportId:'o20-report',itemName:'Synthetic',itemCode:null,normalizedName:null,resultText:'1.25',numericValue:1.25,unit:null as string|null,referenceText:null,sectionName:'血常规',reportType:'laboratory',hospitalName:null,performingDepartment:null,reportingDepartment:null};
    for(const [index,[itemName,key,unit,sectionName]] of aliases.entries()){
      assert.notEqual(normalizeObservation({...base,itemName,unit,sectionName}).canonicalKey,key,itemName);
      db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,unit,section_name) VALUES(?,'o20-report',?,'1.25',1.25,?,?)").run(`o20-${index}`,itemName,unit,sectionName);
    }
    const raw=()=>db.prepare('SELECT id,item_name,result_text,numeric_value,unit,section_name FROM observations ORDER BY id').all();
    const before=raw();installRemoteDictionarySnapshotForTests();
    for(const [itemName,key,unit,sectionName] of aliases){
      const result=normalizeObservation({...base,itemName,unit,sectionName});
      assert.equal(result.canonicalKey,key,itemName);assert.ok(['high','medium'].includes(result.quality),itemName+' '+result.matchReason);
      for(const wrongUnit of [key.endsWith('_count')?'%':'10^9/L','mmol/24h']){
        const wrong=normalizeObservation({...base,itemName,unit:wrongUnit,sectionName});
        assert.ok(wrong.canonicalKey!==key||['low','excluded'].includes(wrong.quality),itemName+' '+wrongUnit);
      }
      const wrongSpecimen=normalizeObservation({...base,itemName,unit,sectionName:'尿液检验'});
      assert.ok(wrongSpecimen.canonicalKey!==key||['low','excluded'].includes(wrongSpecimen.quality),itemName+' specimen');
    }
    for(const [itemName,key,unit,sectionName] of [
      ['红细胞分布宽度标准差','cbc_rdw_sd','fL','血常规'],
      ['胃蛋白酶原I','laboratory_pepsinogen_i','ng/mL','胃功能'],
      ['胃蛋白酶原II','laboratory_pepsinogen_ii','ng/mL','胃功能'],
      ['总前列腺特异性抗原','tumor_psa_total','ng/mL','肿瘤标志物'],
      ['红细胞比积','cbc_hct','L/L','血常规'],
    ] as const)assert.equal(normalizeObservation({...base,itemName,unit,sectionName}).canonicalKey,key,itemName);
    backfillBuiltinIndicatorNormalizations();
    for(const [index,[,key]] of aliases.entries())assert.equal(db.prepare('SELECT canonical_key FROM observation_normalizations WHERE observation_id=?').get(`o20-${index}`)?.canonical_key,key);
    assert.deepEqual(raw(),before);
  }finally{closeDatabaseForTests();if(previous===undefined)delete process.env.STORAGE_DIR;else process.env.STORAGE_DIR=previous;rmSync(storage,{recursive:true,force:true});}
});
