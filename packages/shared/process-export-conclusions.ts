type Section={title:string;text:string};
const conclusionTitles=new Set(['报告诊断','报告结论','检查结论','结论','印象','诊断意见','病理诊断','超声提示','检查提示','诊断提示','体检结论','总检结论']);
const titleKey=(title:string)=>title.trim().replace(/[：:。\s]+$/g,'');
export const isProcessExportConclusion=(title:string)=>conclusionTitles.has(titleKey(title));
const adviceTitles=new Set(['建议','检查建议','诊疗建议','原报告建议','体检建议']);
/** Prioritize explicit source conclusions; preserve wording and never infer from findings. */
export function organizeProcessExportSections(sections:Section[]){
 const priority=(section:Section)=>isProcessExportConclusion(section.title)?0:adviceTitles.has(titleKey(section.title))?1:2;
 const seen=new Set<string>();
 return sections.map((section,index)=>({section,index})).sort((a,b)=>priority(a.section)-priority(b.section)||a.index-b.index).flatMap(({section})=>{
  const key=section.text.trim().replace(/\s+/g,' ');
  // Keep punctuation, qualifiers and numbers significant; deduplicate only exact wording.
  if(!key||seen.has(key))return [];
  seen.add(key);return [{title:section.title.trim(),text:section.text}];
 });
}
