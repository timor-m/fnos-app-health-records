import { defineComponent, h, nextTick, ref } from 'vue';
import { DOMWrapper, mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AgentSettingsPage from '../src/pages/settings/AgentSettingsPage.vue';
const mock = vi.hoisted(() => ({ request: vi.fn(), confirm: vi.fn(), admin: true, query: {} as Record<string, string>, sharedPort: true, members: [{ id: 'synthetic-member', displayName: '合成成员' }], grants: [] as any[] }));
vi.mock('../src/utils/api', () => ({ apiUrl: (path: string) => '/api/' + path, request: (...args: unknown[]) => mock.request(...args) }));
vi.mock('../src/composables/useAppContext', () => ({ useAppContext: () => ({ session: ref({ isAdmin: mock.admin }), allMembers: ref(mock.members) }) }));
vi.mock('../src/composables/useConfirm', () => ({ useConfirm: () => ({ ask: mock.confirm }) }));
vi.mock('vue-router', () => ({ useRoute: () => ({ query: mock.query }) }));
const mounted: VueWrapper[] = [];
function render() { const page = mount(AgentSettingsPage, { attachTo: document.body }); mounted.push(page); return page; }
const dialog = () => new DOMWrapper(document.body).get('[role="dialog"]');
const button = (root: DOMWrapper<any> | VueWrapper<any>, name: string) => root.findAll('button').find(item => item.text() === name)!;
const grant = (id = 'synthetic-grant', name = '合成连接') => ({ id, name, members: ['synthetic-member'], scopes: ['reports:read'], directScopes: [], toolNames: ['get_report'], expiresAt: Date.now() + 86400000 });
beforeEach(() => {
  mock.admin = true; mock.sharedPort = true; mock.members = [{ id: 'synthetic-member', displayName: '合成成员' }]; mock.query = {}; mock.grants = []; mock.request.mockReset(); mock.confirm.mockReset();
  mock.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === 'agent/settings' && init?.method === 'PUT') { const settings = JSON.parse(String(init.body)); return { settings, listener: { listening: settings.enabled } }; }
    if (path === 'agent/settings') return { sharedPort: mock.sharedPort, capabilities: [{ name: 'get_report', description: '读取报告', scope: 'reports:read', extraScopes: [] }, { name: 'update_report', description: '编辑报告', scope: 'reports:write', extraScopes: [] }], settings: { enabled: false, listenMode: 'local', listenPort: 3346, publicUrl: '', consoleUrl: window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, ''), consoleUrlMode: 'automatic' }, listener: { listening: false }, scopes: ['reports:read', 'reports:write'] };
    if (path === 'agent/grants') return init?.method === 'POST' ? { id: 'synthetic-grant', token: 'synthetic-once-only' } : mock.grants;
    if (path === 'agent/operations/synthetic-operation') return { id: 'synthetic-operation', available: true, status: 'pending', tool: 'update_report', description: '编辑报告', args: { memberId: 'synthetic-member' } };
    if (path.startsWith('agent/audit?')) return { items: [{ id: 1, tool: 'grant.create', status: 'succeeded', occurredAt: Date.now(), details: {event:'grant',mode:'policy'} }], total:1,totalPages:1,page:1,pageSize:20,snapshot:1 };
    if (path.startsWith('agent/operations?')) return {items:[],total:0,totalPages:1,page:1,pageSize:20};
    return [];
  });
});
afterEach(() => { for (const page of mounted.splice(0)) page.unmount(); document.body.innerHTML = ''; });
it('starts as a grant list with an add button and no inline editor, logs or permission form', async () => {
  mock.grants = [grant()]; const page = render(); await flushPromises();
  expect(page.get('[aria-label="授权列表"]').text()).toContain('合成连接');
  expect(button(page, '新增授权')).toBeTruthy(); expect(button(page, '查看日志')).toBeTruthy(); expect(button(page, '调整授权范围')).toBeTruthy();
  expect(page.findAll('form')).toHaveLength(0); expect(page.findAll('input')).toHaveLength(0); expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(mock.request.mock.calls.some(([path]) => path.startsWith('agent/audit') || path.startsWith('agent/operations'))).toBe(false);
});
it('creates a scoped grant in a dialog and shows its Token only until the success dialog closes', async () => {
  const page = render(); await flushPromises(); const trigger = button(page, '新增授权'); trigger.element.focus(); await trigger.trigger('click'); await flushPromises();
  expect(dialog().text()).toContain('新增授权'); expect(dialog().text()).not.toContain('不受所选成员限制'); expect(dialog().text()).toContain('无需逐次确认'); expect(dialog().findAll('select')).toHaveLength(0); expect(dialog().findAll('.form-select-trigger')).toHaveLength(1);
  await dialog().get('input[maxlength="80"]').setValue('合成新连接'); await dialog().get('input[value="synthetic-member"]').setValue(true); await dialog().get('input[value="reports:read"]').setValue(true);
  await dialog().get('form').trigger('submit'); await flushPromises();
  const call = mock.request.mock.calls.find(([path, init]) => path === 'agent/grants' && init?.method === 'POST');
  expect(JSON.parse(call![1].body)).toEqual({ name: '合成新连接', memberIds: ['synthetic-member'], scopes: ['reports:read'], directScopes: [], days: 30, toolNames: ['get_report'] });
  expect(dialog().get('input[aria-label="新连接 Token"]').element.value).toBe('synthetic-once-only');
  await button(dialog(), '已保存，关闭').trigger('click'); await flushPromises(); expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.body.textContent).not.toContain('synthetic-once-only'); expect(document.activeElement).toBe(trigger.element);
});
it('edits the selected grant in a prefilled modal and saves only that grant policy', async () => {
  mock.grants = [grant()]; const page = render(); await flushPromises(); await button(page, '调整授权范围').trigger('click'); await flushPromises();
  expect(dialog().text()).toContain('调整授权范围'); expect(dialog().get('input[maxlength="80"]').element.value).toBe('合成连接');
  expect(dialog().get('input[value="synthetic-member"]').element.checked).toBe(true); expect(dialog().findAll('.form-select-trigger')).toHaveLength(0);
  await dialog().get('input[value="reports:write"]').setValue(true); await dialog().get('form').trigger('submit'); await flushPromises();
  const call = mock.request.mock.calls.find(([path, init]) => path === 'agent/grants/synthetic-grant' && init?.method === 'PUT');
  expect(JSON.parse(call![1].body)).toMatchObject({ name: '合成连接', memberIds: ['synthetic-member'], scopes: ['reports:read', 'reports:write'], toolNames: ['get_report', 'update_report'] });
  expect(mock.request.mock.calls.some(([path, init]) => path === 'agent/grants' && init?.method === 'POST')).toBe(false); expect(document.querySelector('[role="dialog"]')).toBeNull();
});
it('keeps a failed save inside the editor without losing the current selection', async () => {
  mock.grants = [grant()]; const implementation = mock.request.getMockImplementation()!;
  mock.request.mockImplementation((path: string, init?: RequestInit) => path === 'agent/grants/synthetic-grant' ? Promise.reject(new Error('合成保存失败')) : implementation(path, init));
  const page = render(); await flushPromises(); await button(page, '调整授权范围').trigger('click'); await flushPromises(); await dialog().get('form').trigger('submit'); await flushPromises();
  expect(dialog().get('[role="alert"]').text()).toContain('合成保存失败'); expect(dialog().get('input[value="reports:read"]').element.checked).toBe(true);
});
it('shows only the selected grant logs in a dialog and allows switching to operation history', async () => {
  mock.grants = [grant(), grant('synthetic-other', '另一连接')]; const page = render(); await flushPromises();
  await button(page.get('[aria-label="合成连接"]'), '查看日志').trigger('click'); await flushPromises();
  expect(dialog().text()).toContain('合成连接 · 日志'); expect(dialog().text()).toContain('创建授权'); expect(dialog().text()).not.toContain('另一连接');
  expect(mock.request).toHaveBeenCalledWith('agent/audit?grantId=synthetic-grant&page=1&pageSize=20'); expect(mock.request.mock.calls.some(([path])=>path.startsWith('agent/operations?'))).toBe(false);
  await dialog().findAll('[role="tab"]').find(tab => tab.text() === '操作记录')!.trigger('click'); await flushPromises(); expect(dialog().text()).toContain('暂无操作记录'); expect(mock.request).toHaveBeenCalledWith('agent/operations?grantId=synthetic-grant&page=1&pageSize=20');
});
it('closes the editor with Escape and restores focus to the list action without saving', async () => {
  mock.grants = [grant()]; const page = render(); await flushPromises(); const trigger = button(page, '调整授权范围'); trigger.element.focus(); await trigger.trigger('click'); await flushPromises();
  expect(document.body.style.overflow).toBe('hidden'); await dialog().trigger('keydown', { key: 'Escape' }); await flushPromises();
  expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.body.style.overflow).toBe(''); expect(document.activeElement).toBe(trigger.element);
  expect(mock.request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
});
it('opens a direct operation confirmation in a modal and preserves explicit rejection', async () => {
  mock.query = { operation: 'synthetic-operation' }; render(); await flushPromises(); expect(dialog().text()).toContain('操作详情与确认');
  await button(dialog(), '拒绝').trigger('click'); await flushPromises(); const call = mock.request.mock.calls.find(([path]) => path === 'agent/decide');
  expect(JSON.parse(call![1].body)).toEqual({ id: 'synthetic-operation', reject: true, secrets: {} });
});
it('keeps service settings in their own tab and hides independent Docker port controls', async () => {
  const page = render(); await flushPromises(); await page.findAll('[role="tab"]').find(tab => tab.text() === '服务配置')!.trigger('click');
  expect(page.text()).toContain('Docker · 共用应用端口'); expect(page.find('input[type="number"]').exists()).toBe(false); expect(page.text()).toContain('保存配置'); expect(button(page, '新增授权')).toBeUndefined();
});
it('keeps ordinary users out of service configuration while allowing their own grant list', async () => {
  mock.admin = false; const page = render(); await flushPromises(); expect(button(page, '新增授权')).toBeTruthy(); await page.findAll('[role="tab"]').find(tab => tab.text() === '服务配置')!.trigger('click');
  expect(page.text()).not.toContain('保存配置'); expect(page.text()).toContain('请联系管理员');
});

