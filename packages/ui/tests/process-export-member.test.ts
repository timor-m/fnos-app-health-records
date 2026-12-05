import {expect,it} from 'vitest';
import {processExportMemberFields} from '../src/utils/process-export-summary';
const member={displayName:'合成成员',sex:null,birthDate:'2000-01-02',bloodTypeAbo:'A' as const,bloodTypeRh:null};
const fields=(birthDate:string|null,date='2026-01-01T00:00:00Z')=>Object.fromEntries(processExportMemberFields({...member,birthDate},date).map(field=>[field.label,field.value]));
it('calculates age at snapshot time and handles birthday and invalid birth dates',()=>{
 expect(fields('2000-01-02')['年龄']).toBe('25岁');
 expect(fields('2000-01-02','2026-01-01T16:00:00Z')['年龄']).toBe('26岁');
 expect(fields('2025-12-20')['年龄']).toBe('未满1个月');
 expect(fields('2025-02-01')['年龄']).toBe('11个月');
 for(const birth of [null,'2027-01-01','2001-02-29','invalid'])expect(fields(birth)['年龄']).toBe('未填写');
 expect(fields('2000-02-29')['年龄']).toBe('25岁');
});
it('keeps ABO and Rh independent without inferring missing values',()=>{
 expect(fields(null)['血型']).toBe('A 型 · Rh 未填写');
 const blood=(bloodTypeAbo:null,bloodTypeRh:'negative'|null)=>processExportMemberFields({...member,bloodTypeAbo,bloodTypeRh},'2026-01-01').find(field=>field.label==='血型')!.value;
 expect(blood(null,'negative')).toBe('ABO 未填写 · Rh 阴性');
 expect(blood(null,null)).toBe('未填写');
});
