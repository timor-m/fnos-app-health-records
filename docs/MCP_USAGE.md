# MCP 接入与验证

MCP 默认关闭，使用官方 MCP SDK 的 Streamable HTTP：飞牛使用独立 TCP 端口（默认 3346），Docker 复用应用现有端口。支持能设置自定义 `Authorization` Header 的客户端；本轮不包含 OAuth 自动授权。应用登录、fnOS 网关和 MCP 凭据独立。

## 开启连接

1. 管理员登录应用，在“设置 → AI 解析模型下方的 MCP / Agent 接入 → 服务配置”启用服务，设置 MCP 地址；人工确认自动使用当前应用入口。飞牛额外配置独立监听模式和端口，Docker 不提供端口配置。打开开关后点击“保存配置”生效；未保存时显示“待保存”。保存后查看实际监听状态，已启用但监听未运行时会显示原因，可直接“重新启动”；也可刷新状态。
2. 切换到“连接授权”列表，点击顶部“新增授权”打开配置弹窗，选择成员、能力域、具体操作及 7/30/90/365 天有效期；成员和权限标题右侧支持全选/取消全选，普通写入直接执行仍需单独设置。每条授权通过“调整授权范围”弹窗编辑，通过“查看日志”弹窗查看操作记录和审计日志；修改范围不更换 Token，也不延长有效期。变更成员、权限、直接执行范围或具体操作后，这条连接的旧操作仅保留状态，待确认请求和临时上传失效。仅修改名称不影响操作。Token 只展示一次，关闭后不能再读取；遗失时撤销并新建。
3. 客户端配置 Streamable HTTP 地址和 `Authorization: Bearer <应用刚生成的 Token>`。不要把 Token 放进 URL、Issue、截图或共享配置。
4. 首先调用 `get_context`，读取当前成员范围、权限和部署信息；通过分页 `tools/list` 或 `list_capabilities` 发现本连接能力。客户端必须继续读取 `nextCursor`，不能只使用前 50 个工具。

客户端通用配置示意（字段形式取决于客户端）：

```json
{
  "mcpServers": {
    "health-records": {
      "url": "http://nas.example:3346/mcp",
      "headers": { "Authorization": "Bearer <只在客户端本地填写>" }
    }
  }
}
```

Codex 可用 `codex mcp add health-records --url http://nas.example:3346/mcp --bearer-token-env-var HEALTH_RECORDS_MCP_TOKEN`，在启动 Codex 的环境内配置对应变量。不要将真实 Token 写入仓库。

## Docker 与飞牛

Docker 保持 `AUTH_MODE=local`，直接复用应用现有服务端口。例如网页地址为 `http://nas.example:3334`，MCP 地址即为 `http://nas.example:3334/mcp`。无需增加端口映射、监听范围或端口配置；现有端口映射、HTTPS 反向代理同样适用于 MCP。应用登录使用 Cookie，MCP 使用独立 Bearer，不能互相代替。关闭 MCP 不影响网页服务。

飞牛应用页面和确认流程继续经过飞牛网关；MCP 通过独立端口访问，不向外部客户端索取或信任 `x-trim-*` 身份头。MCP 地址单独配置，人工确认地址从保存配置时所在应用的来源地址和应用路径自动生成，不提供单独编辑入口。NAS 防火墙、端口转发、反向代理与 HTTPS 由部署者配置；“监听成功”仅表示进程绑定成功，不代表外网可达。跨不可信网络接入应使用 HTTPS。代理应保留公开地址对应的 Host，并放行 POST `/mcp`、受保护的 `/files/*`，以及非敏感的 GET `/mcp/client-setup.sh`、`/mcp/manifest.json`、`/mcp/guide.md`、`/mcp/agent.md`、`/mcp/agent-update.py`。飞牛独立 MCP 端口不提供应用管理路径。

NAS 目录导入只在应用内操作。MCP 仅支持客户端上传文件。

## 交给 Agent 接入与更新

页面顶部“交给 Agent 接入”会生成当前实例的指令。复制给自己的 Agent 即可；无需自己判断客户端配置文件格式，也不要把 Token 放进这段指令。界面同时提供 Agent 执行说明下载和人工使用说明。

Agent 说明是带本实例真实地址的 Markdown 任务书，不是一个简单的介绍页。内容包含：识别客户端、配置连接、用户安全提供 Token、分页发现工具、只读调用验证、安装本地说明与版本记录、登记项目内入口引用，以及后续更新步骤。没有凭据或客户端不能热重连时，Agent 必须说明具体缺失条件，不能假报成功。

