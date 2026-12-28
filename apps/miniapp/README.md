# 谜案经纬 · 微信小程序

使用 Taro + React 的独立小程序客户端，同一份界面可构建为微信小程序和 H5 预览。沿用网页版的青绿、墨色和浅灰设计，以及现有 FastAPI 服务。

## 本地运行

在仓库根目录执行：

```powershell
pnpm dev:local
npm run mini:install
npm run mini:dev
```

打开 `http://127.0.0.1:3101`。H5 开发服务器将 `/api` 代理到 `http://127.0.0.1:8010`。这个预览与小程序共用页面代码，但不替代微信真机验收。

小程序使用单独的 `package-lock.json` 和 React 18 依赖，避免影响现有 Next.js / React 19 应用。因此从 pnpm 工作区安装中排除该目录，使用上述 `mini:install` 命令安装。

## 导入微信开发者工具

```powershell
npm run mini:build
```

在微信开发者工具中导入 `apps/miniapp` 文件夹。项目配置已经将小程序目录指向 `dist/weapp/`，临时 AppID 为 `touristappid`；接入自己的小程序时替换为真实 AppID。

也可在 Windows 上运行 `npm --prefix apps/miniapp run package`，生成 `apps/miniapp/dist/mystery-atlas-weapp.zip`。解压后直接导入解压目录即可。

本地接口默认 `http://127.0.0.1:8010`，仅能由同一台电脑访问。微信开发者工具本地调试 HTTP 接口时，需在本机调试设置中允许本地请求；仓库配置保持合法域名校验开启。真机不能访问电脑的 `127.0.0.1`。

真机与生产构建使用已部署的 HTTPS API 地址：

```powershell
$env:MINIAPP_API_ORIGIN = 'https://your-api.example.com'
npm run mini:build
```

该地址只填写 origin，不含 `/api/v1`。在小程序后台配置对应的 request 合法域名，并填写真实 AppID。H5 生产产物也需要同源 `/api/v1` 反向代理，不要只部署静态文件后期待本地代理仍然存在。

## 已实现

- 公共档案：真实接口、书名 / 作者 / 标签搜索、动态分类、错误重试与空态。
- 私人档案：邮箱登录 / 注册、已有账号的私密书籍、公共阅读记录、退出登录。
- 阅读器：按需加载单章、章节目录、跳读确认、16–36px 八档字号、三种主题、本机阅读进度。
- 沉浸阅读：在正文上方点「沉浸阅读」隐藏工具栏，轻点正文可调出目录、设置和「退出沉浸」。章末可直接进入下一章。
- 云端进度：登录后自动创建公共阅读记录，合并较后的本机 / 云端章节；按顺序写入后续章节，避免慢请求覆盖新进度。
- 人物关系图：真实节点与连线，拖动 / 双指缩放、放大缩小、一键全图、人物索引；点击节点或关系标签查看详情和证据。保留按章防剧透与关系状态。
- 单页快速切换：普通模式顶部常驻「正文 / 关系图 / 线索」，切回正文保留本章滚动位置，换章重置位置。手机与宽屏都只展示一个阅读视图。
- 线索：按章节防剧透、展开原文证据、返回对应章节。
- 离线演示：在“我的”里主动打开原创《雾港来信》，体验 3 章阅读与逐章展开的信息；演示不会混入正式作品或替换失败的请求。

## 本版范围

小程序以移动阅读为主；书籍上传、档案修订、维护中心、AI 任务管理和管理员治理继续使用网页版。未接入微信一键登录、支付、订阅消息或自动发布。

账户复用现有 `/auth` 接口。小程序保存服务端返回的会话 Cookie，并仅向构建时指定的 API origin 发送；H5 由浏览器管理 HttpOnly Cookie。未在客户端存储密码。每个账号、API 地址和书籍版本分别保存本机阅读记录；退出登录后切换回访客记录。

正文图片当前仅呈现插图说明；图像密集型电子书需要后续接入服务端图片资源。图谱采用跨端节点组件，微信端使用原生 MovableArea / MovableView，H5 使用 Pointer Events；布局仅使用当前章节可见数据。人物密集时可放大或通过「找人物」打开详情。

## 检查命令

```powershell
npm run mini:check
npm --prefix apps/miniapp run build:h5
npm run mini:build
```

PNG 图标来自 Lucide，许可证与上游包一致（ISC）；通过 `npm --prefix apps/miniapp run icons` 从官方图标生成。

Taro 官方参考：[编译配置](https://docs.taro.zone/docs/config/)、[页面与全局配置](https://docs.taro.zone/docs/app-config)、[H5 支持](https://docs.taro.zone/docs/h5)。
