# 应用发布与数据库升级流程

本文档定义健康档案应用从功能开发、版本准备、fnOS 打包、安装升级到数据库迁移落库的完整流程。数据库迁移的底层规范见 [版本与数据库迁移落地规范](./VERSION_MIGRATION.md)。

## 当前版本关系

**0.3.9 已封版**，对应 `v0.3.9`。新增 AI 原件直读和 MCP 授权接入。沿用 v19，缺少 Agent 相关结构时先备份再补齐。后续开发记入无编号 `Unreleased`。正式产物以 GitHub Release 工作流结果为准。

**0.3.8 已封版**。本轮包含测量照片导入、本地 OCR 补全、报告核对与反馈、复杂报告识别、安卓拍照和定时完整备份。相对 0.3.7，数据库沿用 v19，缺少测量照片历史表时先备份再补齐。远程指标字典 r35 独立管理。后续开发记入无编号 `Unreleased`。正式发布状态以 GitHub Release 工作流和产物验收为准。

**0.3.7 已封版**，对应发布 tag 为 `v0.3.7`；正式产物与发布状态以 GitHub Release 工作流结果为准。上一正式发布版本为 **0.3.6**（`v0.3.6`）。后续开发记入无编号 `Unreleased`，不自动递增下一版本。数据库沿用 v19，已有数据库在缺少测量部位、侧别或检查方式字段时先备份，再补齐可空字段。此前未发布包使用 0.3.1，临时安装包曾使用 0.3.0。0.3.2 已合入原 feat-event 的健康记录、症状、用药、接种与健康历程，并保留三角脚注名称兼容及定性指标身份保护。0.3.3 已于 2026-11-22 正式发布，对应 GitHub Release 与 tag 为 `v0.3.3`。O0007、O0008 的配套应用修复已纳入 0.3.2；远程字典使用独立 r28 草案，尚未发布，剩余待确认项不视为已全部修复。

**0.2.19 已封版**，包含报告补合并与撤销、识别失败后的手工补录与归档、校对保存可达性及抗体亚型匹配修复。发布产物以 `v0.2.19` tag、Docker 镜像及 GitHub Release 的实际结果为准；后续开发记入无编号 `Unreleased`，不自动递增下一版本。

报告合并新增独立恢复表，沿用启动前备份和幂等补齐，schema 保持 v19。新库、0.2.18 的既有 v19 表集合、已补齐结构与补齐失败均须验证；旧版报告读写及永久删除的外键清理仍兼容，已执行的合并与撤销属于业务数据变化，不因降级而自动回滚。

飞牛应用中心本次计划将 **0.2.18 与 0.2.19 的改动合并上架**，包版本仍为 `0.2.19`。`template.config.json` 的 `releaseNotes.summary` 和 `releaseNotes.highlights` 汇总两版内容，打包时 manifest 的 `changelog` 使用合并摘要；`CHANGELOG.md` 保留各版本独立记录。

**0.2.18 已封版**，包含趋势个人分组、形态记录补充与删除，以及备份、成员归属和跨行指标名称提取修复。相对 0.2.17 数据库结构未变，schema 保持 v19，无新增结构或迁移。发布结果以 `v0.2.18` tag、Docker 镜像及 GitHub Release 为准；后续开发记入无编号 `Unreleased`，不再补充到 0.2.18，也不自动升级下一版本。

**0.2.17 已封版**，包含飞牛端口关闭、跨 NAS 备份恢复和 PDF 文字兼容修复。schema 保持 v19，无新增结构或迁移。该版本已提交飞牛应用上架审核，审核通过和远端发布状态以平台实际结果为准；版本内容冻结于 `0.2.17`，后续开发记入无编号 `Unreleased`，不自动升级下一版本。

**发布授权前提：**只有用户明确说“开始发版”或明确授权本次发布，才执行版本递增、schema 编号整理、冻结、版本提交、tag 和发布。开发、构建、安装测试不等于发布；正式发布后也不自动递增下一版本。开发阶段维护迁移草案，未发布改动在发布准备时统一收口；已落库测试数据不允许直接降级或删除。

本轮范围收缩：机构内管理界面、业务接口和自动关联已撤回。下述 v17/v18 表结构仅为已交付内部测试包的升级兼容保留，不表示该功能仍可使用；不降级、不删除用户数据。

