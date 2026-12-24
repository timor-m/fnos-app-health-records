import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests, getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations, normalizeObservation} from '../services/indicator-normalization.service';

test('O0026 VLDL cholesterol is independent of LDL and retains the original concentration unit', () => {
  const previous = process.env.STORAGE_DIR;
  const storage = mkdtempSync(join(tmpdir(), 'o0026-dictionary-'));
  process.env.STORAGE_DIR = storage;
  try {
    const db = getDatabase();
    db.exec(`
      INSERT INTO users(id,display_name) VALUES('owner','Synthetic');
      INSERT INTO health_members(id,display_name,created_by) VALUES('member','Synthetic','owner');
      INSERT INTO reports(id,member_id,created_by,title,report_type,status)
        VALUES('test','member','owner','Synthetic','laboratory','ready');
    `);
    const base = {
      id:'row', reportId:'test', itemName:'极低密度脂蛋白胆固醇', itemCode:null, normalizedName:null,
      resultText:'1', numericValue:1, unit:'mmol/L', sectionName:'血脂', referenceText:null,
      reportType:'laboratory', hospitalName:null, performingDepartment:null, reportingDepartment:null,
    };
    const key = 'lipid_vldl_c';
    assert.equal(normalizeObservation(base).canonicalKey, null);
    db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,section_name,unit) VALUES('row','test',?,?,?,?,?)")
      .run(base.itemName,base.resultText,base.numericValue,base.sectionName,base.unit);
    const source = () => db.prepare("SELECT * FROM observations WHERE id='row'").get();
    const before = source();
    installRemoteDictionarySnapshotForTests();
    for (const itemName of [base.itemName,'血清极低密度脂蛋白胆固醇','VLDL-C','VLDL cholesterol','ｖｌｄｌ－ｃ']) {
      for (const unit of ['mmol/L','mg/dL']) {
        const result = normalizeObservation({...base,itemName,unit});
        assert.equal(result.canonicalKey,key,itemName);
        assert.ok(['high','medium'].includes(result.quality));
        assert.equal(result.canonicalUnit,unit);
        assert.equal(result.canonicalValue,base.numericValue);
      }
    }
    for (const itemName of ['VLDL','极低密度脂蛋白','极低密度脂蛋白颗粒数','VLDL-TG','VLDL-C/LDL-C','低密度脂蛋白胆固醇','小而密低密度脂蛋白胆固醇']) {
      assert.notEqual(normalizeObservation({...base,itemName}).canonicalKey,key,itemName);
    }
    for (const unit of ['%','nmol/L','g/L']) {
      const result = normalizeObservation({...base,unit});
      assert.ok(result.canonicalKey !== key || ['low','excluded'].includes(result.quality),unit);
    }
    backfillBuiltinIndicatorNormalizations();
    assert.equal(db.prepare("SELECT canonical_key FROM observation_normalizations WHERE observation_id='row'").get()?.canonical_key,key);
    assert.deepEqual(source(),before);
  } finally {
    closeDatabaseForTests();
    if (previous === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previous;
    rmSync(storage,{recursive:true,force:true});
  }
});
