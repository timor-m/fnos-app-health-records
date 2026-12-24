import { expect, it, vi } from 'vitest';
import { flushPromises, shallowMount } from '@vue/test-utils';
import MeasurementDetail from '../src/components/MeasurementDetail.vue';

vi.mock('vue-router', () => ({ useRoute: () => ({}), useRouter: () => ({}) }));
vi.mock('../src/composables/useAppContext', () => ({
  useAppContext: () => ({selectedMemberId:{value:'member'},selectedMember:{value:{permission:'manager'}}}),
}));
vi.mock('../src/utils/api', () => ({
  request: async () => ({
    id:'fixture',memberId:'member',channel:'import',items:[],note:'当前备注',
    photoHistory:[0,1,2].map(revision=>({
      revision, actor:'测试账号',createdAt:'2025-01-01 10:00:00',recordedAt:revision?'2025-01-01T09:00':'',
      items:[{displayName:'脉搏',numericValue:75+revision,unit:'次/分'}],noteChanged:revision===2,
    })),
  }),
}));
it('shows original, confirmed and edited readings separately from editable notes',async()=>{
  const wrapper=shallowMount(MeasurementDetail,{props:{recordId:'fixture'}});
  await flushPromises();
  const history=wrapper.get('details').text();
  expect(history).toMatch(/原始识别.*未识别.*75.*首次确认.*76.*编辑后.*77.*备注已修改/);
  expect(history).not.toContain('当前备注');
  wrapper.unmount();
});
