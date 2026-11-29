import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App.vue';

// The application, session loader and both forms are real. Only the HTTP boundary
// and the authenticated workspace are substituted.
vi.mock('../src/layouts/AppShell.vue', () => ({
  default: { template: '<main>已进入工作区</main>' }
}));

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(status === 200 ? { ok: true, data } : { ok: false, message: data }), { status });
}

afterEach(() => vi.unstubAllGlobals());

it('keeps the workspace locked through failed login and password changes until the refreshed session permits entry', async () => {
  let authenticated = false;
  let mustChangePassword = true;
  const newPassword = 'synthetic-new';
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/session')) return reply({ authenticated, mustChangePassword, authMode: 'local' });
    if (path.endsWith('/auth/login')) {
      const credentials = JSON.parse(String(init?.body));
      authenticated = init?.method === 'POST' && credentials.username === 'tester' && credentials.password === 'synthetic-current';
      return authenticated ? reply({}) : reply('账号或密码有误', 401);
    }
    if (path.endsWith('/auth/password')) {
      const body = JSON.parse(String(init?.body));
      if (init?.method !== 'PUT' || body.newPassword !== newPassword || body.confirmPassword !== newPassword) {
        return reply('新密码不可用', 400);
      }
      mustChangePassword = false;
      return reply({});
    }
    if (path.endsWith('/account/preferences')) return reply({});
    if (path.endsWith('/members') || path.endsWith('/notifications')) return reply([]);
    throw new Error('Unexpected request: ' + path);
  });
  vi.stubGlobal('fetch', fetchMock);
  const wrapper = mount(App);
  const submit = async () => {
    await wrapper.get('form').trigger('submit');
    await flushPromises();
  };
  try {
    await flushPromises();
    await wrapper.get('[autocomplete=username]').setValue('tester');
    await wrapper.get('[autocomplete=current-password]').setValue('synthetic-invalid');
    await submit();
    expect(wrapper.get('.login-error').text()).toBe('账号或密码有误');
    await wrapper.get('[autocomplete=current-password]').setValue('synthetic-current');
    await submit();

    const [password, confirmation] = wrapper.findAll('[autocomplete=new-password]');
    await password.setValue('synthetic-rejected');
    await confirmation.setValue(newPassword);
    await submit();
    expect(wrapper.get('.login-error').text()).toContain('不一致');
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/auth/password'))).toBe(false);
    await confirmation.setValue('synthetic-rejected');
    await submit();
    expect(wrapper.get('.login-error').text()).toBe('新密码不可用');
    expect(wrapper.text()).not.toContain('已进入工作区');

    await password.setValue(newPassword);
    await confirmation.setValue(newPassword);
    await submit();
    expect(wrapper.text()).toContain('已进入工作区');
    expect(wrapper.find('form').exists()).toBe(false);
  } finally {
    wrapper.unmount();
  }
});

it('directs unauthenticated fnOS users to the gateway without a local login form', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => reply({ authenticated: false, authMode: 'fnos' })));
  const wrapper = mount(App);
  try {
    await flushPromises();
    expect(wrapper.text()).toContain('请从 fnOS 桌面或应用网关打开');
    expect(wrapper.find('form').exists()).toBe(false);
  } finally {
    wrapper.unmount();
  }
});