启用服务后，提供以下无需 Token 的公开接入资源（均不含健康数据或个人授权）：

| 资源 | 用途 |
| --- | --- |
| `GET /mcp/agent.md` | 带本实例参数的 Agent 执行说明，可直接把链接交给 Agent |
| `GET /mcp/agent-update.py` | Python 3 本地说明更新器 |
| `GET /mcp/manifest.json` | 应用、配置步骤、说明、更新器版本及正文 SHA-256、能力摘要 |
| `GET /mcp/guide.md` | 完整人工使用说明 |
| `GET /mcp/client-setup.sh` | 已有 Codex CLI 的连接配置脚本 |

### 本地更新如何工作

Agent 在用户允许的项目目录内安装专用 `.health-records-mcp` 目录，保存 `agent.md`、`connection.json`、`versions.json` 和下载的更新器。前三个文件由更新器管理，不保存 Token。Agent 可在已有项目指令中追加受管理的入口引用，不能覆盖项目规则；未获得项目修改授权时，应明确提示尚需登记。

```bash
# 首次安装：下载后先审阅代码，再运行
mkdir -p .health-records-mcp
curl -f http://nas.example:3334/mcp/agent-update.py -o .health-records-mcp/agent-update.py
python3 .health-records-mcp/agent-update.py --directory .health-records-mcp --install
# 后续每次使用前检查；--check 不修改本地文件
python3 .health-records-mcp/agent-update.py --directory .health-records-mcp --check
# 有说明更新时同步并重新读取
python3 .health-records-mcp/agent-update.py --directory .health-records-mcp --update
```

上例使用 Docker 应用端口；飞牛使用配置的独立端口。正式操作以本实例 `/mcp/agent.md` 中的实际 URL 为准。跨公网使用 HTTPS，校验摘要只证明正文完整性，不替代来源认证。

说明变化时，校验 manifest 中的 SHA-256 后同步正文；能力变化时，提示重新发现工具；配置步骤变化时，由 Agent 按新说明检查客户端配置。已有连接新增工具仍需用户在应用明确授权。接入来源变更、校验失败、本地说明被手动修改或协议不兼容时拒绝覆盖。更新器自身变更时先重新下载审阅，不自动替换并执行新代码，不创建后台任务。

### 客户端配置脚本

已有官方 Codex CLI 时，也可下载配置脚本直接配置 `health-records` 连接。它使用 `HEALTH_RECORDS_MCP_TOKEN` 环境变量，不接收、不写入 Token；不安装或升级 Agent 本体，不改全局模型或其他连接。

```bash
curl -f http://nas.example:3334/mcp/client-setup.sh -o health-records-mcp-setup.sh
sh health-records-mcp-setup.sh --print
sh health-records-mcp-setup.sh
# 重新下载脚本后更新同名连接地址
sh health-records-mcp-setup.sh --update
sh health-records-mcp-setup.sh --uninstall
```

连接脚本的 `--update` 更新客户端地址和凭据变量引用；Python 更新器的 `--update` 同步本地 Agent 说明，两者不混用。其他客户端按 Agent 说明使用各自正式配置方式；OAuth 自动授权和通用 Agent 本体安装器不在本轮范围。

## 调用日志

在“连接授权”列表点击某条连接的“查看日志”，分别查看审计日志和操作记录。两个页签均支持上一页/下一页、总数和页码、每页 10/20/50 条及状态筛选。审计翻页固定本次查询的记录上界，新调用不会插入已翻页的列表；刷新后查看最新记录。

审计日志区分客户端调用、工具发现、操作执行和授权调整，提供工具、执行方式、能力范围、耗时、固定结果分类及关联操作编号。展开“调用详情”查看提交字段名；不记录参数值、报告正文、成员信息、Token 或原始异常文本。执行耗时不包含等待用户确认的时间。历史记录未采集的细节标为未记录，不补造数据。写入操作仍可通过“查看操作”进入原有确认与结果页面。

## 读写与确认

MCP 支持成员和档案查询、趋势及视图、测量、症状、用药、接种、健康历程、提醒、报告上传、单项指标维护和操作查询。具体以本连接的分页工具列表为准。

