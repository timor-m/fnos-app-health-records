import {it,expect} from 'vitest';
import {mount} from '@vue/test-utils';
import ReferenceRuleSummary from '../src/components/ReferenceRuleSummary.vue';
import {parseReferenceRules} from '../../shared/reference-rule-parser';
it('shows explicit age and population groups alongside their values without expanding controls',()=>{
 const rules=parseReferenceRules({text:'女性绝经前(>21岁)：2-7；女性绝经后：3-9',unit:'U/L',verified:true});
 const w=mount(ReferenceRuleSummary,{props:{rules,selection:{status:'missing_context',ruleId:null},compact:true}});
 try{expect(w.get('section').attributes('aria-label')).toBe('适用条件与参考值');expect(w.findAll('li')).toHaveLength(2);expect(w.findAll('li')[0].text()).toContain('年龄 >21岁');expect(w.findAll('li')[0].text()).toContain('2–7 U/L');expect(w.findAll('li')[1].text()).toContain('绝经后');expect(w.text()).toContain('暂不判定正常或异常');}finally{w.unmount();}
});
it('keeps plain reference cards compact and identifies selected or unsaved grouped previews',()=>{
 const rules=parseReferenceRules({text:'0-10',unit:'mg/L',verified:true});const w=mount(ReferenceRuleSummary,{props:{rules,compact:true}});
 try{expect(w.find('section').exists()).toBe(false);}finally{w.unmount();}
 const p=mount(ReferenceRuleSummary,{props:{rules,preview:true}});try{expect(p.text()).toContain('原文预览');expect(p.text()).toContain('修改后需保存');}finally{p.unmount();}
 const selected=mount(ReferenceRuleSummary,{props:{rules,selection:{status:'selected',ruleId:'reference-1'}}});try{expect(selected.text()).toContain('本次采用');}finally{selected.unmount();}
});
