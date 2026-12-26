<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { BookOpen, Check, Copy, Download, FileClock, KeyRound, Plus, RefreshCw, Settings2, ShieldCheck, Link2, CircleHelp, Server, ChevronDown } from '@lucide/vue';
import AgentSettingsDialog from '../../components/AgentSettingsDialog.vue';
import FormSelect from '../../components/FormSelect.vue';
import { useAppContext } from '../../composables/useAppContext';
import { useConfirm } from '../../composables/useConfirm';
import { request, apiUrl } from '../../utils/api';
import { copyTextToClipboard } from '../../utils/clipboard';

type Capability = { name: string; description: string; scope: string; confirm: boolean; extraScopes: string[] };
type Grant = { id: string; name: string; members: string[]; scopes: string[]; directScopes: string[]; toolNames: string[]; expiresAt: number; createdAt?: number; lastUsedAt?: number; revokedAt?: number };
const app = useAppContext(), route = useRoute(), confirmDialog = useConfirm();
const activeTab = ref<'service' | 'connections'>('connections');
const modal = ref<'grant' | 'token' | 'logs' | 'operation' | 'agent' | null>(null);
const editingGrantId = ref(''), logGrant = ref<Grant>(), operation = ref<any>();
const grants = ref<Grant[]>([]), capabilities = ref<Capability[]>([]), scopes = ref<string[]>([]);
const configurationReady = ref(false), savedServiceSettings = ref('');
const serviceDirty = computed(() => !!savedServiceSettings.value && JSON.stringify(settings.value) !== savedServiceSettings.value);
const loading = ref(true), busy = ref(false), logsLoading = ref(false), operationLoading = ref(false);
const error = ref(''), modalError = ref(''), message = ref('');
const operations = ref<any[]>([]), audit = ref<any[]>([]);
const logPageSize = ref('20'), logStatus = ref('all'), auditSnapshot = ref<number>();
const logPaging = ref({ audit: { page: 1, total: 0, totalPages: 1 }, operations: { page: 1, total: 0, totalPages: 1 } });
const logTab = ref<'audit' | 'operations'>('audit');
const currentLogPage = computed(() => logPaging.value[logTab.value]);
const logStatusOptions = [{value:'all',label:'全部状态'},...Object.entries({succeeded:'已完成',failed:'失败',denied:'权限拒绝',pending:'待确认',running:'执行中',rejected:'已拒绝',expired:'已过期',conflict:'内容冲突',unknown:'结果待核对'}).map(([value,label])=>({value,label}))];
const auditEventLabel = (value: string) => ({call:'客户端调用',execution:'操作执行',grant:'授权调整',discovery:'工具发现'} as Record<string,string>)[value] ?? '历史记录';
const auditModeLabel = (value: string) => ({read:'只读',direct:'授权直接执行',confirmation:'应用确认',policy:'授权管理'} as Record<string,string>)[value] ?? '未记录';
const auditErrorLabel = (value: string) => ({ACCESS_DENIED:'当前连接无权执行，或授权已经失效',INVALID_ARGUMENTS:'提交字段或类型不符合要求',NOT_FOUND:'目标不存在或不可访问',CONFLICT:'请求内容或版本冲突',RATE_LIMITED:'调用过于频繁，请稍后重试',SERVICE_UNAVAILABLE:'服务正在维护或暂不可用',EXECUTION_FAILED:'执行失败，请结合关联操作核对',OUTCOME_UNKNOWN:'结果待核对，请勿重复提交',REJECTED_BY_USER:'用户拒绝了本次操作',DATA_CHANGED:'确认前数据已变化，请重新准备',EXPIRED:'操作已超过确认有效期'} as Record<string,string>)[value] ?? '—';
const name = ref(''), days = ref('30'), selected = ref<string[]>([]), direct = ref<string[]>([]), memberIds = ref<string[]>([]), blockedTools = ref<string[]>([]);
const token = ref(''), tokenCopied = ref(false), secretInputs = ref<Record<string, string>>({});
const appEntryUrl = window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '');
const agentPromptCopied = ref(false), refreshingStatus = ref(false);
const publishedConnection = computed(() => savedServiceSettings.value ? JSON.parse(savedServiceSettings.value) as { enabled: boolean; publicUrl: string } : null);
const agentGuideUrl = computed(() => { try { return publishedConnection.value?.publicUrl ? new URL('/mcp/agent.md', publishedConnection.value.publicUrl).toString() : ''; } catch { return ''; } });
const agentConnectReady = computed(() => !!publishedConnection.value?.enabled && !!agentGuideUrl.value);
const agentPrompt = computed(() => `请读取 ${agentGuideUrl.value}，完成健康档案 MCP 接入、只读连接自检和本地说明更新机制。不要输出或写入 Token；缺少凭据或需要重连时告诉我具体步骤，新增权限仍由我在应用确认。`);
function openAgentGuide() { agentPromptCopied.value = false; modalError.value = ''; modal.value = 'agent'; }
async function copyAgentPrompt() { agentPromptCopied.value = await copyTextToClipboard(agentPrompt.value); if (!agentPromptCopied.value) modalError.value = '复制失败，请手动复制接入指令'; }
const sharedPort = ref(false), listener = ref<{ listening: boolean; host: string | null; port: number | null; enabled?: boolean; error?: string | null }>();
const settings = ref({ enabled: false, listenMode: 'local', listenPort: 3346, publicUrl: '', consoleUrl: window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '') });
const serviceStatus = computed(() => !configurationReady.value ? '读取中' : serviceDirty.value ? '待保存' : !publishedConnection.value?.enabled ? '未启用' : listener.value?.listening ? '运行中' : '已启用 · 未运行');
const restartAvailable = computed(() => !!publishedConnection.value?.enabled && !!settings.value.enabled && !listener.value?.listening && !serviceDirty.value);
function applyServiceSettings(value: typeof settings.value) {
 settings.value = { enabled: value.enabled, listenMode: value.listenMode, listenPort: value.listenPort, publicUrl: value.publicUrl || (sharedPort.value ? window.location.origin + '/mcp' : ''), consoleUrl: appEntryUrl };
 savedServiceSettings.value = JSON.stringify(settings.value); configurationReady.value = true;
}
async function refreshServiceStatus() {
 if (refreshingStatus.value || loading.value || busy.value) return;
 refreshingStatus.value = true; error.value = '';
 try { const data = await request<any>('agent/settings', { cache: 'no-store' }); listener.value = data.listener; if (!serviceDirty.value) applyServiceSettings(data.settings); }
 catch (cause) { error.value = cause instanceof Error ? cause.message : '刷新服务状态失败'; }
 finally { refreshingStatus.value = false; }
}
const isAdmin = computed(() => app.session.value?.isAdmin);
const domainLabels: Record<string, string> = { context: '连接上下文', export: '成员资料导出', overview: '成员概览', records: '健康记录与资料分组', member_admin: '成员合并管理', members: '成员', reports: '报告及指标', measurements: '日常测量', symptoms: '症状', medications: '用药与服药', vaccinations: '接种', processes: '健康历程', trends: '趋势与视图', reminders: '提醒', notifications: '通知', trash: '回收站', backups: '完整备份', maintenance: '指标目录', settings: 'AI 与 OCR 配置', accounts: '本地账号', audit: '日志审计', feedback: '反馈', files: '报告上传', identity: '报告身份信息' };
const statusLabel = (status: string) => ({ pending: '待确认', running: '执行中', succeeded: '已完成', failed: '失败', unknown: '结果待核对', rejected: '已拒绝', expired: '已过期', conflict: '内容已变化', denied: '权限拒绝', replayed: '重复请求' } as Record<string, string>)[status] ?? status;
const scopeLabel = (scope: string) => `${domainLabels[scope.split(':')[0]] ?? scope.split(':')[0]} · ${scope.endsWith(':write') ? '写入' : '读取'}`;
const scopeGroups = computed(() => [...new Set(scopes.value.map(scope => scope.split(':')[0]))].map(domain => ({ domain, label: domainLabels[domain] ?? domain, scopes: scopes.value.filter(scope => scope.startsWith(domain + ':')) })));
const eligibleTools = computed(() => capabilities.value.filter(tool => selected.value.includes(tool.scope) && tool.extraScopes.every(scope => selected.value.includes(scope))));
const toolQuery = ref('');
const filteredTools = computed(() => {
  const query = toolQuery.value.trim().toLowerCase();
  return eligibleTools.value.filter(tool => (tool.description + ' ' + tool.name).toLowerCase().includes(query));
});
const selectedToolCount = computed(() => eligibleTools.value.filter(tool => !blockedTools.value.includes(tool.name)).length);
const availableMemberIds = computed(() => app.allMembers.value.map(member => member.id));
const allMembersSelected = computed(() => availableMemberIds.value.length > 0 && availableMemberIds.value.every(id => memberIds.value.includes(id)));
const allPermissionsSelected = computed(() => scopes.value.length > 0 && scopes.value.every(scope => selected.value.includes(scope)) && eligibleTools.value.every(tool => !blockedTools.value.includes(tool.name)));
function toggleAllMembers() { memberIds.value = allMembersSelected.value ? [] : [...availableMemberIds.value]; }
function toggleAllPermissions() {
  if (allPermissionsSelected.value) { selected.value = []; direct.value = []; blockedTools.value = []; }
  else { selected.value = [...scopes.value]; blockedTools.value = []; }
}

