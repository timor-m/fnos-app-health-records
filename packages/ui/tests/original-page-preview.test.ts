import {mount,flushPromises} from '@vue/test-utils';
import {expect,it,vi} from 'vitest';
import OriginalPagePreview from '../src/components/OriginalPagePreview.vue';
const api=vi.hoisted(()=>vi.fn());
vi.mock('../src/utils/api',()=>({request:api}));
it('previews successful pages on request without storing edits or showing pending page values',async()=>{
 api.mockResolvedValue({pages:[
 {state:'ready',number:1,rows:[{name:'合成项',value:'12',unit:'U',source:'仅原图'}]},
 {state:'pending',number:2,rows:[{name:'未核对项'}]},
 {state:'skipped',number:3,rows:[]}]});
 const view=mount(OriginalPagePreview,{props:{jobId:'test'}});
 expect(api).not.toHaveBeenCalled();
 await view.get('button').trigger('click');await flushPromises();
 expect(api).toHaveBeenCalledWith('jobs/test/original-preview');
 expect(view.text()).toContain('合成项');
 expect(view.text()).not.toContain('未核对项');
 expect(view.text()).toContain('第 2 页');
 await view.get('button').trigger('click');
 expect(view.text()).not.toContain('合成项');
 expect(api).toHaveBeenCalledTimes(1);
 view.unmount();
});