it('opens the grant dialog immediately while configuration is loading, then shows the available form', async () => {
  const implementation = mock.request.getMockImplementation()!;
  let resolveSettings!: (value: unknown) => void;
  mock.request.mockImplementation((path: string, init?: RequestInit) => path === 'agent/settings' ? new Promise(resolve => { resolveSettings = resolve; }) : implementation(path, init));
  const page = render();
  await page.findAll('[role="tab"]').find(tab => tab.text() === '服务配置')!.trigger('click');
  expect(page.text()).toContain('正在读取服务配置'); expect(page.find('input[type="number"]').exists()).toBe(false);
  await page.findAll('[role="tab"]').find(tab => tab.text() === '连接授权')!.trigger('click');
  expect(button(page, '新增授权').element.disabled).toBe(false);
  await button(page, '新增授权').trigger('click'); await flushPromises();
  expect(dialog().text()).toContain('正在加载可授权的成员与操作');
  resolveSettings(await implementation('agent/settings')); await flushPromises();
  expect(dialog().get('input[maxlength="80"]').exists()).toBe(true);
});
it('offers a retry in the grant dialog when the configuration request fails', async () => {
  const implementation = mock.request.getMockImplementation()!;
  mock.request.mockImplementationOnce(() => Promise.reject(new Error('合成配置请求失败')));
  const page = render(); await flushPromises(); await button(page, '新增授权').trigger('click'); await flushPromises();
  expect(dialog().text()).toContain('合成配置请求失败');
  await button(dialog(), '重试').trigger('click'); await flushPromises();
  expect(dialog().get('input[maxlength="80"]').exists()).toBe(true);
});
it('shows service state, marks changes and saves the service switch through the settings API', async () => {
  const page = render(); await flushPromises(); await page.findAll('[role="tab"]').find(tab => tab.text() === '服务配置')!.trigger('click');
  expect(button(page, '保存配置').element.disabled).toBe(true);
  await page.get('input[aria-label="启用 MCP 服务"]').setValue(true);
  expect(page.get('.service-state').text()).toBe('待保存'); expect(page.text()).toContain('有未保存的更改'); expect(button(page, '保存配置').element.disabled).toBe(false);
  await page.get('form.service-form').trigger('submit'); await flushPromises();
  const call = mock.request.mock.calls.find(([path, init]) => path === 'agent/settings' && init?.method === 'PUT');
  expect(JSON.parse(call![1].body)).toMatchObject({ enabled: true });
  expect(page.get('.service-state').text()).toBe('运行中'); expect(page.get('input[aria-label="启用 MCP 服务"]').element.checked).toBe(true);
});
it('exposes the independent listener fields only for fnOS', async () => {
  mock.sharedPort = false; const page = render(); await flushPromises(); await page.findAll('[role="tab"]').find(tab => tab.text() === '服务配置')!.trigger('click');
  expect(page.text()).toContain('飞牛 · 独立监听端口'); expect(page.get('input[type="number"]').element.value).toBe('3346');
  expect(page.findAll('.form-select-trigger')).toHaveLength(1);
});
it('clears dialogs on cached-page deactivation and opens them again after returning', async () => {
  const showPage = ref(true), Other = defineComponent({ render: () => h('p', '合成其他页面') });
  const host = mount(defineComponent({ components: { AgentSettingsPage, Other }, setup: () => ({ showPage }), template: `<KeepAlive><component :is="showPage ? 'AgentSettingsPage' : 'Other'" /></KeepAlive>` }), { attachTo: document.body, global: { stubs: { transition: false } } });
  mounted.push(host); await flushPromises();
  await button(host, '新增授权').trigger('click'); await flushPromises(); expect(dialog().text()).toContain('新增授权');
  showPage.value = false; await nextTick(); await flushPromises();
  expect(document.querySelector('[role="dialog"]')).toBeNull(); expect(document.body.style.overflow).toBe(''); expect(host.text()).toContain('合成其他页面');
  showPage.value = true; await nextTick(); await flushPromises();
  await button(host, '新增授权').trigger('click'); await flushPromises(); expect(dialog().get('input[maxlength="80"]').exists()).toBe(true);
});

