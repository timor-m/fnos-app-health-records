import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests, getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations, normalizeObservation} from '../services/indicator-normalization.service';

test('Chinese item identity constrains split codes, independent codes and AI names', () => {
  const previous = process.env.STORAGE_DIR;
  const storage = mkdtempSync(join(tmpdir(), 'indicator-name-identity-'));
  process.env.STORAGE_DIR = storage;
  try {
    const db = getDatabase();
    db.exec("INSERT INTO users(id,display_name) VALUES('identity-owner','Synthetic'); INSERT INTO health_members(id,display_name,created_by) VALUES('identity-member','Synthetic','identity-owner'); INSERT INTO reports(id,member_id,created_by,title,report_type,status) VALUES('identity-report','identity-member','identity-owner','Synthetic','laboratory','ready')");
    const base = {id:'identity-row',reportId:'identity-report',itemName:'红细胞比积Ht',itemCode:null,normalizedName:null,resultText:'0.42',numericValue:0.42,unit:null,referenceText:null,sectionName:'血常规',reportType:'laboratory',hospitalName:null,performingDepartment:null,reportingDepartment:null};
    for (const override of [{},{unit:'L/L'},{unit:'cm'},{itemName:'红细胞比积',itemCode:'HT'},{itemName:'红细胞比积',normalizedName:'身高'},{itemName:'特殊细胞项目Ht'}]) {
      assert.notEqual(normalizeObservation({...base,...override}).canonicalKey,'body_height',JSON.stringify(override));
    }
    for (const itemName of ['红细胞压积Ht','红细胞压积']) {
      assert.equal(normalizeObservation({...base,itemName,itemCode:'HT',normalizedName:'身高',unit:'cm'}).canonicalKey,'cbc_hct');
    }
    for (const itemName of ['HT','Ht','身高Ht','身高']) {
      const row = normalizeObservation({...base,itemName,unit:'cm',sectionName:'一般检查'});
      assert.equal(row.canonicalKey,'body_height',itemName);
      assert.ok(['high','medium'].includes(row.quality),itemName);
    }
    for (const [itemName,key,unit] of [['白细胞WBC','cbc_wbc','10^9/L'],['谷丙转氨酶ALT','liver_alt','U/L']] as const) {
      assert.equal(normalizeObservation({...base,itemName,unit}).canonicalKey,key,itemName);
    }
    db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,unit,section_name) VALUES('identity-row','identity-report','红细胞比积Ht','0.42',0.42,'L/L','血常规')").run();
    db.prepare("INSERT INTO observation_normalizations(observation_id,canonical_key,quality,matched_by,match_reason,version) VALUES('identity-row','body_height','low','alias','Synthetic legacy match','indicator-normalization-p19-bone-density-sites-legacy')").run();
    backfillBuiltinIndicatorNormalizations();
    assert.equal(db.prepare("SELECT canonical_key FROM observation_normalizations WHERE observation_id='identity-row'").get()?.canonical_key,null);
    installRemoteDictionarySnapshotForTests();
    for (const override of [{},{itemCode:'HT'},{normalizedName:'身高'},{unit:'cm'}]) {
      assert.equal(normalizeObservation({...base,...override}).canonicalKey,'cbc_hct',JSON.stringify(override));
    }
    backfillBuiltinIndicatorNormalizations();
    assert.equal(db.prepare("SELECT canonical_key FROM observation_normalizations WHERE observation_id='identity-row'").get()?.canonical_key,'cbc_hct');
    assert.deepEqual({...db.prepare("SELECT item_name,result_text,numeric_value,unit FROM observations WHERE id='identity-row'").get()}, {item_name:'红细胞比积Ht',result_text:'0.42',numeric_value:0.42,unit:'L/L'});
  } finally {
    closeDatabaseForTests();
    if (previous === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previous;
    rmSync(storage,{recursive:true,force:true});
  }
});
