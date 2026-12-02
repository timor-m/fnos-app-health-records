# 健康档案 · 应用商店海报

基于 snapshot/ 中的 10 张真实应用截图制作，PC、手机各 5 张。人物、机构与健康数据均为虚构演示资料。仅交付本地素材，未提交代码或上传商店。

## 视觉规范

暖白底、深青绿文字、浅薄荷色柔光；以中文宋体大标题、简洁说明和应用画面建立统一风格。PC 使用横向构图，手机使用竖向构图。每张只讲一个卖点，保留截图中的功能与数据，不添加诊断或疗效承诺。

制作使用内置 image_gen。最终提示词见 prompts.json。海报为 AI 基于截图合成的宣传素材；需要逐像素核对界面时，以 snapshot/ 原图为准。

## 卖点与文件

| 页面 | 主标题 | 说明 | PC 海报 | 手机海报 |
| --- | --- | --- | --- | --- |
| 健康概览 | 全家健康，一处掌握 | 报告、监测与复查，清晰归档 | [查看](./pc/01-overview.png) | [查看](./mobile/01-overview.png) |
| 分类记录 | 点滴记录，有迹可循 | 报告、用药与监测，按时间汇集 | [查看](./pc/02-records.png) | [查看](./mobile/02-records.png) |
| 报告解析 | 报告重点，清晰呈现 | AI 辅助整理，指标与原件相互核对 | [查看](./pc/03-report-detail.png) | [查看](./mobile/03-report-detail.png) |
| 指标趋势 | 历次指标，变化可见 | 关注关键指标，对照每一次检查 | [查看](./pc/04-trends.png) | [查看](./mobile/04-trends.png) |
| 健康历程 | 复查进展，一路串联 | 关联报告与提醒，回看健康历程 | [查看](./pc/05-health-process.png) | [查看](./mobile/05-health-process.png) |

## 全部海报

### PC

![健康概览](./pc/01-overview.png)

![分类记录](./pc/02-records.png)

![报告解析](./pc/03-report-detail.png)

![指标趋势](./pc/04-trends.png)

![健康历程](./pc/05-health-process.png)

### 手机

![健康概览](./mobile/01-overview.png)

![分类记录](./mobile/02-records.png)

![报告解析](./mobile/03-report-detail.png)

![指标趋势](./mobile/04-trends.png)

![健康历程](./mobile/05-health-process.png)


## 校对与导出

- 10 张成品逐张检查构图和页面对应关系，标题与卖点说明经过本机 OCR 辅助校对。
- 消融调整：删除品牌名下重复说明，不添加额外功能卡片或徽章。
- 使用 PNG 原图，无额外压缩；具体尺寸与 SHA-256 校验值记录在 prompts.json。
- 未改应用代码、版本或数据库，未提交、发布或上传。

| 文件 | 像素尺寸 |
| --- | --- |
| pc/01-overview.png | 1585 × 992 |
| mobile/01-overview.png | 941 × 1672 |
| pc/02-records.png | 1586 × 992 |
| mobile/02-records.png | 941 × 1672 |
| pc/03-report-detail.png | 1586 × 992 |
| mobile/03-report-detail.png | 941 × 1672 |
| pc/04-trends.png | 1586 × 992 |
| mobile/04-trends.png | 941 × 1672 |
| pc/05-health-process.png | 1585 × 992 |
| mobile/05-health-process.png | 941 × 1672 |
