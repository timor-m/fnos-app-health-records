# 安卓飞牛 App 顶部空白修复复盘

## 现象与结论

用户在红米手机的飞牛 App 内打开健康档案时，飞牛原生标题栏与网页顶部栏之间出现额外空白。用户明确指出空白位于两层标题栏之间，后续确认标题栏问题已修复。

本次采用的修复是：识别安卓飞牛宿主，在应用挂载前设置宿主标记，统一将网页顶部安全区变量归零。普通安卓浏览器、iOS 和底部手势安全区继续沿用原有规则。

这是 0.3.8 迭代中的修复记录，不代表正式发布。本次整理没有重新进行红米真机验证。

## 原因与证据边界

网页通过 `viewport-fit=cover` 和 `env(safe-area-inset-top)` 处理全面屏安全区，并将安全区用于顶部栏高度、内边距及吸顶元素偏移。在本次安卓飞牛容器场景中，网页已经位于原生标题栏下方，再叠加网页顶部避让，就会出现重复留白。

需要区分两类证据：

- 已确认的现象：用户描述了空白的位置，并在修复后确认标题栏恢复正常。
- 对原因的判断：最终修复针对宿主已经承担顶部避让而网页继续预留安全区的情况。没有留存该手机修复前的 `env()` 实际像素值、WebView 布局测量或原生窗口配置，不能据此断言所有飞牛版本的底层行为相同。

## 最终实现

### 1. 只识别安卓飞牛宿主

[host-layout.ts](../packages/ui/src/utils/host-layout.ts) 中的 `hasAndroidFnosTitlebar()` 同时检查 Android 和飞牛宿主 UA 标记：

```ts
return /Android/i.test(userAgent)
  && /\bFNApp(?:Type\/\w+|Ver\/[\d.]+)/i.test(userAgent);
```

匹配 `FNAppType/…` 或 `FNAppVer/…` 任一标记即可，但必须同时满足 Android 条件。普通 Android Chrome、iPhone 飞牛和桌面浏览器不会命中。

UA 判断是当前实现的兼容规则，不是浏览器提供的“原生标题栏存在”能力检测。宿主未来改变 UA 或标题栏模式时，需要重新验证。

### 2. 在挂载前设置标记

[main.ts](../packages/ui/src/main.ts) 在 `createApp()` 和挂载前设置：

```ts
if (hasAndroidFnosTitlebar(navigator.userAgent)) {
  document.documentElement.dataset.fnosNativeTopbar = 'true';
}
```

这样首屏的顶部栏和吸顶偏移就会采用同一套安全区规则，避免等组件挂载后再修正导致位置跳动。

### 3. 修改统一变量，覆盖全部使用方

[styles.css](../packages/ui/src/styles.css) 保留默认安全区，并只对匹配的宿主覆盖顶部变量：

```css
:root {
  --safe-top: env(safe-area-inset-top);
  --safe-bottom: env(safe-area-inset-bottom);
}

:root[data-fnos-native-topbar="true"] {
  --safe-top: 0px;
}
```

`--safe-top` 同时参与移动顶部栏高度与内边距、搜索按钮位置、筛选条吸顶偏移等计算。统一修改变量，可以避免只压缩某一个顶部栏后，其他元素还按原高度定位。

此覆盖不修改 `--safe-bottom`，也不移除全局 `viewport-fit=cover`。宿主标记只控制布局，不用于判断登录身份、权限或 Docker 部署模式。同文件中的相机路由判断属于另一个问题，不应拿它的通用 WebView 匹配条件代替此处的飞牛宿主判断。

## 排查经验

1. **先问清空白的位置。** 区分系统状态栏与原生标题栏之间、原生标题栏与网页顶部栏之间、网页顶部栏内部，三者由不同布局层负责。
2. **确认正在测试的包与实际入口。** 记录应用版本、飞牛客户端版本、设备与系统版本；核实加载了包含修复的前端资源。反复安装仍异常时，先核对实际资源，再考虑缓存，不能直接把缓存当成原因。
3. **确认宿主识别是否命中。** 检查根元素是否存在 `data-fnos-native-topbar="true"`，以及计算后的 `--safe-top` 是否为 `0px`。只查看必要的环境信息，不采集报告内容或账号凭据。
4. **从统一变量追到使用方。** 同时检查顶部栏的实际高度、padding、吸顶 top 和滚动后的遮挡。局部加负 margin 或固定像素偏移容易留下其他错位。
5. **区分独立问题。** 触屏界面被判断为 PC 布局、相机返回后没有上传，与顶部安全区不是同一条修复链，需分别复现和验证。

## 验证方法与当前覆盖

现有自动测试见 [host-layout.test.ts](../packages/ui/tests/host-layout.test.ts)，覆盖：

| 环境样例 | 顶部安全区覆盖 |
| --- | --- |
| Android，带飞牛类型及版本标记 | 命中 |
| Android WebView，仅带飞牛版本标记 | 命中 |
| 普通 Android Chrome | 不命中 |
| iPhone，带飞牛标记 | 不命中 |
| Windows，带飞牛版本标记 | 不命中 |

运行：

```bash
npm run test:ui -- packages/ui/tests/host-layout.test.ts
```

这组测试验证 UA 分类，不验证真实 WebView 的安全区数值，也不能代替真机布局验收。

后续修改宿主识别或安全区时，建议按以下范围回归：

- 安卓飞牛 App：冷启动、再次进入、横竖屏、页面滚动后的吸顶位置，确认两层标题栏之间无额外留白。
- 普通安卓浏览器与 iOS：确认顶部内容没有侵入系统区域。
- 带底部手势条的手机：确认底部导航和弹层按钮仍有正确避让。
- 桌面与 Docker 浏览器入口：确认布局及登录流程正常。

本次历史反馈可作为红米设备上修复有效的用户确认；飞牛客户端升级、其他设备和其他系统版本仍需按实际环境验证。