应用发布版本和数据库 schema 版本存在发布绑定关系：每一个应用版本都必须声明自己支持的目标数据库版本。但二者不是一一递增关系，应用版本可以升级而数据库版本不变。

| 项 | 当前值 | 来源 |
| --- | --- | --- |
| 应用 ID | `fnos-app-health-records` | `template.config.json` |
| 应用版本 | `0.3.9` | `package.json` |
| fnOS manifest 版本 | `0.3.9` | `scripts/prepare-package.mjs` 从 `package.json` 写入 |
| fnOS sub_version | `0.3.9.0` | `scripts/prepare-package.mjs` 生成 |
| Docker 镜像版本 | 目标标签 `0.3.9`，实际发布状态以镜像仓库为准 | GitHub Tag 工作流从 `package.json` 生成 |
| Docker 镜像仓库 | `docker.io/timorm/fnos-app-health-records` | Docker Hub，可通过 `DOCKERHUB_IMAGE` 覆盖 |
| 数据库 schema | `v19` | `packages/server/database/migrations.ts` 最后一个迁移版本 |
| 数据库记录表 | `schema_migrations`、`app_upgrade_history` | 服务端首次启动时初始化或迁移 |

0.3.7 相对 0.3.6 新增独立可空字段 `health_members.notes`，沿用启动补齐与 schema v19：缺字段前创建数据库快照，在现有升级事务中补齐，失败停止启动；重复启动和旧客户端未提交备注时保留原值。已覆盖新库、缺字段旧库、备份内容、重复启动、备份失败与重试、真实成员 API、权限、备注冲突及合并保留。0.3.5 至本轮代码已通过本机保留数据安装验证（本地 beta `0.3.6-1`／`0.3.6-2`）；正式双架构 Docker 验证以发布工作流及相应环境验收为准。

发布前必须确认：当前应用版本支持的目标 schema 版本明确、可初始化新库、可从上一发布版本迁移。

0.2.12、0.2.13 和 0.2.14 已发布。0.2.15 的变更记录已封板，目标数据库 schema 保持 v19，无新增结构或迁移；0.2.15 版本提交及 `v0.2.15` tag 已存在，实际发布状态以 GitHub Release 为准。健康事件与持续健康历程已随 0.3.2 发布。临时安装包曾使用 0.3.0，此前未发布包使用 0.3.1。0.3.4 的变更记录已冻结。schema 编号仍为 v19；后续结构草案须在发版前对照上一正式发布基线核对兼容性，不因新增表自动升号。

`0.2.16` 变更记录已封板，包含 AI 连接自定义 Headers、OpenCode Go 预设、报告详情加载优化及趋势后台快照与按需读取。目标 schema 保持 v19，趋势派生表通过启动前备份与幂等补齐建立，不新增编号迁移；实际发布状态以 `v0.2.16` tag、Docker 镜像及 GitHub Release 为准。

0.2.11 的目标数据库 schema 为 v19。保留原 v18 OCR 页面方向迁移，新增 v19 反馈状态、通知和管理员阅读记录；支持 0.2.10 的 v17、原 0.2.11 的 v18，以及已补齐反馈结构但仍记录 v18 的测试库，升级前自动备份，幂等保留数据。历史同号但不同内容的 v18 草案仍拒绝自动升级，保留数据并单独评审。0.2.11 撤回重发时保持同一应用版本，不改已发布迁移或清理旧安装数据；原镜像的已下载副本不会自动更新，需要主动拉取并重建容器。

## 记录什么时候建立

迁移记录分为“代码记录”和“用户设备落库记录”。

代码记录在开发阶段建立：

- 开发者修改数据库结构时，维护本轮待发布迁移草案，不按功能逐次新增 schema 编号；用户明确开始发版后再统一整理迁移注册表。
- 同步更新 `packages/server/database/schema.ts` 的最新完整 schema。
- 补充测试和 changelog。
- 这些记录随代码一起打进 `.fpk`，此时还没有写入用户设备 SQLite。

用户设备落库记录在服务端首次启动时建立：

- fnOS 安装不提供端口配置，也不执行数据库迁移。
- fnOS 升级回调目前不执行数据库迁移。
- 应用服务启动后，`packages/server/middleware/01-database.ts` 调用 `getDatabase()`。
- `getDatabase()` 打开 SQLite，检查当前 schema 版本，并在业务 API 和后台任务可用前完成初始化或迁移。
- 空库会一次性创建最新 schema，并写入全部 `schema_migrations` 和一条 `app_upgrade_history`。
- 旧库会先备份，再按缺失版本顺序迁移，最后写入迁移记录和应用升级记录。