所有写工具必须传 `requestId`（8–160 字符）。同一连接内同一 requestId 和相同参数只执行一次，参数变化返回冲突。网络断开后使用原 requestId 重试，或通过 `get_operation`、`list_operations` 查询；状态 `unknown` 时先核对业务结果，不能换 requestId 盲目重做。

默认写入先返回 `pending` 和 `confirmationUrl`，用户在已登录应用内查看并确认或拒绝；15 分钟过期。连接可以按域允许普通写操作直接执行。确认报告、删除、撤回、移入回收站、修改成员或就诊背景、调整用药和多文件导入始终需要应用确认。单文件导入只有同时允许文件与报告直接写入时才可直接执行。确认时重新检查账号、成员、范围和已有记录是否变化，冲突后重新准备。

请在应用内查看报告原件和 OCR 全文、处理指标、管理 AI 任务及系统设置。MCP 上传报告后由应用解析。工具列表变化时，请更新本地接入说明并重新连接。旧授权和待确认请求不能用于执行已移除的操作。

授权保存已选择工具的快照；服务新增工具不会自动扩展旧连接，用户需要逐条编辑并明确勾选新增工具。客户端重连后刷新可用工具。授权不自动扩大：创建的新成员不会自动加入旧连接；新增成员需要手动调整授权范围或另发连接。成员权限丢失、账号禁用/密码重置/删除、连接撤销和过期都会阻断后续请求。成员合并撤销来源成员相关连接。报告搜索只返回当前连接的获准成员。账号档案审计、备份及反馈通知、跨成员归属建议只在应用内提供。资料分组如需返回详情，还必须授权 get_report。

默认返回经过现有身份文本脱敏，并移除结构化证件、联系电话等字段；显式 `identity:read` 可读取识别身份字段。姓名及健康叙述仍可能含敏感信息，只有确需的可信客户端才应获准。

## 写入回执和操作留存

写入成功只返回必要的记录编号、版本等回执。若需业务详情，请使用已单独授权的读取工具。待确认的提交内容仅在应用确认页显示，进入执行或终止后清除。回执最多保留 30 天，清理后原请求仍可查状态，同一个 requestId 不会重复执行。新请求只保留 requestId 的摘要用于去重。

升级时，无法核对原授权范围的旧操作只保留状态，旧待确认请求过期。若仍需提交，先在应用内核对操作状态和业务结果。撤销、过期或调整权限后，旧结果不会随再次授权恢复。服务启动及后台维护均会清理过期数据。

## 文件与长任务

调用 `create_file_upload` 取得上传句柄、URL 和传输头。二进制 PUT 同时携带同一 MCP Bearer 和返回的 `X-MCP-Transfer`，实际大小须与申请一致。再调用 `import_uploaded_reports` 进入应用解析队列。需授予文件上传、报告写入和对应的两项工具权限。

普通文件单个 40 MB；连接待处理文件共 2 GB，最多 1000 个上传，句柄一小时过期。并发传输每连接最多 4 个、实例最多 16 个。撤销连接会取消正在进行的传输并清理暂存文件。过期暂存文件在服务启动、后台维护或后续申请时清理。上传前重新查询该操作会签发新的传输凭证，使用最新返回的传输头。上传完成后不再签发。源报告和备份不会被句柄清理删除。

运行中的工具返回 `running`，用 `get_operation` 查询。导入成功只表示任务已入队，解析进度使用 `list_report_jobs` 跟踪。

## 可重复验证

```bash
npm run validate:mcp
npm run test:mcp
npm run typecheck
npm run test:ui -- --maxWorkers=4
npm run build
npm run test:mcp:instance
npm run test:mcp:agent
# 先构建本地测试镜像 health-records:mcp-test
npm run test:mcp:docker
```

测试使用临时数据库、合成成员与报告，自动清理测试进程和容器，不访问生产档案、不发送真实反馈。实例脚本覆盖生产构建的 fnOS Unix Socket 鉴权和本地账号部署；Docker 使用独立临时容器；Agent 验证使用本机 Codex CLI 和已连接的模型服务。需要 Docker Desktop/Daemon、Codex CLI 及对应网络环境；缺失时应记录未验证，不能写成通过。

能力映射校验验证路由无遗漏、映射工具存在；严格参数契约测试检查全部注册工具，业务服务测试验证域逻辑，真实 SDK/实例/Agent 验证代表链路。三者不能互相替代，也不等于每个外部 AI/OCR、反馈服务或 NAS 固件组合均已验收。实机飞牛安装、实际远程代理和外部服务联调应在隔离合成档案中另行验证。
