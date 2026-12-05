import {mount,flushPromises} from '@vue/test-utils';
import {ref} from 'vue';
import {expect,it,vi} from 'vitest';
import Panel from '../src/components/IndicatorViewTrends.vue';
const mocks=vi.hoisted(()=>({request:vi.fn()}));
vi.mock('../src/utils/api',()=>({request:mocks.request}));
vi.mock('../src/composables/useAppContext',()=>({useAppContext:()=>({selectedMemberId:ref('member')})}));
vi.mock('../src/pages/TrendsPage.vue',()=>({__esModule:true,default:{props:['focusedIndicatorKey'],template:'<div class="test-trend-card">{{focusedIndicatorKey}}</div>'}}));
it('synchronizes horizontal swipes with tabs and preserves the preceding card height',async()=>{
 mocks.request.mockResolvedValue([{indicatorKey:'first',name:'指标甲',unit:'U/L'},{indicatorKey:'second',name:'指标乙',unit:'U/L'}]);
 const wrapper=mount(Panel,{props:{views:[{id:'view',name:'组合',memberId:'member',version:1,deletedAt:null,processIds:[],results:[]}]}});
 try{
 await flushPromises();await flushPromises();
 const viewport=wrapper.get('.indicator-swiper');
 Object.defineProperty(viewport.element,'clientWidth',{value:320,configurable:true});
 const card=wrapper.get('.indicator-card-slot');
 card.element.getBoundingClientRect=()=>({height:400} as DOMRect);
 viewport.element.scrollLeft=320;
 await viewport.trigger('scroll');await flushPromises();
 expect(wrapper.findAll('.indicator-trend-tabs button').map(button=>button.attributes('aria-pressed'))).toEqual(['false','true']);
 expect(wrapper.get('.indicator-slide').attributes('style')).toContain('400px');
 expect(wrapper.get('.test-trend-card').text()).toBe('second');
 }finally{wrapper.unmount();}
});