所以发布包里携带的是“可执行迁移计划”，真正的迁移记录是在用户安装或升级后第一次启动应用时写入本地 SQLite 的。

## 发布类型

### 普通功能发布

适用于 UI、交互、接口逻辑、OCR/AI prompt、打包配置等不改变数据库结构和持久化语义的变更。

要求：

- 更新 `package.json` 版本。
- 更新 `CHANGELOG.md`。
- 更新 `template.config.json` 的 `releaseNotes`。
- 不提升数据库 schema 版本。
- 仍要验证新安装和旧版本升级后可启动。

示例：

```text
应用 0.1.1
schema 仍为 v6
无数据库迁移
```

### 数据库变更发布

适用于新增表、字段、索引、约束或改变结构化数据语义的变更。

要求：

- 更新 `package.json` 版本。
- 先按 [数据库版本最小变更原则](../AGENTS.md#数据库版本最小变更原则优先规则) 判断兼容性；只有确需新版本门槛时才在 `migrations.ts` 新增版本，兼容补齐不机械升号。
- 更新 `schema.ts` 最新完整 schema。
- 更新 `CHANGELOG.md`，写明 schema 是否变化、结构补齐及备份影响。
- 更新 `template.config.json` 的 `releaseNotes`。
- 增加迁移测试，覆盖旧版本库升级到新版本库。
- 真机验证旧版本升级。

示例：

```text
应用 0.1.2
schema v6 -> v7
新增 indicator_catalog、indicator_aliases、observation_normalizations
升级前自动备份 SQLite
```

### 紧急修复发布

适用于线上缺陷修复。原则上只修改必要代码。

要求：

- 如无数据库变化，不新增迁移。
- 如必须修复错误迁移，不修改已发布迁移文件，新增下一个 schema 版本进行修正。
- 发布说明明确影响范围和是否涉及数据库。

## 跨版本升级

跨版本升级必须支持。例如用户长期停留在 `0.0.1`，中间错过多个应用版本和多个数据库 schema 版本，直接升级到最新版本时，应用不能依赖“逐个安装历史应用版本”，而应该只依赖本地数据库当前 schema 版本。

正确链路：

```text
用户当前应用 0.0.1 / 数据库 schema v1
  -> 直接安装最新应用 0.3.2 / 目标 schema v9
  -> 首次启动读取当前 schema v1
  -> 迁移前备份 SQLite
  -> 顺序执行 v2、v3、v4、v5、v6、v7、v8、v9
  -> 写入 schema_migrations 和 app_upgrade_history
  -> 正常进入应用
```

因此发布版本必须保留所有历史迁移脚本。只要用户数据库版本低于当前应用支持版本，启动流程就按版本号顺序补齐缺失迁移。

跨版本升级禁止事项：

- 禁止删除历史 migration。
- 禁止修改已发布 migration 的含义。
- 禁止让迁移依赖某个中间应用版本曾经启动过。
- 禁止只测试“上一版本 -> 当前版本”。
- 禁止用应用版本推断数据库结构，必须以 `schema_migrations` 为准。

允许的处理：

- 很老的历史库如果没有 `schema_migrations`，需要在启动迁移器中识别基线版本。
- 如果历史版本存在错误 schema，新增后续修复迁移，不回改旧迁移。
- 如果某个历史版本没有写入应用版本记录，`app_upgrade_history.from_app_version` 可以为空，但 schema 迁移仍必须继续。

跨版本发布验证至少覆盖：

- 最早公开版本数据库 -> 最新版本。
- 上一个正式版本数据库 -> 最新版本。
- 中间任一包含数据库变化的版本 -> 最新版本。
- 缺少 `schema_migrations` 的早期开发库 -> 最新版本，如果这个版本曾经对外发布或已有用户数据。
- 高版本数据库 -> 低版本应用，必须停止业务并保留维护页。

0.3.2 直升验收还须覆盖实际交付的 0.2.15 安装包及其数据库、最近正式发布基线、空库、已有本轮结构的测试库，以及已安装的临时 0.3.0 和未发布的 0.3.1，分别在 fnOS 与 Docker 验证。不能仅用 schema 同号或代码级测试替代安装验收。必须核对快照失败停止、同秒重试不覆盖快照、补齐异常整体回滚、强制中断后恢复与重试、大库耗时及空间压力、完整备份恢复、原件及权限保留。0.2.15 直接写入升级后数据库存在已确认的业务关联兼容风险，回到旧包不作为失败恢复方案，处理规则见[备份与恢复](BACKUP_RESTORE.md#0215-直接升级至-032)。

## 开发阶段流程

1. 确认本次变更是否影响数据库。
2. 如果影响数据库，先设计迁移策略，包括历史数据如何处理、失败如何回滚、是否需要重建表。
3. 修改业务代码和数据访问代码。
4. 维护未发布迁移草案，不自动增加版本编号；保留已发布迁移及测试库兼容性。
5. 更新最新 schema。
6. 补充测试。
7. 更新文档和 changelog。

数据库变更自检：

- 是否维护了迁移草案，并将编号递增留到用户明确开始发版后？
- 是否没有修改已发布 migration？
- 是否能从上一发布 schema 升级？
- 是否能新安装空库？
- 是否有迁移前备份？
- 是否没有把身份证、电话、住址写入结构化字段、搜索索引、日志或 AI 摘要？

## 版本准备流程

以下事务仅在用户明确开始发版后执行，不因一次构建或测试自动触发：

1. 提交功能代码
   - 发布前先提交本次功能、修复和文档改动。
   - `pnpm release` 会要求工作区干净，避免把未确认改动混进版本提交。
2. `CHANGELOG.md`
   - 先在当前未发布章节写清楚变更内容。
   - 正式发布后版本章节冻结为 `## x.y.z`；后续开发使用无编号 `Unreleased`，下一次发布授权后再编号，不沿用已发布版本条目。
   - 写明是否包含数据库迁移。
   - GitHub Release 的“本版本变更”会直接读取当前发布版本对应的 `CHANGELOG.md` 段落，发布前必须把用户可感知的功能、修复和升级注意事项写完整。
3. `template.config.json`
   - 更新 `releaseNotes.summary`。
   - 更新 `releaseNotes.highlights`。
   - 确认 `appDescription`、分类、维护者、最低系统版本准确。
4. `docs/VERSION_MIGRATION.md`
   - 如果迁移策略有变化，同步更新。
5. `docs/RELEASE_PROCESS.md`
   - 如果发布流程或 fnOS 生命周期脚本变化，同步更新。
6. 本地执行 `pnpm release`
   - 交互选择版本类型。
   - 同步 `package.json`、`package-lock.json` 和本文档当前版本关系。
   - 执行 `release:ci` 完整构建校验。
   - 创建版本提交 `chore: release vX.Y.Z`。
   - 创建 tag `vX.Y.Z`。

版本绑定表必须在发布说明中体现：

```text
应用版本：0.1.2
目标 schema：v7
数据库迁移：是，v6 -> v7
自动备份：是
验证路径：0.1.0 -> 0.1.2、0.1.1 -> 0.1.2
```

## 验证流程

本地免签构建验证：

```bash
npm run check:ci
```

必须检查：

- 本地 `npm run check:ci` 通过；正式签名由 GitHub Release 工作流执行。
- 该命令会依次执行发布元数据校验、数据库迁移校验、单元测试、类型检查、fnpack 下载、构建、包结构校验和 `.fpk` 打包；本地测试包按 `fnos-app-health-records-<package.version>-dev.fpk` 命名，正式签名包不带 `-dev`。
- `.fnos-build/package/manifest` 中 `version` 与 `package.json` 一致。
- `.fnos-build/package/manifest` 中 `sub_version` 符合预期。
- `ICON.PNG`、`ICON_256.PNG`、`ICON_512.PNG` 尺寸正确。
- 安装包不含端口配置向导，仅监听 Unix Socket。
- 升级回调不误删数据。

数据库专项验证：

- 空数据目录启动，检查新库 schema 版本等于目标版本。
- 旧版本数据库启动，检查自动备份文件生成。
- 旧版本数据库启动，检查 `schema_migrations` 写入缺失版本。
- 旧版本数据库启动，检查 `app_upgrade_history` 写入 completed。
- 构造高版本数据库，确认业务被阻止且 Nitro 继续提供维护页。
- 迁移失败时，确认保留备份并写入 failed 记录。

Release notes 预览：

```bash
npm run release:notes
```

该命令会读取 `CHANGELOG.md` 当前版本段落、`template.config.json` 的发布摘要/亮点和数据库迁移注册表，生成与 GitHub Release 一致的 Markdown。若当前 `package.json` 版本没有对应的 changelog 段落，命令会失败，避免发布页缺少本版本变更说明。

自动化校验与发布：

- GitHub CI 在 push 和 pull request 时执行 `npm run check:ci`；`feat-event` 分支的 push 改由独立 Docker Image 工作流完成校验、服务端/UI 测试、类型检查、性能检查和 Docker 启动检查，不打包 FPK。
- `Docker Image (feat-event)` 仅在当前仓库的 `feat-event` 分支发布双架构镜像，唯一镜像标签取自 `package.json`；发布前后核对 `latest` digest，不增加分支标签，不创建 Git tag 或 GitHub Release。此流程不冻结版本、不递增应用或 schema 版本，部署方式见 [Docker 部署](DOCKER_DEPLOYMENT.md#从-feat-event-分支发布版本镜像)。
- GitHub Release 在 tag 或手动触发时执行严格发布校验、测试和打包；tag 版本必须与 `package.json` 版本一致。
- Release notes 会自动读取 `CHANGELOG.md` 当前版本段落、`package.json`、`template.config.json` 和迁移注册表，输出本版本变更、发布摘要（含应用 ID 与目标 schema）、发布产物和 Docker 镜像信息；`releaseNotes.highlights` 仅保留给 `release:info` 检查和发布校验，不再写入 GitHub Release 正文。
- 包结构校验会确认 manifest 版本、sub_version、应用介绍、changelog 和图标尺寸。
- `vX.Y.Z` Tag 先构建 fnOS `.fpk`，再通过 Buildx 发布 `linux/amd64`、`linux/arm64` 的 Docker Hub 多架构镜像，最后创建同时包含 `.fpk`、镜像地址和 digest 的 GitHub Release。
- 正式 Release 流程的 Docker 镜像仅发布精确版本 `X.Y.Z`；稳定版本额外更新 `latest`，预发布版本不更新 `latest`。不再生成 `vX.Y.Z`、`X.Y` 或短提交 SHA 镜像标签；Git Release tag 仍使用 `vX.Y.Z`。镜像版本与 `.fpk` 版本都只取自同一个 `package.json`。独立 Docker 流程也使用精确版本标签，但始终不更新 `latest`。已有 Docker Hub 标签不会自动删除，使用旧标签的部署需先改为精确版本。
- 镜像发布启用 OCI 源码、版本、许可证标签、SBOM 和 GitHub Actions provenance。发布前应确认 Docker Hub Access Token 和 GitHub Actions Secrets 配置正确。

本地完整发布：

```bash
pnpm release
```

`pnpm release` 只在本地使用。它会完成版本选择、版本文件更新、构建校验、版本提交和 tag。推送到 GitHub 后，Actions 不再处理版本和 tag，只根据已推送的 tag 构建 Release 产物。

fnOS 真机验证：

- 新安装可启动。
- 从上一版本升级可启动。
- 不需要配置或保留独立端口。
- 数据目录保留。
- 报告列表、详情、原图、OCR/AI 任务正常。
- 应用停止后可恢复。
- 卸载选择“保留数据”时数据保留。
- 卸载选择“删除数据”时数据清理。
- “我的 -> 备份与恢复”可创建、下载、校验、上传外部备份恢复和删除完整应用备份；恢复前会自动生成安全备份，恢复后提示刷新或重新打开应用。

Docker 发布验证：

- 空数据卷默认使用 `admin/admin` 初始化本地管理员，首次登录强制修改密码；管理员重置账号后使用临时密码 `admin`，下次登录再次强制修改。
- 容器进程使用非 root 用户，`/data` 卷可写，重启和重建容器后数据与 OCR 环境保留。
- 匿名请求和伪造 `X-Trim-*` 请求不能获得成员或管理员权限，登录限流、CSRF、退出和会话过期行为正常。
- `/healthz` 健康检查正常，根路径 UI、上传、备份下载与恢复可直接访问。
- 固定版本升级后数据库迁移正常；回滚测试使用独立卷或升级前备份，不直接覆盖生产卷。
- 在 `linux/amd64`、`linux/arm64` 真机分别完成 OCR 安装和最小识别测试。
- Docker 安装和运维步骤见 [Docker 部署](./DOCKER_DEPLOYMENT.md)。

## 打包流程

当前打包链路：

```text
npm run build
  -> 构建前端 .ui-dist
  -> 构建服务端 .server-dist
npm run prepare:package
  -> 生成 .fnos-build/package
  -> 写入 manifest/version/sub_version
  -> 复制服务端、UI、OCR worker、图标和生命周期脚本
npm run pack:app
  -> 生成 dist/app.tgz
  -> 回写 manifest checksum
  -> 校验 fnOS 包结构
npm run pack:fpk
  -> 使用 fnpack 生成 dist/fnos-app-health-records-<version>.fpk
```

注意：

- `prepare-package` 不执行数据库迁移。
- `pack:app` 不执行数据库迁移。
- `.fpk` 安装完成后，数据库迁移在服务端首次启动时执行。

## 应用中心提交内容

提交应用中心前，发布说明必须包含：

- 应用名称和版本。
- 适配 fnOS 最低版本。
- 主要新增功能。
- 是否包含数据库迁移。
- 目标 schema 版本。
- 是否自动备份 SQLite。
- 已验证升级路径。
- 已知风险或兼容说明。

示例：

```text
健康档案 0.1.2

新增：
- 增加重复报告内容指纹。
- 优化报告详情页处理状态。

数据库：
- 目标 schema v7。
- 从 schema v6 自动迁移到 v7。
- 迁移前自动备份 SQLite 到 backups/db。

验证：
- 已验证新安装。
- 已验证 0.1.0、0.1.1 升级到 0.1.2。
- 已验证保留数据卸载后重新安装。
```

## 发布后检查

发布安装后检查：

- 进入“我的 -> 运行与识别”，确认数据库状态为“正常”。
- 确认 schema 版本为目标版本。
- 检查数据目录占用显示正常。
- 进入“我的 -> 备份与恢复”，创建一份完整备份，确认文件名包含应用标识、`backup` 和时间戳，并可下载和校验；恢复测试前保留当前数据快照，验证已有备份恢复与外部备份上传恢复都会先生成安全备份。
- 上传一份图片报告，确认任务、OCR、AI 和通知正常。
- 从旧数据升级时，确认历史报告可打开，原图可查看。
- 检查日志中无启动迁移错误。

如果用户反馈升级失败，优先收集：

- 应用版本。
- 目标 schema 版本。
- 当前数据库 `schema_migrations` 最大版本。
- `app_upgrade_history` 最近一条记录。
- `TRIM_PKGVAR/info.log` 中启动错误。
- `storage/backups/db` 中最近备份文件。
- 如果用户执行过完整备份或恢复，收集 `storage/backups/full` 中对应备份文件名和恢复前安全备份 ID。

## 禁止事项

- 禁止为了修复问题直接修改用户 SQLite。
- 禁止修改已发布 migration 的含义。
- 禁止跳过迁移测试直接发布。
- 禁止在安装回调中执行耗时数据库迁移。
- 禁止在迁移失败后继续启动 OCR/AI 后台任务。
- 禁止自动降级数据库。


## 成员共享与恢复身份草案（Issues #38 / #42）

`database/member-sharing-draft.ts` 增量补齐共享能力、授权版本、账号本人/默认偏好、个人隐藏和源身份待映射表。新库与旧库统一调用，schema 注册编号仍为 v17，v17 及以前迁移文件未修改。旧库缺少共享字段时先创建迁移前快照，再在保存点内完成字段及一次性历史回填；再次启动不覆盖之后的选择和权限。仅已授权、有效 manager 创建者回填共享能力；唯一本人候选回填关联，多候选标记 pending，零候选不创建档案。不降号、不删迁移历史、不清库。

应用内完整备份包含这些表；源部署标识写入 manifest，目标部署锚点放在运行根目录并在恢复中保留。使用方式见 [成员共享](./MEMBER_SHARING.md)、[备份恢复](./BACKUP_RESTORE.md) 和 [身份维护](./IDENTITY_RECOVERY.md)。本轮不发版、不推送、不操作真实用户数据库。

### 补充报告页发布前验收

Issue #40 保留未编号迁移草案。发布前复核新库、已有 v17 库、同实例备份恢复和未完成补充批次的存储迁移；真实 fnOS/Docker 分别验收 PDF 多页、照片、授权目录及外部 OCR/AI 故障重试。不能自动合并/删除重复健康数据或替恢复账号扩大权限。当前实现与保守边界见 [补充报告页](REPORT_PAGE_APPEND.md)。