it('automatically uses the current application URL and removes the custom confirmation entry even for legacy settings', async () => {
  const implementation = mock.request.getMockImplementation()!;
  mock.request.mockImplementation(async (path: string, init?: RequestInit) => {
    const result = await implementation(path, init);
    return path === 'agent/settings' && !init?.method ? { ...result, settings: { ...result.settings, consoleUrl: 'https://old.example/app', consoleUrlMode: 'custom' } } : result;
  });
  const page = render(); await flushPromises(); await page.findAll('[role="tab"]').find(tab => tab.text() === '服务配置')!.trigger('click');
  const automaticUrl = window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '');
  expect(page.get('.service-confirmation').text()).toContain(automaticUrl); expect(page.text()).not.toContain('单独指定'); expect(page.find('.service-advanced').exists()).toBe(false);
  expect(page.find('input[placeholder="应用网页入口"]').exists()).toBe(false);
  await page.get('input[aria-label="启用 MCP 服务"]').setValue(true); await page.get('form.service-form').trigger('submit'); await flushPromises();
  const call = mock.request.mock.calls.find(([path, init]) => path === 'agent/settings' && init?.method === 'PUT');
  const saved = JSON.parse(call![1].body); expect(saved.consoleUrl).toBe(automaticUrl); expect(saved).not.toHaveProperty('consoleUrlMode');
});
it('distinguishes a saved enabled service with no listener and allows restarting without changing configuration', async () => {
  const implementation = mock.request.getMockImplementation()!;
  mock.request.mockImplementation(async (path: string, init?: RequestInit) => {
    const result = await implementation(path, init);
    return path === 'agent/settings' && !init?.method ? { ...result, settings: { ...result.settings, enabled: true }, listener: { listening: false, error: 'MCP 端口无法监听' } } : result;
  });
  const page = render(); await flushPromises(); await page.findAll('[role="tab"]').find(tab => tab.text() === '服务配置')!.trigger('click');
  expect(page.get('.service-state').text()).toBe('已启用 · 未运行'); expect(page.get('[role="alert"]').text()).toContain('端口无法监听');
  expect(button(page, '重新启动').element.disabled).toBe(false); await page.get('form.service-form').trigger('submit'); await flushPromises();
  expect(page.get('.service-state').text()).toBe('运行中');
});
it('refreshes actual listener status without discarding unsaved settings', async () => {
  const page = render(); await flushPromises(); await page.findAll('[role="tab"]').find(tab => tab.text() === '服务配置')!.trigger('click');
  await page.get('input[aria-label="启用 MCP 服务"]').setValue(true);
  await page.get('[aria-label="刷新服务状态"]').trigger('click'); await flushPromises();
  expect(page.get('input[aria-label="启用 MCP 服务"]').element.checked).toBe(true); expect(page.get('.service-state').text()).toBe('待保存');
  expect(mock.request).toHaveBeenCalledWith('agent/settings', { cache: 'no-store' });
});
it('provides an instance-specific instruction that can be handed to an agent without including a Token', async () => {
  const implementation = mock.request.getMockImplementation()!;
  mock.request.mockImplementation(async(path: string, init?: RequestInit) => {const result = await implementation(path, init);return path === 'agent/settings' ? {...result,settings:{...result.settings,enabled:true,publicUrl:'http://nas.example:3334/mcp'}} : result;});
  const page = render(); await flushPromises(); await button(page, '交给 Agent 接入').trigger('click'); await flushPromises();
  const instruction = dialog().get('textarea').element.value;
  expect(instruction).toContain('http://nas.example:3334/mcp/agent.md'); expect(instruction).toContain('只读连接自检'); expect(instruction).toContain('更新机制'); expect(instruction).not.toContain('hr_mcp_');
  expect(dialog().get('a[download="health-records-agent.md"]').attributes('href')).toBe('/api/agent/agent-guide'); expect(button(dialog(), '复制接入指令')).toBeTruthy();
});

