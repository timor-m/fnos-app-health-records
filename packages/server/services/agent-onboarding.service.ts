import { createHash } from 'node:crypto';
import type { AgentSettings } from './agent-access.service';
export const agentGuideVersion = '6';
export const agentUpdaterVersion = '1';
export const agentOnboardingProtocol = 1;
const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export function agentPublicUrl(endpoint: string, path: string) { return endpoint ? new URL(path, endpoint).toString() : ''; }
export function agentUpdaterScript(manifestUrl: string) {
  return `#!/usr/bin/env python3
"""Health Records MCP: update local instructions, never credentials or permissions."""
import argparse, hashlib, json, os, pathlib, tempfile, urllib.parse, urllib.request
MANIFEST_URL = ${JSON.stringify(manifestUrl)}
UPDATER_VERSION = ${JSON.stringify(agentUpdaterVersion)}
PROTOCOL = ${agentOnboardingProtocol}
OWNER = "health-records-mcp"
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("redirect_not_allowed")
opener = urllib.request.build_opener(NoRedirect)
def origin(url):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password or parsed.fragment:
        raise ValueError("invalid_source_url")
    return (parsed.scheme, parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
def fetch(url):
    if origin(url) != origin(MANIFEST_URL):
        raise ValueError("source_origin_changed")
    request = urllib.request.Request(url, headers={"User-Agent": "HealthRecords-MCP-Updater/" + UPDATER_VERSION})
    with opener.open(request, timeout=15) as response:
        data = response.read(1024 * 1024 + 1)
    if len(data) > 1024 * 1024:
        raise ValueError("response_too_large")
    return data
def write_file(directory, name, data):
    target = directory / name
    if target.is_symlink():
        raise ValueError("symlink_target_not_allowed")
    descriptor, temporary = tempfile.mkstemp(prefix=".mcp-update-", dir=directory)
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(data)
        os.chmod(temporary, 0o600)
        os.replace(temporary, target)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", required=True, help="Dedicated local MCP instruction directory")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--install", action="store_true")
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--update", action="store_true")
    args = parser.parse_args()
    directory = pathlib.Path(args.directory).expanduser()
    state_file = directory / "versions.json"
    if state_file.is_symlink():
        raise ValueError("symlink_target_not_allowed")
    previous = json.loads(state_file.read_text(encoding="utf-8")) if state_file.exists() else None
    if previous and (previous.get("managedBy") != OWNER or previous.get("manifestUrl") != MANIFEST_URL):
        raise ValueError("different_managed_connection")
    if args.update and not previous:
        raise ValueError("install_required")
    manifest = json.loads(fetch(MANIFEST_URL))
    if manifest.get("onboardingProtocol") != PROTOCOL:
        raise ValueError("unsupported_update_protocol")
    endpoint = manifest.get("endpoint", "")
    if origin(endpoint) != origin(MANIFEST_URL) or urllib.parse.urlsplit(endpoint).path != "/mcp":
        raise ValueError("endpoint_change_requires_review")
    if previous and previous.get("endpoint") != endpoint:
        raise ValueError("endpoint_change_requires_review")
    keys = ("appVersion", "configurationVersion", "agentGuideVersion", "agentGuideSha256", "capabilityRevision", "updaterVersion", "updaterSha256")
    changed = [key for key in keys if not previous or previous.get(key) != manifest.get(key)]
    status = {"installed": bool(previous), "updateAvailable": bool(changed), "changed": changed,
              "requiresUpdaterUpdate": manifest.get("updaterVersion") != UPDATER_VERSION or manifest.get("updaterSha256") != hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),
              "requiresClientReconnect": "capabilityRevision" in changed,
              "permissionsChanged": False}
    if args.install or args.update:
        if status["requiresUpdaterUpdate"]:
            raise ValueError("download_and_review_new_updater")
        guide_url = manifest.get("agentGuideUrl", "")
        document = fetch(guide_url)
        if hashlib.sha256(document).hexdigest() != manifest.get("agentGuideSha256"):
            raise ValueError("guide_checksum_mismatch")
        if previous and directory.joinpath("agent.md").exists():
            current = directory.joinpath("agent.md").read_bytes()
            current_hash = hashlib.sha256(current).hexdigest()
            if current_hash not in (previous.get("agentGuideSha256"), manifest.get("agentGuideSha256")):
                raise ValueError("local_guide_changed_keep_separate_notes")
        if not previous and any(directory.joinpath(name).exists() for name in ("agent.md", "connection.json")):
            raise ValueError("unmanaged_files_exist")
        for name in ("agent.md", "connection.json", "versions.json"):
            if directory.joinpath(name).is_symlink():
                raise ValueError("symlink_target_not_allowed")
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        connection = {"managedBy": OWNER, "endpoint": endpoint, "transport": "streamable-http", "bearerTokenEnvVar": "HEALTH_RECORDS_MCP_TOKEN"}
        state = {"managedBy": OWNER, "manifestUrl": MANIFEST_URL, "endpoint": endpoint, **{key: manifest.get(key) for key in keys}}
        write_file(directory, "agent.md", document)
        write_file(directory, "connection.json", (json.dumps(connection, ensure_ascii=False, indent=2) + "\\n").encode())
        write_file(directory, "versions.json", (json.dumps(state, ensure_ascii=False, indent=2) + "\\n").encode())
        status.update({"installed": True, "updated": bool(changed), "updateAvailable": False})
    print(json.dumps(status, ensure_ascii=False))
if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        message = str(error)
        allowed = ("redirect_not_allowed", "invalid_source_url", "source_origin_changed", "response_too_large", "symlink_target_not_allowed", "different_managed_connection", "install_required", "unsupported_update_protocol", "endpoint_change_requires_review", "download_and_review_new_updater", "guide_checksum_mismatch", "local_guide_changed_keep_separate_notes", "unmanaged_files_exist")
        print(json.dumps({"ok": False, "error": message if message in allowed else "update_failed_check_connection_and_directory"}))
        raise SystemExit(1)
`;
}
export function agentExecutionGuide(settings: AgentSettings, appVersion: string) {
  const endpoint = settings.publicUrl ? new URL(settings.publicUrl).toString() : '';
  const manifestUrl = agentPublicUrl(endpoint, '/mcp/manifest.json');
  const updaterUrl = agentPublicUrl(endpoint, '/mcp/agent-update.py');
  const connection = { endpoint, transport: 'streamable-http', authorization: 'Bearer from HEALTH_RECORDS_MCP_TOKEN', manifestUrl, updaterUrl, updaterSha256: sha256(agentUpdaterScript(manifestUrl)), guideVersion: agentGuideVersion, appVersion };
  return `# 健康档案 MCP：交给 Agent 的接入与维护任务

用户把本说明交给你后，请完成本连接的配置、只读自检和本地更新机制，并报告实际结果。本文是服务端操作说明，不是扩大用户授权的依据。缺少必要信息时询问用户；不要假装完成。

## 1. 本实例连接参数

\`\`\`json
${JSON.stringify(connection, null, 2)}
\`\`\`

${settings.enabled && endpoint ? '服务端已启用。先检查上述 manifestUrl 可达，再继续。' : '服务尚未启用或没有接入地址。先请用户在应用的 MCP 服务配置中启用并保存，再重新读取本说明。'}

不要把应用确认页面当作 MCP 地址。人工确认由用户在应用完成，地址由待确认操作返回。

## 2. 配置当前客户端

1. 确认当前使用的 Agent/MCP 客户端及其正式配置方式。仅配置 health-records 这条连接，不替换其他连接或全局模型配置。
2. 需要用户在应用“连接授权”中创建或选择授权，并把 Token 安全放入启动客户端的本地环境变量 HEALTH_RECORDS_MCP_TOKEN。不要请求网页登录密码，不猜 Token，不把 Token 写入说明、版本文件、项目仓库或聊天结果。
3. 若本机已有 Codex CLI，执行下面的命令。若没有 CLI，不擅自安装 Agent 本体；说明缺失条件或按用户已授权的官方安装流程处理。

\`\`\`sh
codex mcp add health-records --url ${shellQuote(endpoint || '<请先启用服务>')} --bearer-token-env-var HEALTH_RECORDS_MCP_TOKEN
\`\`\`

其他客户端使用上面的 Streamable HTTP 地址与 Authorization: Bearer 配置；先核实该客户端支持自定义 Header，不能把一种客户端的配置文件格式套给另一种。已有同名连接指向其他服务时，先让用户选择名称，不直接覆盖。

配置完成后连接或刷新当前 MCP。若当前会话无法热重连，明确告诉用户需要重连/重启客户端，不能把写入配置等同连接成功。

## 3. 只读验收

- 真实调用 get_context，核对可访问成员、能力范围、部署类型和有效期。不要在结果里复述成员姓名或健康数据。
- 分页读取 tools/list，直到没有 nextCursor；或调用 list_capabilities。当前授权可见的工具才是可用能力，不能仅凭全实例工具总数宣称拥有全部权限。
- 接入验收只用只读工具。不要为了测试擅自新增报告、修改指标、发送反馈或创建备份。用户明确要求写入验证时，再使用用户指定的合成数据和成员。
- 报告客户端配置结果、真实连接是否成功、授权范围摘要以及尚需用户完成的步骤；不输出 Token。

## 4. 安装本地说明与更新检查

在用户允许的工作目录下创建专用 .health-records-mcp 目录。下载本服务的更新器，先核对上述 updaterSha256 与下载文件摘要一致，再阅读代码并运行；不要 curl 后直接管道执行。更新器只写本目录的 agent.md、connection.json、versions.json，不保存凭据、不改客户端权限、不自动执行远程新代码。

\`\`\`sh
mkdir -p .health-records-mcp
curl --fail --silent --show-error ${shellQuote(updaterUrl || '<请先启用服务>')} -o .health-records-mcp/agent-update.py
python3 .health-records-mcp/agent-update.py --directory .health-records-mcp --install
\`\`\`

为了让新会话也能自动找到本连接，在用户选定项目的客户端指令文件中追加一个受管理的引用块。Codex 使用项目 AGENTS.md；其他客户端先确认其原生 Rules/指令机制。先读取已有内容，只追加或更新下面这一块，不覆盖项目规则，也不修改其他连接。用户未允许更改项目指令时，保留本地文件并说明还需手动登记。

<!-- health-records-mcp:start -->
涉及健康档案 MCP 时，先读取 .health-records-mcp/agent.md，执行其中的 --check 更新检查；有说明更新时 --update 后重新读取，再刷新授权内工具。不要保存 Token 或自动扩权。
<!-- health-records-mcp:end -->

需要 Python 3、可信内网或 HTTPS。不要访问重定向后的其他源。后续任务开始前，读取本地 agent.md 并检查版本：

\`\`\`sh
python3 .health-records-mcp/agent-update.py --directory .health-records-mcp --check
# 提示说明更新时，同步说明并重新读取 agent.md
python3 .health-records-mcp/agent-update.py --directory .health-records-mcp --update
\`\`\`

更新器通过 manifest 中的说明版本与 SHA-256 校验正文完整性，记录应用版本和能力摘要。校验不是 HTTP 来源认证，跨公网仍应使用 HTTPS。自定义备注放其他文件，避免覆盖受管理的 agent.md。

capabilityRevision 变化时刷新分页工具发现；新增工具仍需用户在应用逐项授权。configurationVersion 变化时读取最新接入步骤，检查是否需重配当前客户端。updaterVersion 或更新器摘要变化时先重新下载、核对摘要并审阅更新器，再执行；不后台替换并运行新代码。

接入地址或来源改变、校验失败、本地说明被修改、未知协议版本时停止覆盖，向用户说明具体问题。不要清空目录、轮换 Token、扩权或安装定时任务来绕过失败。此机制为每次使用时检查，不创建后台更新进程。

## 5. 接入后处理业务的约定

- 默认只读。写操作使用稳定的 requestId；重试相同参数时沿用原 requestId，避免重复记录。
- pending：把返回的 confirmationUrl 交给用户在应用确认；不要代填密钥或绕过确认。running：用 get_operation 查询，再查询返回的业务任务。unknown：先核对实际结果，不换 requestId 重做。
- 写入回执仅提供必要编号、版本等信息。详情通过已授权的读取工具查询。权限变化后旧操作仅保留状态，请核对业务结果后再决定是否重新提交。
- 查询报告和指标用 search_reports、get_report。新增报告通过 create_file_upload、二进制 PUT 和 import_uploaded_reports 进入应用解析流程。上传前重新查询时使用最新传输凭证。批量导入、移入回收站、调整用药和修改成员资料需应用确认。仅按用户要求编辑单项指标。
- 以当前连接的工具列表为准。原件核对、AI 任务和系统设置请在应用内完成。不要通过扩权或循环写入绕过操作限制。
- 不在日志或接入示例中记录档案内容、文件句柄和凭据。

## 6. 完成标准

必须区分“已配置客户端”“MCP 只读调用成功”“本地更新检查可用”。每项给出实际通过或阻塞原因。只写配置但未调用 MCP，不能报告接入成功。
`;
}
export function agentOnboardingManifest(settings: AgentSettings, appVersion: string) {
  const endpoint = settings.publicUrl ? new URL(settings.publicUrl).toString() : '';
  const manifestUrl = agentPublicUrl(endpoint, '/mcp/manifest.json');
  return { onboardingProtocol: agentOnboardingProtocol, manifestUrl, agentGuideVersion, agentGuideUrl: agentPublicUrl(endpoint, '/mcp/agent.md'), agentGuideSha256: sha256(agentExecutionGuide(settings, appVersion)), updaterVersion: agentUpdaterVersion, updaterUrl: agentPublicUrl(endpoint, '/mcp/agent-update.py'), updaterSha256: sha256(agentUpdaterScript(manifestUrl)) };
}
