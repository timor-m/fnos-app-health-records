import {expect,it} from 'vitest';
import {organizeProcessExportSections,isProcessExportConclusion} from '../../shared/process-export-conclusions';
it('prioritizes explicit conclusions, separates advice, retains findings and deduplicates only identical wording',()=>{
 const sections=organizeProcessExportSections([
  {title:'检查所见',text:'合成所见'},
  {title:'建议',text:'合成建议'},
  {title:'报告结论',text:'合成结论\n第二行'},
  {title:'印象',text:'合成结论 第二行'},
  {title:'病理诊断',text:'另一项合成结论'},
  {title:'报告结论',text:'未见合成结论'},
  {title:'补充',text:'  '},
 ]);
 expect(sections.map(section=>section.title)).toEqual(['报告结论','病理诊断','报告结论','建议','检查所见']);
 expect(sections[0].text).toBe('合成结论\n第二行');
 expect(isProcessExportConclusion('检查所见')).toBe(false);
 expect(isProcessExportConclusion('主诉')).toBe(false);
 expect(isProcessExportConclusion('病理诊断：')).toBe(true);
});