it('selects all visible members, recovers partial selections and clears the member group without submitting', async () => {
  mock.members = [{ id: 'synthetic-member', displayName: '合成成员甲' }, { id: 'synthetic-member-b', displayName: '合成成员乙' }];
  const page = render(); await flushPromises(); await button(page, '新增授权').trigger('click'); await flushPromises();
  await dialog().get('[aria-label="全选成员"]').trigger('click');
  expect(dialog().get('input[value="synthetic-member"]').element.checked).toBe(true); expect(dialog().get('input[value="synthetic-member-b"]').element.checked).toBe(true);
  await dialog().get('input[value="synthetic-member-b"]').setValue(false); expect(dialog().find('[aria-label="全选成员"]').exists()).toBe(true);
  await dialog().get('[aria-label="全选成员"]').trigger('click'); await dialog().get('[aria-label="取消全选成员"]').trigger('click');
  expect(dialog().get('input[value="synthetic-member"]').element.checked).toBe(false); expect(dialog().get('input[value="synthetic-member-b"]').element.checked).toBe(false);
  expect(mock.request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});
it('selects permissions without enabling direct execution and clears stale direct execution choices when deselecting all', async () => {
  const page = render(); await flushPromises(); await button(page, '新增授权').trigger('click'); await flushPromises();
  await dialog().get('input[maxlength="80"]').setValue('合成全选授权'); await dialog().get('[aria-label="全选成员"]').trigger('click');
  await dialog().get('[aria-label="全选权限"]').trigger('click');
  expect(dialog().get('.scope-permissions input[value="reports:read"]').element.checked).toBe(true); expect(dialog().get('.scope-permissions input[value="reports:write"]').element.checked).toBe(true);
  expect(dialog().get('.direct-option input').element.checked).toBe(false);
  await dialog().get('.direct-option input').setValue(true); await dialog().get('[aria-label="取消全选权限"]').trigger('click');
  expect(dialog().find('.direct-option input').exists()).toBe(false); expect(dialog().get('.scope-permissions input[value="reports:read"]').element.checked).toBe(false);
  await dialog().get('[aria-label="全选权限"]').trigger('click'); expect(dialog().get('.direct-option input').element.checked).toBe(false);
  await dialog().get('form').trigger('submit'); await flushPromises();
  const call = mock.request.mock.calls.find(([path, init]) => path === 'agent/grants' && init?.method === 'POST');
  expect(JSON.parse(call![1].body)).toMatchObject({ memberIds: ['synthetic-member'], scopes: ['reports:read', 'reports:write'], directScopes: [], toolNames: ['get_report', 'update_report'] });
});
it('selecting all permissions also selects currently available tools that an edited grant had excluded', async () => {
  mock.grants = [{ ...grant(), scopes: ['reports:read', 'reports:write'], toolNames: ['get_report'] }];
  const page = render(); await flushPromises(); await button(page, '调整授权范围').trigger('click'); await flushPromises();
  expect(dialog().text()).toContain('待确认操作和临时上传将失效');
  expect(dialog().get('[aria-label="全选权限"]').text()).toBe('全选');
  await dialog().get('[aria-label="全选权限"]').trigger('click'); await dialog().get('form').trigger('submit'); await flushPromises();
  const call = mock.request.mock.calls.find(([path, init]) => path === 'agent/grants/synthetic-grant' && init?.method === 'PUT');
  expect(JSON.parse(call![1].body).toolNames).toEqual(['get_report', 'update_report']);
});
it('disables group selection when there are no available members or permissions', async () => {
  mock.members = []; const implementation = mock.request.getMockImplementation()!;
  mock.request.mockImplementation(async(path: string, init?: RequestInit) => { const data = await implementation(path, init); return path === 'agent/settings' ? { ...data, scopes: [], capabilities: [] } : data; });
  const page = render(); await flushPromises(); await button(page, '新增授权').trigger('click'); await flushPromises();
  expect(dialog().get('[aria-label="全选成员"]').element.disabled).toBe(true); expect(dialog().get('[aria-label="全选权限"]').element.disabled).toBe(true);
});

it('offers 365-day grants and sends the selected duration to the server', async () => {
 const page = render(); await flushPromises(); await button(page, '新增授权').trigger('click'); await flushPromises();
 await dialog().get('.form-select-trigger').trigger('click'); await flushPromises();
 const option = new DOMWrapper(document.body).findAll('.form-select-option').find(item => item.text() === '365 天')!;
 expect(option).toBeTruthy(); await option.trigger('click');
 await dialog().get('input[maxlength="80"]').setValue('合成年授权'); await dialog().get('input[value="synthetic-member"]').setValue(true); await dialog().get('input[value="reports:read"]').setValue(true);
 await dialog().get('form').trigger('submit'); await flushPromises();
 const call = mock.request.mock.calls.find(([path, init]) => path === 'agent/grants' && init?.method === 'POST');
 expect(JSON.parse(call![1].body).days).toBe(365);
});

it('paginates grant audit logs without appending old pages and displays safe call details', async () => {
 mock.grants=[grant()];const implementation=mock.request.getMockImplementation()!;
 mock.request.mockImplementation(async(path:string,init?:RequestInit)=>{
  if(path.startsWith('agent/audit?')){const query=new URLSearchParams(path.split('?')[1]),page=Number(query.get('page'));return {items:[{id:page,tool:page===1?'get_report':'grant.update',status:page===1?'denied':'succeeded',occurredAt:Date.now(),details:{event:'call',mode:'read',scope:'reports:read',durationMs:12,parameterFields:['id'],errorCode:'ACCESS_DENIED'}}],total:21,totalPages:2,page,pageSize:20,snapshot:55};}
  return implementation(path,init);
 });
 const page=render();await flushPromises();await button(page,'查看日志').trigger('click');await flushPromises();
 expect(dialog().get('[aria-label="日志分页"]').text()).toContain('共 21 条');expect(button(dialog(),'上一页').element.disabled).toBe(true);
 const details=dialog().get('.agent-audit-detail');await details.get('summary').trigger('click');expect(details.text()).toContain('12 ms');expect(details.text()).toContain('ACCESS_DENIED');expect(details.text()).toContain('只读');
 await button(dialog(),'下一页').trigger('click');await flushPromises();expect(dialog().findAll('.agent-log-entry')).toHaveLength(1);expect(dialog().get('[aria-label="日志分页"]').text()).toContain('第 2 / 2 页');expect(button(dialog(),'下一页').element.disabled).toBe(true);
 expect(mock.request).toHaveBeenCalledWith('agent/audit?grantId=synthetic-grant&page=2&pageSize=20&snapshot=55');
 await button(dialog(),'上一页').trigger('click');await flushPromises();expect(dialog().get('[aria-label="日志分页"]').text()).toContain('第 1 / 2 页');
});
it('filters log status and page size and paginates operation history separately', async () => {
 mock.grants=[grant()];const implementation=mock.request.getMockImplementation()!;
 mock.request.mockImplementation(async(path:string,init?:RequestInit)=>{
  if(path.startsWith('agent/operations?')){const query=new URLSearchParams(path.split('?')[1]);return {items:[{id:'synthetic-operation',tool:'update_report',status:'pending',createdAt:Date.now()}],total:25,totalPages:2,page:Number(query.get('page')),pageSize:20};}
  return implementation(path,init);
 });
 const page=render();await flushPromises();await button(page,'查看日志').trigger('click');await flushPromises();
 await dialog().findAll('[role="tab"]').find(tab=>tab.text()==='操作记录')!.trigger('click');await flushPromises();await button(dialog(),'下一页').trigger('click');await flushPromises();
 expect(mock.request).toHaveBeenCalledWith('agent/operations?grantId=synthetic-grant&page=2&pageSize=20');
 await dialog().get('[aria-label="日志状态"]').trigger('click');await flushPromises();await new DOMWrapper(document.body).findAll('.form-select-option').find(option=>option.text()==='失败')!.trigger('click');await flushPromises();
 expect(mock.request).toHaveBeenCalledWith('agent/operations?grantId=synthetic-grant&page=1&pageSize=20&status=failed');
 await dialog().get('[aria-label="日志每页条数"]').trigger('click');await flushPromises();await new DOMWrapper(document.body).findAll('.form-select-option').find(option=>option.text()==='每页 50 条')!.trigger('click');await flushPromises();
 expect(mock.request).toHaveBeenCalledWith('agent/operations?grantId=synthetic-grant&page=1&pageSize=50&status=failed');
});
it('keeps the current log page and shows the error if loading another page fails',async()=>{
 mock.grants=[grant()];const implementation=mock.request.getMockImplementation()!;
 mock.request.mockImplementation(async(path:string,init?:RequestInit)=>{
  if(path.includes('agent/audit?')&&path.includes('page=2'))throw Error('合成翻页失败');
  const result=await implementation(path,init);return path.startsWith('agent/audit?')?{...result,total:25,totalPages:2}:result;
 });
 const page=render();await flushPromises();await button(page,'查看日志').trigger('click');await flushPromises();await button(dialog(),'下一页').trigger('click');await flushPromises();
 expect(dialog().get('[role="alert"]').text()).toContain('合成翻页失败');expect(dialog().get('[aria-label="日志分页"]').text()).toContain('第 1 / 2 页');expect(dialog().findAll('.agent-log-entry')).toHaveLength(1);
});
it('filters tools by label or name without changing hidden grant selections', async () => {
  mock.grants = [{ ...grant(), scopes: ['reports:read', 'reports:write'] }];
  const page = render(); await flushPromises(); await button(page, '调整授权范围').trigger('click'); await flushPromises();
  const search = dialog().get('input[type=search]');
  await search.setValue('编辑报告');
  expect(dialog().findAll('.tool-options label')).toHaveLength(1);
  expect(dialog().get('.tool-options input').element.checked).toBe(false);
  await search.setValue('GET_REPORT');
  expect(dialog().get('.tool-options input').element.checked).toBe(true);
  await search.setValue('不存在的操作');
  expect(dialog().text()).toContain('没有匹配');
  await dialog().get('form').trigger('submit'); await flushPromises();
  const call = mock.request.mock.calls.find(([path]) => path === 'agent/grants/synthetic-grant');
  expect(JSON.parse(call![1].body).toolNames).toEqual(['get_report']);
});
