import {mount,flushPromises,type VueWrapper} from '@vue/test-utils';
import {afterEach,expect,it} from 'vitest';
import Filter from '../src/components/TrendGroupFilter.vue';
import type {TrendGroupNode} from '../../shared/trend-groups';
const node=(key:string,name:string,count:number):TrendGroupNode=>({key,name,indicatorCount:count,configuredIndicatorCount:1,indicatorKeys:[],searchText:name,children:[]});
let wrapper:VueWrapper;
afterEach(()=>wrapper?.unmount());
it('expands all created personal groups by default even without member data, keeping empty choices disabled',async()=>{
 const personal={...node('my_groups','我的分组',1),children:[node('mine','已有组合',1),node('empty-mine','尚无数据组合',0)]};
 const builtin={...node('lab','检验检查',1),children:[node('blood','血常规',1),node('empty-builtin','空内置组合',0)]};
 wrapper=mount(Filter,{props:{modelValue:'',groups:[personal,builtin]},global:{stubs:{Teleport:true}}});
 await wrapper.get('button').trigger('click');await flushPromises();
 const personalButton=wrapper.findAll('button').find(b=>b.text().includes('我的分组')&&!b.text().includes('管理'))!;
 expect(personalButton.attributes('aria-expanded')).toBe('true');
 const empty=wrapper.findAll('button').find(b=>b.text().includes('尚无数据组合'))!;expect(empty.attributes('disabled')).toBeDefined();
 expect(wrapper.text()).toContain('已有组合');expect(wrapper.text()).not.toContain('空内置组合');
 await personalButton.trigger('click');expect(wrapper.text()).not.toContain('尚无数据组合');await personalButton.trigger('click');expect(wrapper.text()).toContain('尚无数据组合');
 await wrapper.setProps({groups:[{...personal,indicatorCount:0,children:[node('empty-mine','尚无数据组合',0)]}]});
 expect(wrapper.text()).toContain('我的分组');expect(wrapper.text()).toContain('尚无数据组合');
});

it('uses current matching counts while preserving older response counts and empty-group discovery',async()=>{
 const matching={...node('bone','骨密度',17),configuredIndicatorCount:19,matchCount:14};
 const other={...node('lab','普通检验',2),configuredIndicatorCount:2,matchCount:0};
 wrapper=mount(Filter,{props:{modelValue:'',groups:[matching,other]},global:{stubs:{Teleport:true}}});
 await wrapper.get('button').trigger('click');await flushPromises();
 expect(wrapper.text()).toContain('14 / 19');expect(wrapper.text()).not.toContain('普通检验');
 await wrapper.get('input[type="checkbox"]').setValue(true);expect(wrapper.text()).toContain('普通检验');
 expect(wrapper.findAll('button').find(button=>button.text().includes('普通检验'))!.attributes('disabled')).toBeDefined();
 await wrapper.setProps({groups:[{...other,matchCount:undefined}]});expect(wrapper.text()).toContain('2 / 2');
});

it('lists indicator views inside the shared group selector and search',async()=>{
 wrapper=mount(Filter,{props:{modelValue:'',groups:[],indicatorViews:[{value:'one',label:'血糖随访'},{value:'two',label:'血脂随访'}]},global:{stubs:{Teleport:true}}});
 await wrapper.get('button').trigger('click');await flushPromises();
 await wrapper.findAll('button').find(button=>button.text().startsWith('指标视图'))!.trigger('click');
 const search=wrapper.get('.trend-group-search input');
 await search.setValue('血糖');
 expect(wrapper.text()).toContain('血糖随访');
 expect(wrapper.text()).not.toContain('血脂随访');
 await wrapper.findAll('button').find(button=>button.text()==='血糖随访')!.trigger('click');
 expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['view:one']);
});

it('provides group and view management actions in the shared selector footer',async()=>{
 wrapper=mount(Filter,{props:{modelValue:'',groups:[],indicatorViews:[]},global:{stubs:{Teleport:true}}});
 await wrapper.get('button').trigger('click');await flushPromises();
 expect(wrapper.text()).toContain('分组管理');
 expect(wrapper.text()).not.toContain('管理我的分组');
 await wrapper.findAll('button').find(button=>button.text()==='视图管理')!.trigger('click');
 expect(wrapper.emitted('manageViews')).toHaveLength(1);
});
