# 健康档案 · 应用商店截图素材

拍摄日期：2026-12-02。共 10 张浏览器原生 JPEG 截图，浅色主题，无外加文案、设备外壳或后期界面拼接，可直接作为后续海报的应用画面素材。

人物、机构、报告和检验结果全部虚构：4 位家庭成员、28 份报告、14 项指标及 84 个历次数据点；最新检验包含 2 项异常。截图均使用林予安的档案。

| 序号 | 页面 | PC 原图（1600 × 1000） | 手机原图（430 × 932） | 展示重点 |
| --- | --- | --- | --- | --- |
| 01 | 健康概览 | [查看](./pc/01-overview.jpg) | [查看](./mobile/01-overview.jpg) | 分类总览、近期提醒、健康历程 |
| 02 | 分类记录 | [查看](./pc/02-records.jpg) | [查看](./mobile/02-records.jpg) | 报告、监测、用药等记录按时间集中展示 |
| 03 | 报告解析 | [查看](./pc/03-report-detail.jpg) | [查看](./mobile/03-report-detail.jpg) | AI 解析、异常标识、参考范围与报告关联 |
| 04 | 指标趋势 | [查看](./pc/04-trends.jpg) | [查看](./mobile/04-trends.jpg) | 历次数据、关注指标及变化曲线 |
| 05 | 健康历程 | [查看](./pc/05-health-process.jpg) | [查看](./mobile/05-health-process.jpg) | 历程重点、复查待办与关联报告时间线 |

## 本地复现

在仓库根目录运行：

```sh
node scripts/preview-screenshots.mjs
```

打开 `http://127.0.0.1:4886/app/fnos-app-health-records/overview`。默认使用 4885（演示 API）和 4886（界面）端口，可通过 `SCREENSHOT_API_PORT` 与 `SCREENSHOT_WEB_PORT` 调整。

- `scripts/screenshot-data.mjs` 保存确定性的虚构资料。
- `scripts/preview-screenshots.mjs` 仅启动独立 mock API 与真实 Vite 前端，不启动业务服务、不读取数据库、不调用 OCR、AI 或反馈后台；仅用于截图预览。
- 不修改生产页面来伪造布局或隐藏功能。报告详情与健康历程按实际滚动展示重点，手机保留原生详情弹窗和底部导航。
- 电脑报告图使用 `/records?reportId=demo-lab-5`；手机打开 `/events/detail/report/demo-lab-5` 后使用原生详情弹窗。历程页为 `/health-processes/demo-annual`。
- 本次范围仅包含截图，尚未制作海报，也没有提交代码或发布版本。

## 全部截图

### PC

![PC · 健康概览](./pc/01-overview.jpg)

![PC · 分类记录](./pc/02-records.jpg)

![PC · 报告解析](./pc/03-report-detail.jpg)

![PC · 指标趋势](./pc/04-trends.jpg)

![PC · 健康历程](./pc/05-health-process.jpg)

### 手机

![手机 · 健康概览](./mobile/01-overview.jpg)

![手机 · 分类记录](./mobile/02-records.jpg)

![手机 · 报告解析](./mobile/03-report-detail.jpg)

![手机 · 指标趋势](./mobile/04-trends.jpg)

![手机 · 健康历程](./mobile/05-health-process.jpg)

