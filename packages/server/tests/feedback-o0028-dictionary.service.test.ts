import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {closeDatabaseForTests, getDatabase} from '../database/client';
import {installRemoteDictionarySnapshotForTests} from '../services/indicator-dictionary.service';
import {normalizeObservation} from '../services/indicator-normalization.service';

test('O0028 dictionary coverage and exclusions', () => {
  const previous = process.env.STORAGE_DIR;
  const storage = mkdtempSync(join(tmpdir(), 'o0028-dictionary-'));
  process.env.STORAGE_DIR = storage;
  try {
    getDatabase();
    const base = {
      id:'row', reportId:'test', itemCode:null, normalizedName:null,
      resultText:'1', numericValue:1, sectionName:null, referenceText:null,
      reportType:'laboratory', hospitalName:null, performingDepartment:null, reportingDepartment:null,
    };
    const covered = [
      ['矫正视力-左眼', null, 'vision_corrected_left'],
      ['尿蛋白质', 'mg/L', 'urine_protein_quantitative'],
      ['FPSA/TPSA', null, 'tumor_psa_free_total_ratio'],
      ['血清甲状腺素', 'nmol/L', 'thyroid_t4_total'],
      ['血清促甲状腺激素', 'mIU/L', 'thyroid_tsh'],
      ['嗜酸性粒细胞百分数', '%', 'cbc_eosinophil_percentage'],
      ['血清三碘甲状原氨酸', 'nmol/L', 'thyroid_t3_total'],
      ['矫正视力-右眼', null, 'vision_corrected_right'],
      ['大血小板数', '10^9/L', 'cbc_plcc'],
    ] as const;
    const excluded = [
      '眼睑',
      '既往史',
      'QT/QTc',
      '鼓膜',
      '耳廓',
      '外耳道',
      '乳突',
      '尿上皮细胞(镜检)',
      '鼻外形',
      '尿其它',
      '扁桃体',
      '鼻中隔',
      '咽部黏膜',
      '鼻腔黏膜',
      '其他',
      '窦性心动过缓',
      '鼻窦',
      '悬雍垂',
      '鼻甲',
      '碳14尿素呼气试验',
      '音叉测听',
      '甲胎蛋白(定性)',
      '癌胚抗原(定性)',
    ];
    for (const remote of [false, true]) {
      if (remote) installRemoteDictionarySnapshotForTests();
      for (const [itemName, unit, key] of covered) {
        assert.equal(normalizeObservation({...base, itemName, unit}).canonicalKey, remote ? key : null, itemName);
      }
      const qualitative = {...base, numericValue:null, resultText:'阴性', unit:null};
      assert.equal(normalizeObservation({...qualitative, itemName:'尿蛋白质'}).canonicalKey, remote ? 'urine_protein' : null);
      for (const itemName of excluded) {
        assert.equal(normalizeObservation({...qualitative, itemName}).canonicalKey, null, itemName);
        assert.equal(normalizeObservation({...base, itemName, unit:null}).canonicalKey, null, itemName);
      }
      for (const unit of ['/LPF', '/HPF', '/μL']) {
        assert.equal(normalizeObservation({...base, itemName:'尿上皮细胞(镜检)', sectionName:'尿沉渣', unit}).canonicalKey, null);
      }
    }
  } finally {
    closeDatabaseForTests();
    if (previous === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = previous;
    rmSync(storage,{recursive:true,force:true});
  }
});