const modalTitle = computed(() => modal.value === 'grant' ? editingGrantId.value ? '调整授权范围' : '新增授权' : modal.value === 'token' ? '授权已创建' : modal.value === 'logs' ? `${logGrant.value?.name ?? ''} · 日志` : modal.value === 'agent' ? '交给 Agent 接入' : '操作详情与确认');
const modalDescription = computed(() => modal.value === 'grant' ? editingGrantId.value ? '修改立即生效，原 Token 和有效期保持不变。' : '为一个客户端创建独立授权，按需选择可访问的成员和操作。' : modal.value === 'token' ? 'Token 仅展示这一次，关闭后无法再次查看。' : modal.value === 'logs' ? '仅显示这条授权的调用记录与操作。' : modal.value === 'agent' ? '把指令交给 Agent，由它配置当前客户端、检查连接并安装本地更新说明。' : '请核对提交内容，确认后执行。');
const dateText = (value?: number) => value ? new Date(value).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '尚未调用';
const grantStatus = (grant: Grant) => grant.revokedAt ? '已撤销' : grant.expiresAt <= Date.now() ? '已过期' : '有效';
const grantEditable = (grant: Grant) => !grant.revokedAt && grant.expiresAt > Date.now();
const memberSummary = (grant: Grant) => grant.members.map(id => app.allMembers.value.find(member => member.id === id)?.displayName ?? id).join('、') || '未授权成员';
const domainSummary = (grant: Grant) => { const domains = [...new Set(grant.scopes.map(scope => scope.split(':')[0]))]; return domains.slice(0, 2).map(domain => domainLabels[domain] ?? domain).join('、') + (domains.length > 2 ? ` 等 ${domains.length} 类` : ''); };
const toolLabel = (tool: string) => ({ 'grant.create': '创建授权', 'grant.update': '调整授权范围', 'grant.revoke': '撤销授权', 'mcp.tools.list': '发现可用工具', 'unknown_tool': '未知工具调用', 'get_context': '读取授权与部署信息', 'list_capabilities': '查询连接能力', 'get_operation': '查询操作状态', 'list_operations': '查询近期操作' } as Record<string, string>)[tool] ?? capabilities.value.find(item => item.name === tool)?.description ?? tool;
const body = (value: unknown) => ({ method: 'POST', body: JSON.stringify(value) });
let logsSequence = 0, operationSequence = 0;
function closeModal() {
  if (busy.value) return;
  modal.value = null; token.value = ''; secretInputs.value = {}; modalError.value = '';
  logsSequence++; operationSequence++;
}
function resetGrantForm() { toolQuery.value = ''; editingGrantId.value = ''; name.value = ''; days.value = '30'; selected.value = []; direct.value = []; memberIds.value = []; blockedTools.value = []; }
function newGrant() { resetGrantForm(); modalError.value = configurationReady.value ? '' : error.value; modal.value = 'grant'; }
function editGrant(grant: Grant) {
  resetGrantForm(); editingGrantId.value = grant.id; name.value = grant.name;
  selected.value = [...grant.scopes]; direct.value = [...grant.directScopes]; memberIds.value = [...grant.members];
  blockedTools.value = capabilities.value.filter(tool => grant.scopes.includes(tool.scope) && !grant.toolNames.includes(tool.name)).map(tool => tool.name);
  modalError.value = ''; modal.value = 'grant';
}
function toggleTool(tool: string, checked: boolean) { blockedTools.value = checked ? blockedTools.value.filter(name => name !== tool) : [...blockedTools.value, tool]; }
async function load() {
  loading.value = true; error.value = '';
  try {
    const data = await request<any>('agent/settings', { cache: 'no-store' });
    sharedPort.value = !!data.sharedPort; capabilities.value = (data.capabilities ?? []).map((tool: any) => ({ ...tool, extraScopes: tool.extraScopes ?? [] })); scopes.value = data.scopes;
    applyServiceSettings(data.settings); listener.value = data.listener;
    grants.value = await request<Grant[]>('agent/grants');
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '读取授权失败，请重试'; if (modal.value === 'grant' && !configurationReady.value) modalError.value = error.value; }
  finally { loading.value = false; }
}
async function perform(action: () => Promise<void>) {
  if (busy.value) return; busy.value = true; modalError.value = ''; error.value = ''; message.value = '';
  try { await action(); } catch (cause) { const text = cause instanceof Error ? cause.message : '操作失败，请重试'; if (modal.value) modalError.value = text; else error.value = text; }
  finally { busy.value = false; }
}
async function issue() {
  await perform(async () => {
    const payload = { name: name.value, memberIds: memberIds.value, scopes: selected.value, directScopes: direct.value.filter(scope => selected.value.includes(scope)), days: Number(days.value), toolNames: eligibleTools.value.filter(tool => !blockedTools.value.includes(tool.name)).map(tool => tool.name) };
    if (editingGrantId.value) { await request('agent/grants/' + editingGrantId.value, { ...body(payload), method: 'PUT' }); modal.value = null; message.value = '授权范围已更新'; }
    else { const result = await request<any>('agent/grants', body(payload)); token.value = result.token; tokenCopied.value = false; modal.value = 'token'; }
    resetGrantForm(); await load();
  });
}
async function copyToken() { tokenCopied.value = await copyTextToClipboard(token.value); if (!tokenCopied.value) modalError.value = '复制失败，请手动选择并复制 Token'; }
async function save() { await perform(async () => { const result = await request<any>('agent/settings', { ...body(settings.value), method: 'PUT' }); applyServiceSettings(result.settings); listener.value = result.listener; message.value = result.listener.listening ? 'MCP 服务已启动' : result.settings.enabled ? '配置已保存，请检查监听状态' : 'MCP 服务已停用'; }); }
function revoke(grant: Grant) {
  confirmDialog.ask({ title: '撤销授权', message: `撤销“${grant.name}”后，该客户端将无法继续访问。需要使用时请创建新授权。`, confirmText: '撤销授权', danger: true, run: () => perform(async () => { await request('agent/revoke', body({ id: grant.id })); await load(); message.value = '授权已撤销'; }) });
}
async function loadLogs(page = 1) {
  if (!logGrant.value) return;
  const id = logGrant.value.id, tab = logTab.value, sequence = ++logsSequence;
  logsLoading.value = true; modalError.value = '';
  if (page === 1) auditSnapshot.value = undefined;
  try {
    const query = new URLSearchParams({ grantId: id, page: String(page), pageSize: logPageSize.value });
    if (logStatus.value !== 'all') query.set('status', logStatus.value);
    if (tab === 'audit' && auditSnapshot.value !== undefined) query.set('snapshot', String(auditSnapshot.value));
    const result = await request<any>('agent/' + (tab === 'audit' ? 'audit' : 'operations') + '?' + query);
    if (sequence !== logsSequence) return;
    if (tab === 'audit') { audit.value = result.items; auditSnapshot.value = result.snapshot; } else operations.value = result.items;
    logPaging.value[tab] = { page: result.page, total: result.total, totalPages: result.totalPages };
  } catch (cause) { if (sequence === logsSequence) modalError.value = cause instanceof Error ? cause.message : '读取日志失败，请重试'; }
  finally { if (sequence === logsSequence) logsLoading.value = false; }
}
function changeLogTab(tab: 'audit' | 'operations') { logTab.value = tab; void loadLogs(); }
function openLogs(grant: Grant) {
 logGrant.value = grant; audit.value = []; operations.value = []; auditSnapshot.value = undefined;
 logPaging.value = { audit: {page:1,total:0,totalPages:1}, operations: {page:1,total:0,totalPages:1} }; logPageSize.value='20';logStatus.value='all';
 logTab.value = 'audit'; modalError.value = ''; modal.value = 'logs'; void loadLogs();
}
async function inspect(id: string) {
  const sequence = ++operationSequence; modal.value = 'operation'; operation.value = undefined; operationLoading.value = true; modalError.value = '';
  try { const value = await request<any>('agent/operations/' + encodeURIComponent(id)); if (sequence !== operationSequence) return; operation.value = value; secretInputs.value = Object.fromEntries((value.secretFields ?? []).map((field: string) => [field, ''])); }
  catch (cause) { if (sequence === operationSequence) modalError.value = cause instanceof Error ? cause.message : '读取操作失败，请重试'; }
  finally { if (sequence === operationSequence) operationLoading.value = false; }
}
async function decide(reject: boolean) { await perform(async () => { const id = operation.value.id; await request('agent/decide', body({ id, reject, secrets: reject ? {} : secretInputs.value })); secretInputs.value = {}; await inspect(id); }); }
onMounted(async () => { await load(); if (typeof route.query.operation === 'string') await inspect(route.query.operation); });
function resetTransientState() { modal.value = null; logsSequence++; operationSequence++; token.value = ''; secretInputs.value = {}; modalError.value = ''; }
let hasActivated = false;
onActivated(() => { if (hasActivated) void refreshServiceStatus(); hasActivated = true; });
onDeactivated(resetTransientState);
onBeforeUnmount(resetTransientState);
</script>

