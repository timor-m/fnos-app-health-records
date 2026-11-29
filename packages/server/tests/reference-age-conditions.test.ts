import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReferenceAgeConditions as parse} from '../../shared/reference-age-conditions';

test('explicit age intervals retain units and inclusive bounds',()=>{
 assert.deepEqual(parse('年龄18至49岁：合成范围'),[{sourceText:'18至49岁',minimum:18,maximum:49,minimumInclusive:true,maximumInclusive:true,unit:'year'}]);
 assert.equal(parse('2个月～8个月')[0].unit,'month');
 assert.equal(parse('3至9天')[0].maximum,9);
 assert.equal(parse('6月龄')[0].minimum,6);
});
test('one sided age limits retain strictness without inventing the other bound',()=>{
 for(const raw of ['>21岁','大于21岁','超过21岁']) assert.deepEqual([parse(raw)[0].minimum,parse(raw)[0].minimumInclusive,parse(raw)[0].maximum],[21,false,null]);
 for(const raw of ['≤12岁','12岁以下','不超过12岁','不大于12岁']) assert.equal(parse(raw)[0].maximumInclusive,true);
 for(const raw of ['<12岁','未满12岁','不足12岁']) assert.equal(parse(raw)[0].maximumInclusive,false);
 assert.equal(parse('65岁及以上')[0].minimumInclusive,true);
});
test('grouped source wording retains separate age conditions and exact original spelling',()=>{
 const raw='㎎：女性（＞21岁）：合成范围；儿童（3～9岁）：合成范围';
 assert.deepEqual(parse(raw).map(x=>x.sourceText),['＞21岁','3～9岁']);
 assert.equal(parse(raw).length,2);
});
test('absent, vague, invalid and mixed-unit ages are not guessed',()=>{
 for(const text of [null,'','0-12','成人：0-12','绝经后：0-12','约21岁','21岁左右','-5岁','49-18岁','2个月-3岁','18岁至成年','≥21岁以下']) assert.deepEqual(parse(text),[],String(text));
});
