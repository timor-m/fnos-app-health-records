import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests, getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {backfillBuiltinIndicatorNormalizations, normalizeObservation} from '../services/indicator-normalization.service';

test('O0027 exact aliases, serum ApoE and unresolved names', () => {
  const previous = process.env.STORAGE_DIR;
  const storage = mkdtempSync(join(tmpdir(), 'o0027-dictionary-'));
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
      id:'row', reportId:'test', itemName:'载脂蛋白E', itemCode:null, normalizedName:null,
      resultText:'1', numericValue:1, unit:'mg/L', sectionName:'血脂', referenceText:null,
      reportType:'laboratory', hospitalName:null, performingDepartment:null, reportingDepartment:null,
    };
    const key = 'lipid_apoe';
    assert.equal(normalizeObservation(base).canonicalKey, null);
    db.prepare("INSERT INTO observations(id,report_id,item_name,result_text,numeric_value,section_name,unit) VALUES('row','test',?,?,?,?,?)")
      .run(base.itemName,base.resultText,base.numericValue,base.sectionName,base.unit);
    const source = () => db.prepare("SELECT * FROM observations WHERE id='row'").get();
    const before = source();
    installRemoteDictionarySnapshotForTests();
    const cases = [
      ["小而密低密度脂蛋白胆固醇","mmol/L","lipid_sdldl_c"],
      ["APOA/APOB",null,null],
      ["胆碱脂酶","U/L","laboratory_cholinesterase"],
      ["视黄醇结合蛋白","mg/L",null],
      ["甘油三脂","mmol/L","lipid_tg"],
      ["载脂蛋白E","mg/L","lipid_apoe"],
      ["谷胱甘肽还原酶","U/L","liver_glutathione_reductase"],
      ["载脂蛋白A1","g/L","laboratory_apolipoprotein_a1"],
      ["载脂蛋白B","g/L","laboratory_apolipoprotein_b"],
      ["前白蛋白","mg/L","liver_prealbumin"],
      ["甘胆酸","mg/L","laboratory_cholic_acid"],
      ["脂蛋白a","mg/L","laboratory_lipoprotein_a"],
      ["胆汁酸","μmol/L",null],
      ["Y-谷氨酰基转移酶","U/L","liver_ggt"],
      ["天门冬氨基酸转移酶","U/L","liver_ast"],
      ["非高密度脂蛋白胆固醇","mmol/L","lipid_non_hdl_c"],
    ] as const;
    for (const [itemName, unit, expected] of cases) {
      assert.equal(normalizeObservation({...base,itemName,unit}).canonicalKey,expected,itemName);
    }
    for (const itemName of ['血清载脂蛋白E','载脂蛋白E(ApoE)','Apolipoprotein E']) {
      assert.equal(normalizeObservation({...base,itemName}).canonicalKey,key,itemName);
    }
    for (const itemName of ['APOE','APOE基因分型','载脂蛋白E基因型','载脂蛋白E/载脂蛋白B','尿载脂蛋白E']) {
      assert.notEqual(normalizeObservation({...base,itemName}).canonicalKey,key,itemName);
    }
    for (const unit of ['%','nmol/L','U/L']) {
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