<template>
  <div class="agent-page">
  <section class="settings-page agent-settings" :inert="modal ? true : undefined">
    <div class="page-intro"><div><h2>MCP / Agent 接入</h2><p>管理客户端连接与访问权限</p></div><div class="agent-help-links"><button type="button" @click="openAgentGuide"><BookOpen :size="15" />交给 Agent 接入</button><a :href="apiUrl('agent/client-setup')" download><Download :size="15" />配置脚本</a></div></div>
    <nav class="agent-tabs" role="tablist" aria-label="MCP 设置"><button role="tab" :aria-selected="activeTab === 'service'" @click="activeTab = 'service'">服务配置</button><button role="tab" :aria-selected="activeTab === 'connections'" @click="activeTab = 'connections'">连接授权</button></nav>
    <p v-if="error" class="inline-panel-error" role="alert">{{ error }}</p><p v-if="message" class="agent-message" role="status"><Check :size="16" />{{ message }}</p>

    <section v-if="activeTab === 'connections'" class="settings-card grant-list-card">
      <header class="grant-list-toolbar"><div><h3>连接授权 <span>{{ grants.length }}</span></h3><p>每个客户端独立授权，随时调整范围或撤销。</p></div><button class="primary-button" :disabled="busy" @click="newGrant"><Plus :size="16" />新增授权</button></header>
      <p v-if="loading" class="agent-empty" role="status">正在加载授权…</p>
      <div v-else-if="!grants.length" class="agent-empty"><KeyRound :size="32" /><strong>还没有连接授权</strong><p>点击“新增授权”，为客户端设置可访问的成员和操作。</p></div>
      <div v-else class="grant-list" aria-label="授权列表">
        <div class="grant-list-head" aria-hidden="true"><span>授权连接</span><span>可操作范围</span><span>状态 / 有效期</span><span>操作</span></div>
        <article v-for="grant in grants" :key="grant.id" class="grant-row" :aria-label="grant.name">
          <div class="grant-identity"><span class="grant-icon"><KeyRound :size="19" /></span><div><strong>{{ grant.name }}</strong><p>最近调用：{{ dateText(grant.lastUsedAt) }}</p></div></div>
          <div class="grant-range"><span :title="memberSummary(grant)">{{ memberSummary(grant) }}</span><p :title="grant.scopes.map(scopeLabel).join('、')">{{ domainSummary(grant) || '未选择能力' }} · {{ grant.toolNames?.length ?? 0 }} 项操作</p></div>
          <div class="grant-validity"><span class="grant-status" :class="{ active: grantEditable(grant) }">{{ grantStatus(grant) }}</span><p>{{ dateText(grant.expiresAt) }} 到期</p></div>
          <div class="grant-actions"><button type="button" @click="openLogs(grant)"><FileClock :size="14" />查看日志</button><button v-if="grantEditable(grant)" type="button" @click="editGrant(grant)"><Settings2 :size="14" />调整授权范围</button><button v-if="!grant.revokedAt" type="button" class="grant-revoke" :disabled="busy" @click="revoke(grant)">撤销</button></div>
        </article>
      </div>
    </section>

    <section v-else class="agent-service-card" aria-labelledby="agent-service-title">
      <header class="service-heading"><div class="service-heading-main"><span class="service-heading-icon"><ShieldCheck :size="22" /></span><div><h3 id="agent-service-title">MCP 服务</h3><p>管理接入方式与客户端访问地址</p></div></div><div class="service-state-actions"><button type="button" class="agent-text-button" :disabled="refreshingStatus || loading || busy" aria-label="刷新服务状态" @click="refreshServiceStatus"><RefreshCw :size="14" />{{ refreshingStatus ? '刷新中' : '刷新' }}</button><span class="service-state" :class="{ running: listener?.listening && !serviceDirty }"><span></span>{{ serviceStatus }}</span></div></header>
      <div v-if="!configurationReady" class="service-config-pending"><p role="status">{{ loading ? '正在读取服务配置…' : '服务配置读取失败' }}</p><button v-if="!loading" class="secondary-button" @click="load">重试</button></div>
      <div v-else-if="!isAdmin" class="service-readonly"><ShieldCheck :size="20" /><p>请联系管理员启用 MCP 服务，你可以在“连接授权”中管理自己的授权。</p></div>
      <form v-else class="service-form" @submit.prevent="save">
        <label class="toggle-row service-toggle"><div><strong>启用 MCP 服务</strong><span>允许已授权的客户端连接此应用</span></div><input v-model="settings.enabled" class="switch" type="checkbox" aria-label="启用 MCP 服务" :disabled="busy || !configurationReady"></label>
        <div class="service-mode"><Server :size="18" /><div><strong>{{ sharedPort ? 'Docker · 共用应用端口' : '飞牛 · 独立监听端口' }}</strong><p>{{ sharedPort ? '复用现有服务端口，无需增加端口映射，接入路径为 /mcp。' : '应用页面和操作确认继续经过飞牛网关，MCP 客户端使用独立入口。' }}</p></div></div>
        <fieldset v-if="!sharedPort" class="service-section"><legend>监听设置</legend><div class="agent-form-grid service-listen-grid"><label><span>监听范围</span><FormSelect v-model="settings.listenMode" :options="[{ value: 'local', label: '仅本机' }, { value: 'lan', label: '局域网' }]" aria-label="监听范围" /></label><label><span>监听端口</span><input v-model.number="settings.listenPort" type="number" min="1024" max="65535" required></label></div><p class="service-field-hint">{{ settings.listenMode === 'local' ? '仅本机程序可连接，或通过本机反向代理转发。' : '允许局域网内的客户端连接，请确认 NAS 防火墙已放行此端口。' }}</p></fieldset>
        <fieldset class="service-section"><legend>连接地址</legend><label class="service-address-label"><span>客户端访问地址</span><div class="service-url-input"><Link2 :size="16" /><input v-model="settings.publicUrl" type="url" :required="settings.enabled" :placeholder="sharedPort ? 'http://NAS地址:3334/mcp' : 'http://NAS地址:3346/mcp'"></div><small>填写客户端实际可访问的完整地址，路径以 /mcp 结尾。</small></label><div class="service-confirmation"><ShieldCheck :size="16" /><div><strong>人工确认在当前应用内完成</strong><p>自动使用当前应用地址，无需配置</p><code>{{ settings.consoleUrl }}</code></div></div></fieldset>

        <p v-if="restartAvailable" class="inline-panel-error" role="alert">{{ listener?.error || '启用配置已保存，但监听未运行，请点击重新启动。' }}</p>
        <div class="service-help"><CircleHelp :size="16" /><p>启用服务后，还需在“连接授权”中为客户端分配权限。云端客户端需使用可达地址，跨公网请配置 HTTPS。</p></div>
        <footer class="service-footer"><span :class="{ 'has-changes': serviceDirty }">{{ serviceDirty ? '有未保存的更改，保存后生效' : restartAvailable ? '服务尚未运行，可以重新启动' : listener?.listening ? '当前配置已生效' : '服务已停用' }}</span><button class="primary-button" :disabled="busy || !configurationReady || (!serviceDirty && !restartAvailable)">{{ busy ? '正在保存…' : restartAvailable ? '重新启动' : '保存配置' }}</button></footer>
      </form>
    </section>
  </section>

  <AgentSettingsDialog :open="modal !== null" :title="modalTitle" :description="modalDescription" :busy="busy" @close="closeModal">
    <p v-if="modalError" class="inline-panel-error" role="alert">{{ modalError }}</p>
    <div v-if="modal === 'grant' && !configurationReady" class="grant-config-loading"><p role="status">{{ modalError ? '读取授权配置失败，请重试' : '正在加载可授权的成员与操作…' }}</p><button v-if="modalError" class="secondary-button" :disabled="loading" @click="load">重试</button></div>
    <form v-else-if="modal === 'grant'" id="agent-grant-form" class="grant-form" @submit.prevent="issue">
      <div class="agent-form-grid" :class="{ 'single-field': editingGrantId }"><label><span>授权名称 <span class="agent-required">*</span></span><input v-model="name" required maxlength="80" placeholder="例如：我的 Codex"></label><label v-if="!editingGrantId">有效期<FormSelect v-model="days" :options="[{ value: '7', label: '7 天' }, { value: '30', label: '30 天' }, { value: '90', label: '90 天' }, { value: '365', label: '365 天' }]" aria-label="有效期" /></label></div>
      <fieldset><legend class="grant-section-heading"><span>可访问成员<small>已选 {{ memberIds.filter(id => availableMemberIds.includes(id)).length }} / {{ availableMemberIds.length }}</small></span><button type="button" :aria-label="allMembersSelected ? '取消全选成员' : '全选成员'" :disabled="busy || !availableMemberIds.length" @click="toggleAllMembers">{{ allMembersSelected ? '取消全选' : '全选' }}</button></legend><div class="agent-member-options"><label v-for="member in app.allMembers.value" :key="member.id" class="agent-check"><input v-model="memberIds" type="checkbox" :value="member.id">{{ member.displayName }}</label><p v-if="!app.allMembers.value.length" class="preview-hint">暂无可授权成员</p></div></fieldset>
      <fieldset><legend class="grant-section-heading"><span>可操作范围<small>已选 {{ scopes.filter(scope => selected.includes(scope)).length }} / {{ scopes.length }}</small></span><button type="button" :aria-label="allPermissionsSelected ? '取消全选权限' : '全选权限'" :disabled="busy || !scopes.length" @click="toggleAllPermissions">{{ allPermissionsSelected ? '取消全选' : '全选' }}</button></legend><div class="scope-options"><div v-for="group in scopeGroups" :key="group.domain" class="scope-option"><strong>{{ group.label }}</strong><div class="scope-permissions"><label v-for="scope in group.scopes" :key="scope" class="agent-check"><input v-model="selected" type="checkbox" :value="scope">{{ scope.endsWith(':write') ? '写入' : '读取' }}</label></div><label v-if="selected.includes(group.domain + ':write')" class="agent-check direct-option"><input v-model="direct" type="checkbox" :value="group.domain + ':write'">普通写入可直接执行</label></div></div></fieldset>
      <p v-if="isAdmin" class="preview-hint">管理员本人的档案操作审计不受所选成员限制，请仅向可信客户端开放。</p>
      <details v-if="eligibleTools.length" class="agent-tool-details"><summary>细化具体操作 <span>已选 {{ selectedToolCount }} / {{ eligibleTools.length }} 项</span></summary>
        <input v-model="toolQuery" type="search" aria-label="搜索具体操作" placeholder="搜索操作名称或工具名，如报告校对" @keydown.enter.prevent />
        <p v-if="!filteredTools.length" class="preview-hint">已选权限内没有匹配的操作</p>
        <div v-else class="tool-options"><label v-for="tool in filteredTools" :key="tool.name" class="agent-check"><input type="checkbox" :checked="!blockedTools.includes(tool.name)" @change="toggleTool(tool.name, ($event.target as HTMLInputElement).checked)"><span>{{ tool.description }}<small v-if="tool.confirm">需应用确认</small></span></label></div></details>
      <p class="preview-hint">开启“普通写入可直接执行”后，该范围内的普通写入无需逐次确认；关闭时需在应用中确认。高影响操作始终需要确认，后续新增能力不会自动加入此授权。</p>
    </form>

    <section v-else-if="modal === 'token'" class="token-result"><span class="token-success"><Check :size="24" /></span><p>请妥善保存，并在客户端使用此 Token。</p><label>新连接 Token<input :value="token" readonly aria-label="新连接 Token" @focus="($event.target as HTMLInputElement).select()"></label><button class="secondary-button" @click="copyToken"><component :is="tokenCopied ? Check : Copy" :size="15" />{{ tokenCopied ? '已复制' : '复制 Token' }}</button><p class="preview-hint">连接使用 Streamable HTTP，Authorization Header 为 Bearer 加空格及 Token。</p></section>

    <section v-else-if="modal === 'logs'" class="grant-log-panel" :aria-busy="logsLoading">
      <div class="log-toolbar"><div class="log-tabs" role="tablist" aria-label="日志类型"><button role="tab" :aria-selected="logTab === 'audit'" @click="changeLogTab('audit')">审计日志</button><button role="tab" :aria-selected="logTab === 'operations'" @click="changeLogTab('operations')">操作记录</button></div><button class="agent-text-button" :disabled="logsLoading" @click="loadLogs()"><RefreshCw :size="14" />刷新</button></div>
      <div class="agent-log-filters"><FormSelect v-model="logStatus" :options="logStatusOptions" aria-label="日志状态" :disabled="logsLoading" @change="loadLogs()" /><FormSelect v-model="logPageSize" :options="[{value:'10',label:'每页 10 条'},{value:'20',label:'每页 20 条'},{value:'50',label:'每页 50 条'}]" aria-label="日志每页条数" :disabled="logsLoading" @change="loadLogs()" /></div>
      <p class="preview-hint">调用详情仅记录执行信息与提交字段名，不记录参数值、报告内容或凭据。耗时不包含等待人工确认的时间。</p>
      <p v-if="logsLoading" class="agent-log-loading" role="status">正在加载日志…</p>
      <template v-if="logTab === 'audit'"><p v-if="!logsLoading && !audit.length" class="agent-empty">暂无审计日志</p>
        <article v-for="item in audit" :key="item.id" class="agent-log-entry">
          <details class="agent-audit-detail"><summary><span class="audit-summary-main"><strong>{{ toolLabel(item.tool) }}</strong><span class="agent-log-meta"><time>{{ dateText(item.occurredAt) }}</time><span>{{ auditEventLabel(item.details?.event) }}</span><span v-if="item.details?.durationMs !== undefined">{{ item.details.durationMs }} ms</span></span></span><span class="audit-summary-status">{{ statusLabel(item.status) }}</span><span class="audit-summary-toggle">详情<ChevronDown :size="14" /></span></summary><dl><dt>调用编号</dt><dd>#{{ item.id }}</dd><dt>工具</dt><dd>{{ item.tool }}</dd><dt>执行方式</dt><dd>{{ auditModeLabel(item.details?.mode) }}</dd><dt>能力权限</dt><dd>{{ item.details?.scope ? scopeLabel(item.details.scope) : '未记录' }}</dd><dt>耗时</dt><dd>{{ item.details?.durationMs === undefined ? '未记录' : item.details.durationMs + ' ms' }}</dd><dt>提交字段</dt><dd>{{ item.details?.parameterFields?.length ? item.details.parameterFields.join('、') : '无字段或未记录' }}</dd><dt>关联操作</dt><dd>{{ item.operationId || '—' }}</dd><template v-if="item.details?.errorCode"><dt>结果说明</dt><dd>{{ auditErrorLabel(item.details.errorCode) }}（{{ item.details.errorCode }}）</dd></template></dl><button v-if="item.operationId" class="agent-text-button audit-operation-link" @click="inspect(item.operationId)">查看操作</button></details>
        </article>
      </template>
      <template v-else><p v-if="!logsLoading && !operations.length" class="agent-empty">暂无操作记录</p><button v-for="item in operations" :key="item.id" class="agent-log-row operation-row" @click="inspect(item.id)"><div><strong>{{ toolLabel(item.tool) }}</strong><span class="agent-log-meta"><time>{{ dateText(item.createdAt) }}</time><span v-if="item.status === 'pending' && item.expiresAt">{{ dateText(item.expiresAt) }} 前确认</span></span></div><span>{{ statusLabel(item.status) }}</span><span>查看详情 →</span></button></template>
      <nav class="agent-log-pagination" aria-label="日志分页"><span>共 {{ currentLogPage.total }} 条 · 第 {{ currentLogPage.page }} / {{ currentLogPage.totalPages }} 页</span><div><button class="secondary-button" :disabled="logsLoading || currentLogPage.page <= 1" @click="loadLogs(currentLogPage.page - 1)">上一页</button><button class="secondary-button" :disabled="logsLoading || currentLogPage.page >= currentLogPage.totalPages" @click="loadLogs(currentLogPage.page + 1)">下一页</button></div></nav>
    </section>
    <section v-else-if="modal === 'agent'" class="agent-onboarding">
      <template v-if="agentConnectReady"><label>复制给 Agent 的指令<textarea :value="agentPrompt" readonly rows="5" @focus="($event.target as HTMLTextAreaElement).select()"></textarea></label><ol><li>Agent 读取本实例的接入说明，配置当前客户端。</li><li>你在本机提供授权 Token，Agent 用只读调用验证连接。</li><li>安装本地版本记录，后续使用前检查并更新说明、刷新能力。</li></ol><p class="preview-hint">更新不会自动扩大授权，不会保存 Token，也不会在后台执行新下载的代码。</p></template>
      <p v-else class="preview-hint">请先在“服务配置”启用 MCP 并保存可访问地址，再生成可直接交给 Agent 的接入指令。</p>
      <div class="agent-onboarding-links"><a :href="apiUrl('agent/agent-guide')" download="health-records-agent.md">下载 Agent 执行说明</a><a :href="apiUrl('agent/guide')" target="_blank" rel="noopener noreferrer">人工使用说明</a></div>
    </section>
    <p v-else-if="modal === 'operation' && operationLoading" class="agent-empty" role="status">正在读取操作…</p>
   <div v-if="modal === 'operation' && operation" class="operation-detail"><strong>{{operation.tool}} · {{statusLabel(operation.status)}}</strong><p>{{operation.description}}</p><p>操作编号：{{operation.id}}</p><p v-if="!operation.available">授权已失效，仅可查看操作状态。</p><template v-else><p v-if="operation.preview?.memberName">成员：{{operation.preview.memberName}}</p><p v-if="operation.preview?.reportTitle">报告：{{operation.preview.reportTitle}}</p><p v-if="operation.preview?.external">{{operation.preview.external}}</p><p v-for="count in operation.preview?.counts??[]" :key="count.label">{{count.label}}：{{count.count}} 项</p><table v-if="operation.preview?.changes?.length"><thead><tr><th>内容</th><th>当前值</th><th>拟提交值</th></tr></thead><tbody><tr v-for="(change,index) in operation.preview.changes" :key="index"><td>{{change.label}}</td><td>{{change.before??'—'}}</td><td>{{change.after}}</td></tr></tbody></table><details><summary>查看完整提交内容</summary><pre>{{JSON.stringify(operation.args,null,2)}}</pre></details></template><div v-if="operation.available&&['create_feedback','reply_feedback'].includes(operation.tool)&&operation.args?.attachmentHandles?.length"><p>请核对附件中的个人信息及打码情况。需要修改时，请拒绝本次操作，处理后重新提交。</p><div v-for="handle in operation.args.attachmentHandles" :key="handle"><img :src="apiUrl('agent/operations/'+operation.id+'/attachments/'+handle)" alt="反馈附件预览" style="max-width:100%;max-height:320px;object-fit:contain"><a :href="apiUrl('agent/operations/'+operation.id+'/attachments/'+handle)" target="_blank" rel="noopener noreferrer">查看或下载附件（含 PDF）</a></div></div><p v-if="operation.result">{{JSON.stringify(operation.result)}}</p><div v-if="operation.available&&operation.status==='pending'"><label v-for="field in operation.secretFields" :key="field">{{({apiKey:"API Key（留空保留）",headersJson:"请求头 JSON（留空保留）",newPassword:"新密码",confirmPassword:"确认密码"} as Record<string,string>)[field]??field}}<input v-model="secretInputs[field]" type="password" autocomplete="new-password"></label></div></div>

    <template #footer>
      <template v-if="modal === 'grant'"><span class="grant-selection-summary">{{ memberIds.length }} 位成员 · {{ selectedToolCount }} 项操作</span><button type="button" class="secondary-button" :disabled="busy" @click="closeModal">取消</button><button type="submit" form="agent-grant-form" class="primary-button" :disabled="busy || !configurationReady || !name.trim() || !selected.length">{{ busy ? '正在保存…' : editingGrantId ? '保存授权范围' : '创建授权' }}</button></template>
      <template v-else-if="modal === 'agent'"><button class="secondary-button" @click="closeModal">关闭</button><button v-if="agentConnectReady" class="primary-button" @click="copyAgentPrompt"><component :is="agentPromptCopied ? Check : Copy" :size="15" />{{ agentPromptCopied ? '已复制' : '复制接入指令' }}</button><button v-else class="primary-button" @click="closeModal(); activeTab = 'service'">前往服务配置</button></template>
      <button v-else-if="modal === 'token'" class="primary-button" @click="closeModal">已保存，关闭</button>
      <template v-else-if="modal === 'operation'"><button v-if="logGrant" class="secondary-button" :disabled="busy" @click="modal = 'logs'; modalError = ''">返回日志</button><template v-if="operation?.available && operation.status === 'pending'"><button class="secondary-button" :disabled="busy" @click="decide(true)">拒绝</button><button class="primary-button" :disabled="busy" @click="decide(false)">确认执行</button></template><button v-else class="secondary-button" @click="closeModal">关闭</button></template>
      <button v-else class="secondary-button" @click="closeModal">关闭</button>
    </template>
  </AgentSettingsDialog>
  </div>
