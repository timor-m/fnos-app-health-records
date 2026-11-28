import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import Panel from '../src/components/AiBatchMaintenance.vue';
import { useConfirm } from '../src/composables/useConfirm';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
const app = { session: ref({isAdmin:true}), selectedMemberId:ref('member'), selectedMember:ref({displayName:'合成成员',permission:'manager'}),notifyDataChanged:vi.fn() };
vi.mock('../src/utils/api',()=>({request:mocks.request}));
vi.mock('../src/composables/useAppContext',()=>({useAppContext:()=>app}));
const confirm = useConfirm();
const wrappers: ReturnType<typeof mount>[]=[];
function render(){const wrapper=mount(Panel);wrappers.push(wrapper);return wrapper;}
const preview={memberId:'member',mode:'failed',scanned:4,eligible:2,reportIds:['one','two']};
beforeEach(()=>{vi.clearAllMocks();app.session.value={isAdmin:true};app.selectedMemberId.value='member';app.selectedMember.value={displayName:'合成成员',permission:'manager'};confirm.cancel();
  mocks.request.mockImplementation(async(path:string)=>path.endsWith('/preview')?preview:{queued:2,skipped:0});
});
afterEach(()=>{wrappers.splice(0).forEach(wrapper=>wrapper.unmount());confirm.cancel();});

it('previews the member scope and queues only after confirmation with cost and saved-result protection explained',async()=>{
  const wrapper=render();expect(wrapper.text()).toContain('当前成员：合成成员');
  await wrapper.get('button').trigger('click');await flushPromises();
  expect(mocks.request).toHaveBeenCalledTimes(1);expect(confirm.state.value?.message).toContain('2 份报告');expect(confirm.state.value?.message).toContain('可能产生模型费用');
  expect(wrapper.get('button').attributes('disabled')).toBeDefined();await wrapper.get('button').trigger('click');expect(mocks.request).toHaveBeenCalledTimes(1);
  await confirm.confirm();await flushPromises();
  expect(JSON.parse(mocks.request.mock.calls[1]![1].body)).toMatchObject({memberId:'member',mode:'failed',reportIds:['one','two']});
  expect(wrapper.get('[role="status"]').text()).toContain('已加入队列 2 份');expect(app.notifyDataChanged).toHaveBeenCalledOnce();
});

it('offers all mode including successful reports and restores controls after cancel',async()=>{
  const wrapper=render();await wrapper.get('input[value="all"]').setValue(true);mocks.request.mockResolvedValueOnce({...preview,mode:'all'});
  await wrapper.get('button').trigger('click');await flushPromises();expect(JSON.parse(mocks.request.mock.calls[0]![1].body).mode).toBe('all');
  expect(confirm.state.value?.message).toContain('包括已成功的报告');confirm.cancel();await flushPromises();expect(wrapper.get('button').attributes('disabled')).toBeUndefined();expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('retries a lost submission response using the same preview and request key',async()=>{
  const wrapper=render();await wrapper.get('button').trigger('click');await flushPromises();mocks.request.mockRejectedValueOnce(Error('合成响应中断'));
  await confirm.confirm();await flushPromises();const first=mocks.request.mock.calls[1]![1].body;expect(wrapper.get('[role="alert"]').text()).toContain('合成响应中断');
  await wrapper.get('button').trigger('click');await flushPromises();await confirm.confirm();await flushPromises();
  expect(mocks.request).toHaveBeenCalledTimes(3);expect(mocks.request.mock.calls[2]![1].body).toBe(first);
});

it('discards stale previews and confirmations when the member changes or the panel unmounts',async()=>{
  let finish!:(value:unknown)=>void;mocks.request.mockReturnValueOnce(new Promise(done=>finish=done));const wrapper=render();await wrapper.get('button').trigger('click');
  app.selectedMemberId.value='other';await flushPromises();finish(preview);await flushPromises();expect(confirm.state.value).toBeNull();
  app.selectedMemberId.value='member';await flushPromises();await wrapper.get('button').trigger('click');await flushPromises();const old=confirm.state.value!.run;
  app.selectedMemberId.value='other';await flushPromises();await old();expect(mocks.request).toHaveBeenCalledTimes(2);
  app.selectedMemberId.value='member';await flushPromises();await wrapper.get('button').trigger('click');await flushPromises();const last=confirm.state.value!.run;wrapper.unmount();await last();expect(mocks.request).toHaveBeenCalledTimes(3);
});

it('blocks viewers and non-admins and shows configuration, preview and empty-range errors without submitting',async()=>{
  const wrapper=render();app.selectedMember.value.permission='viewer';await flushPromises();expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  app.selectedMember.value.permission='manager';app.session.value.isAdmin=false;await flushPromises();expect(wrapper.get('button').attributes('disabled')).toBeDefined();
  app.session.value.isAdmin=true;await flushPromises();mocks.request.mockRejectedValueOnce(Error('AI 未配置'));await wrapper.get('button').trigger('click');await flushPromises();expect(wrapper.get('[role="alert"]').text()).toContain('AI 未配置');
  mocks.request.mockResolvedValueOnce({...preview,eligible:0,reportIds:[]});await wrapper.get('button').trigger('click');await flushPromises();expect(wrapper.get('[role="alert"]').text()).toContain('没有可整理');expect(confirm.state.value).toBeNull();
});
