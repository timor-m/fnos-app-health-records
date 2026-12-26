# MCP 验证记录

MCP 支持的操作见[使用说明](MCP_USAGE.md)和[能力清单](design/MCP_CAPABILITY_COVERAGE.json)。当前覆盖 277 条 API 路由的分类，开放 120 个业务及上下文工具和 2 个操作查询工具。已下线工具不会因旧授权或旧确认请求重新开放。

## 接入与权限验证

- `npm run validate:mcp` 双向校验工具清单与路由分类，157 条路由仅供应用使用。
- `npm run test:mcp` 覆盖旧授权、已下线工具调用和确认、旧下载句柄、正常上传、单项指标编辑边界及接入说明更新。
- `npm run test:ui -- agent-settings` 验证配置、授权选择与日志。
- 生产构建后运行 `npm run test:mcp:instance`，隔离的飞牛网关模拟与本地账号实例均通过 SDK 日常读写、确认、撤销、说明安装及更新检查。本轮未运行真实客户端、Docker 容器或飞牛实机测试。