</template>

<style scoped>
.agent-settings .page-intro { align-items: center; gap: 16px; }
.agent-help-links button { border: 0; padding: 0; background: none; cursor: pointer; }
.agent-help-links { display: flex; align-items: center; flex-wrap: wrap; gap: 16px; }
.agent-help-links a, .agent-help-links button, .grant-actions button, .agent-text-button { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--muted); text-decoration: none; }
.agent-help-links a:hover, .agent-help-links button:hover, .grant-actions button:hover, .agent-text-button:hover { color: var(--brand); }
.agent-tabs { display: flex; gap: 24px; border-bottom: 1px solid var(--line); margin-bottom: 20px; }
.agent-tabs button { padding: 12px 2px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--muted); font-size: 14px; }
.agent-tabs button[aria-selected=true] { color: var(--brand); border-bottom-color: var(--brand); font-weight: 600; }
.grant-list-card { container-type: inline-size; padding: 0; overflow: hidden; }
.grant-list-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 16px; padding: 22px 24px; }
.grant-list-toolbar h3 { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 16px; }
.grant-list-toolbar h3 span { padding: 2px 7px; border-radius: 6px; background: var(--fill-3); color: var(--muted); font-size: 12px; font-weight: 500; }
.grant-list-toolbar p, .agent-service-card header p { margin: 6px 0 0; color: var(--muted); font-size: 12px; }
.grant-list-head, .grant-row { display: grid; grid-template-columns: minmax(180px, 1.1fr) minmax(160px, 1fr) 148px minmax(198px, auto); align-items: center; gap: 18px; padding: 18px 24px; }
.grant-list-head { padding-top: 11px; padding-bottom: 11px; border-top: 1px solid var(--line); background: var(--fill-3); color: var(--muted); font-size: 12px; }
.grant-row + .grant-row { border-top: 1px solid var(--line); }
.grant-identity { display: flex; align-items: center; gap: 12px; min-width: 0; }
.grant-icon { width: 38px; height: 38px; flex-shrink: 0; display: grid; place-items: center; border-radius: 11px; background: var(--brand-softer); color: var(--brand); }
.grant-identity > div, .grant-range { min-width: 0; }
.grant-identity strong { display: block; overflow-wrap: anywhere; font-size: 14px; }
.grant-row p { margin: 5px 0 0; color: var(--muted); font-size: 11px; line-height: 1.6; }
.grant-range > span { font-size: 14px; }
.grant-range p, .grant-range > span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.grant-status { display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-size: 12px; }
.grant-status::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.grant-status.active { color: var(--brand); }
.grant-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; }
.grant-actions button, .agent-text-button { padding: 0; border: 0; background: none; cursor: pointer; }
.grant-actions .grant-revoke { color: var(--danger); }
.agent-empty { display: grid; justify-items: center; gap: 12px; margin: 0; padding: 44px 22px; color: var(--muted); text-align: center; font-size: 14px; }
.agent-empty strong { color: var(--ink); font-weight: 500; }
.agent-empty p { margin: 0; line-height: 1.7; }
.agent-service-card { max-width: 880px; border: 1px solid var(--line); border-radius: var(--radius-l); background: var(--surface); overflow: hidden; }

.agent-service-card > header svg { color: var(--brand); }
.agent-service-card h3 { margin: 0; }
.agent-form-grid.single-field { grid-template-columns: 1fr; }
.secondary-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 36px; padding: 8px 14px; border: 1px solid var(--line-strong); border-radius: 999px; background: var(--surface); color: var(--ink-2); font-size: 12px; cursor: pointer; }
.secondary-button:hover { background: var(--fill-3); }
.secondary-button:disabled { opacity: .5; cursor: default; }
.agent-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
.grant-form { display: grid; gap: 22px; }
.grant-form label:not(.agent-check), .agent-service-card label:not(.agent-check), .token-result label { display: grid; align-content: start; gap: 8px; color: var(--muted); font-size: 12px; }
.agent-required { display: inline; color: var(--danger); }
.grant-form input:not([type=checkbox]), .agent-service-card input:not([type=checkbox]), .token-result input, .operation-detail input { width: 100%; box-sizing: border-box; min-width: 0; min-height: 42px; padding: 0 12px; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--surface); color: var(--ink); outline: 0; }
.grant-form input:focus, .agent-service-card input:focus, .token-result input:focus { border-color: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft); }
.grant-form fieldset { padding: 0; margin: 0; border: 0; min-width: 0; }
.grant-form legend { margin-bottom: 12px; font-size: 14px; font-weight: 600; color: var(--ink); }
.agent-check { display: inline-flex; align-items: center; gap: 8px; color: var(--ink); font-size: 14px; line-height: 1.6; }
.agent-check input { flex: 0 0 auto; width: 15px; height: 15px; accent-color: var(--brand); }
.grant-form .grant-section-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; box-sizing: border-box; padding: 0; }
.grant-section-heading > span { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.grant-section-heading small { color: var(--muted); font-size: 11px; font-weight: 400; }
.grant-section-heading button { flex-shrink: 0; border: 0; border-radius: 6px; padding: 3px 6px; background: none; color: var(--brand); font-size: 12px; cursor: pointer; font-weight: 400; }
.grant-section-heading button:hover:not(:disabled) { background: var(--brand-softer); }
.grant-section-heading button:disabled { color: var(--muted); opacity: .5; cursor: default; }
.agent-member-options { display: flex; flex-wrap: wrap; gap: 10px; }
.agent-member-options label { padding: 8px 12px; border: 1px solid var(--line); border-radius: 9px; }
.scope-options { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
.scope-option { display: grid; grid-template-columns: minmax(120px, 1fr) 150px minmax(0, 1.2fr); align-items: center; gap: 8px 14px; padding: 12px 14px; }
.scope-option + .scope-option { border-top: 1px solid var(--line); }
.scope-option > strong { font-size: 12px; font-weight: 500; }
.scope-permissions { display: flex; gap: 18px; }
.direct-option { color: var(--muted); font-size: 11px; }
.agent-tool-details input[type=search] { margin-top: 12px; }
.agent-tool-details summary { cursor: pointer; font-size: 12px; }
.agent-tool-details summary > span { color: var(--muted); margin-left: 8px; }
.tool-options { display: grid; gap: 12px; max-height: 280px; overflow: auto; padding: 16px 0 0; }
.tool-options .agent-check { align-items: flex-start; }
.tool-options small { display: inline-block; margin-left: 6px; color: var(--muted); font-size: 11px; }
.preview-hint { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.8; }
.grant-selection-summary { margin-right: auto; color: var(--muted); font-size: 12px; }
.agent-service-actions { display: flex; justify-content: flex-end; }
.service-status { margin-left: auto; color: var(--muted); font-size: 12px; }
.agent-message { display: flex; align-items: center; gap: 6px; margin-bottom: 16px; color: var(--brand); font-size: 14px; }
.token-result { display: grid; justify-items: start; gap: 16px; }
.token-result label { width: 100%; }
.token-result p { margin: 0; font-size: 14px; }
.token-result input { font-family: monospace; }
.token-success { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; color: var(--brand); background: var(--brand-softer); }
.log-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
.log-tabs { display: flex; padding: 3px; gap: 4px; border-radius: 9px; background: var(--fill-3); }
.log-tabs button { padding: 7px 12px; border: 0; border-radius: 7px; color: var(--muted); background: none; font-size: 12px; }
.log-tabs button[aria-selected=true] { color: var(--ink); background: var(--surface); box-shadow: var(--shadow-s); }
.agent-log-row { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 0; border-bottom: 1px solid var(--line); color: var(--ink); font-size: 12px; }
.agent-log-row > div { display: grid; gap: 4px; flex: 1; min-width: 0; }
.agent-log-row strong { font-size: 12px; font-weight: 500; overflow-wrap: anywhere; }
.agent-log-row time, .agent-log-row > span { color: var(--muted); font-size: 11px; }
.operation-row { border: 0; border-bottom: 1px solid var(--line); background: none; text-align: left; cursor: pointer; }
.operation-row:hover { color: var(--brand); }
.agent-log-filters { display: flex; flex-wrap: wrap; gap: 10px; margin: 12px 0; }
.agent-log-filters > * { flex: 1; min-width: 140px; }
.agent-log-entry { border-bottom: 1px solid var(--line); }
.agent-log-entry .agent-log-row { border-bottom: 0; }
.agent-log-row small { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.agent-audit-detail { font-size: 12px; }
.agent-audit-detail summary { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 14px; padding: 10px 0; cursor: pointer; list-style: none; }
.agent-audit-detail summary::-webkit-details-marker { display: none; }
.audit-summary-main { display: grid; gap: 4px; min-width: 0; }
.audit-summary-main strong { color: var(--ink); font-size: 12px; font-weight: 500; overflow-wrap: anywhere; }
.agent-log-meta { display: flex; flex-wrap: wrap; gap: 3px 10px; color: var(--muted); font-size: 11px; line-height: 1.5; }
.agent-log-meta time { white-space: nowrap; }
.audit-summary-status { color: var(--muted); white-space: nowrap; font-size: 11px; }
.audit-summary-toggle { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 11px; }
.audit-summary-toggle svg { transition: transform 120ms ease; }
.agent-audit-detail[open] .audit-summary-toggle svg { transform: rotate(180deg); }
.audit-operation-link { margin: 0 0 12px; }
.agent-audit-detail dl { display: grid; grid-template-columns: 70px minmax(0,1fr); gap: 7px 14px; margin: 0 0 12px; padding: 12px; border-radius: 10px; background: var(--fill-3); }
.agent-audit-detail dt { color: var(--muted); }
.agent-audit-detail dd { margin: 0; overflow-wrap: anywhere; }
.agent-log-pagination { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-top: 12px; font-size: 12px; color: var(--muted); }
.agent-log-pagination > div { display: flex; gap: 8px; }
.agent-log-loading { color: var(--muted); font-size: 12px; }
.operation-detail { display: grid; gap: 16px; font-size: 14px; }
.operation-detail p { margin: 0; overflow-wrap: anywhere; line-height: 1.8; }
.operation-detail label { display: grid; gap: 8px; margin-top: 12px; }
.operation-detail pre { max-height: 320px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; padding: 14px; border-radius: 10px; background: var(--fill-3); font-size: 12px; }
.operation-detail img { max-width: 100%; max-height: 320px; object-fit: contain; }
.operation-detail table { width: 100%; border-collapse: collapse; font-size: 12px; }
.operation-detail td, .operation-detail th { padding: 9px; border-bottom: 1px solid var(--line); text-align: left; overflow-wrap: anywhere; }
/* Service settings use the same switch and field hierarchy as the AI settings page. */
.agent-page { min-width: 0; }
.service-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; padding: 24px; border-bottom: 1px solid var(--line); }
.service-heading-main { display: flex; align-items: center; gap: 13px; min-width: 0; }
.service-heading-icon { display: grid; place-items: center; width: 44px; height: 44px; flex-shrink: 0; border-radius: 13px; background: var(--brand-softer); }
.service-heading-main h3 { font-size: 16px; }
.service-heading-main p { margin: 6px 0 0; color: var(--muted); font-size: 12px; }
.service-state-actions { display: flex; margin-left: auto; flex-shrink: 0; align-items: center; gap: 12px; }
.service-state { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; border: 1px solid var(--line); border-radius: 999px; padding: 5px 9px; color: var(--muted); font-size: 11px; }
.service-state > span { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.service-state.running { color: var(--brand); background: var(--brand-softer); border-color: transparent; }
.service-form { display: grid; gap: 24px; padding: 24px; }
.agent-service-card label.service-toggle { display: flex; align-items: center; justify-content: space-between; gap: 20px; margin: 0; }
.service-toggle > div { display: grid; gap: 6px; }
.service-toggle strong { color: var(--ink); font-size: 14px; font-weight: 500; }
.service-toggle span { color: var(--muted); font-size: 12px; }
.service-mode { display: flex; align-items: flex-start; gap: 11px; padding: 14px 16px; border-radius: 11px; background: var(--fill-3); }
.service-mode > svg { flex-shrink: 0; margin-top: 2px; color: var(--muted); }
.service-mode strong { font-size: 12px; font-weight: 500; }
.service-mode p { margin: 5px 0 0; color: var(--muted); font-size: 12px; line-height: 1.8; }
.service-section { display: grid; gap: 16px; padding: 0; margin: 0; border: 0; min-width: 0; }
.service-section legend { margin-bottom: 16px; color: var(--ink); font-size: 14px; font-weight: 600; }
.agent-service-card .service-address-label { display: grid; gap: 8px; }
.service-address-label > span { color: var(--ink-2); font-size: 12px; }
.service-url-input { display: flex; align-items: center; gap: 9px; border: 1px solid var(--line-strong); border-radius: 10px; padding: 0 12px; background: var(--surface); }
.service-url-input > svg { flex-shrink: 0; color: var(--muted); }
.agent-service-card .service-url-input input { border: 0; padding: 0; background: transparent; box-shadow: none; border-radius: 0; min-height: 44px; }
.service-url-input:focus-within { border-color: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft); }
.service-address-label small, .service-field-hint { margin: 0; color: var(--muted); font-size: 11px; line-height: 1.7; }
.service-listen-grid { grid-template-columns: minmax(0, 1.5fr) minmax(120px, 1fr); }
.service-help { display: flex; align-items: flex-start; gap: 8px; color: var(--muted); }
.service-help > svg { flex-shrink: 0; margin-top: 2px; }
.service-help p { margin: 0; font-size: 12px; line-height: 1.8; }
.service-footer { display: flex; align-items: center; justify-content: space-between; gap: 18px; border-top: 1px solid var(--line); padding-top: 20px; }
.service-footer > span { color: var(--muted); font-size: 11px; }
.service-footer > span.has-changes { color: var(--brand); }
.service-footer button { flex-shrink: 0; }
.service-config-pending { display: grid; justify-items: center; gap: 14px; padding: 32px 24px; color: var(--muted); font-size: 14px; }
.service-readonly { display: flex; align-items: flex-start; gap: 12px; padding: 24px; color: var(--muted); }
.service-readonly p { margin: 0; line-height: 1.8; }
.grant-config-loading { display: grid; justify-items: center; gap: 16px; padding: 40px 0; color: var(--muted); }
.primary-button:disabled { opacity: .5; cursor: not-allowed; box-shadow: none; }
.service-confirmation { display: flex; align-items: flex-start; gap: 10px; padding: 14px; border-radius: 10px; background: var(--fill-3); color: var(--muted); }
.service-confirmation > svg { margin-top: 2px; flex-shrink: 0; }
.service-confirmation strong { font-size: 12px; font-weight: 500; color: var(--ink-2); }
.service-confirmation p { margin: 5px 0; font-size: 11px; }
.service-confirmation code { font-family: inherit; font-size: 11px; overflow-wrap: anywhere; }
.agent-onboarding { display: grid; gap: 18px; }
.agent-onboarding > label { display: grid; gap: 10px; color: var(--ink-2); font-size: 12px; }
.agent-onboarding textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: 12px; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--fill-3); color: var(--ink); font: inherit; font-size: 14px; line-height: 1.8; }
.agent-onboarding ol { padding-left: 20px; margin: 0; color: var(--muted); font-size: 12px; line-height: 2; }
.agent-onboarding-links { display: flex; flex-wrap: wrap; gap: 16px; }
.agent-onboarding-links a { color: var(--brand); font-size: 12px; }
@media (min-width: 761px) {
 .agent-service-card { border: 0; border-radius: 0; background: transparent; box-shadow: none; overflow: visible; }
 .service-heading { padding: 4px 0 20px; }
 .service-form { padding: 24px 0 0; }
}
@container (max-width: 900px) { .grant-list-head, .grant-row { grid-template-columns: minmax(160px, 1fr) minmax(150px, 1fr) 145px; } .grant-list-head > span:last-child { display: none; } .grant-actions { grid-column: 2 / -1; } }
@container (max-width: 600px) { .grant-list-head { display: none; } .grant-row { grid-template-columns: minmax(0, 1fr) auto; gap: 14px 10px; } .grant-identity { grid-column: 1; } .grant-range { grid-column: 1 / -1; padding-left: 50px; } .grant-validity { grid-column: 2; grid-row: 1; text-align: right; } .grant-actions { grid-column: 1 / -1; justify-content: flex-end; padding-top: 12px; border-top: 1px solid var(--line); } }
@media (max-width: 640px) { .agent-settings .page-intro { align-items: flex-start; } .agent-help-links { gap: 10px; } .grant-list-toolbar { padding: 18px 16px; } .grant-list-toolbar p { max-width: 200px; line-height: 1.7; } .grant-list-head { display: none; } .grant-row { padding: 18px 16px; grid-template-columns: minmax(0, 1fr) auto; gap: 14px 10px; } .grant-identity { grid-column: 1; } .grant-range { grid-column: 1 / -1; padding-left: 50px; } .grant-validity { grid-column: 2; grid-row: 1; text-align: right; } .grant-validity p { max-width: 110px; font-size: 10px; } .grant-actions { grid-column: 1 / -1; justify-content: flex-end; padding-top: 12px; border-top: 1px solid var(--line); } .agent-form-grid { grid-template-columns: 1fr; gap: 16px; } .scope-option { grid-template-columns: minmax(0, 1fr) auto; } .direct-option { grid-column: 1 / -1; justify-self: end; } .grant-selection-summary { flex-basis: 100%; } .service-heading, .service-form { padding: 18px; } .service-heading-main { gap: 10px; } .service-heading-main p { max-width: 170px; line-height: 1.7; } .service-heading-icon { width: 38px; height: 38px; } .service-footer { align-items: flex-start; gap: 14px; } .service-footer > span { max-width: 170px; line-height: 1.7; } }
</style>
