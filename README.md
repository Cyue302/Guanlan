# 观澜 / Guanlan

个人多市场看盘、技术分析和 AI 投研工具。macOS、Windows、iOS、Android 和 Web 共用行情、图表、账户与同步逻辑；移动端能够独立运行。

[English](README.en.md) · [完整使用说明](docs/MANUAL.zh-CN.md) · [下载 1.0.1](https://github.com/Felix-Theodore-Zeng/Guanlan/releases/tag/v1.0.1) · [构建说明](docs/BUILD.md) · [iOS 安装与自动续签](docs/IOS-SIDESTORE.zh-CN.md)

1.0.1 在 1.0.0 基础上新增图表指标跨设备同步（设置 > 同步中可关闭），并重建所有安装包；Android 改用新发布密钥签名，升级须先卸载旧版。详见 [更新日志](CHANGELOG.md)、[发布包与源码对应关系](docs/RELEASE-SOURCES.md) 和[验证记录](docs/VALIDATION.md)。

## 功能

- **真实行情与搜索**：TradingView、Binance、Yahoo Finance、东方财富，以及可配置的第三方 HTTP 行情与远程品种搜索。可用市场、周期、历史深度和实时权限取决于数据源。
- **多图与叠加**：桌面最多四图；普通手机单图，平板和折叠展开最多双图。主图保留蜡烛，其他品种用实线叠加，可复用均线设置；单双图切换保留缩放和配置。
- **技术分析**：趋势线、斐波那契、江恩、形态、弧线、文字、图片、表格、测量、成交量分布与 TPO 等绘图；指标、回放、对象树、收藏工具、撤销重做。图表引擎基于开源 [Vela](https://velacharts.dev)。
- **可配置交互**：鼠标锚点缩放、缩放步长、全局动画、附属指标高度、面板开闭和尺寸、布局保存；移动端按屏幕形态自动启用绘图。
- **统一价格口径**：数据源原口径、不复权、前复权及高级后复权；事件标记；涨跌额和涨跌幅可选择数据源或前一交易日日 K 收盘价。
- **AI 投研**：ChatGPT 官方账户授权，或 OpenAI / Gemini / DeepSeek / 第三方 API。区间分析检索、读取新闻原文，校验发布时间与引用后标记到图上。
- **账户与同步**：首次启动创建账户；按账户加密保存；恢复密钥；5/15/30/60 分钟或永不自动锁定。支持离线保存、个人服务器、WebDAV；桌面和 Web 还支持 S3 / R2，冲突保留供选择。
- **个性化**：简体中文 / English / 跟随系统；亮色、暗色、跟随系统和自定义颜色。

## 开始使用

从 [Releases](https://github.com/Felix-Theodore-Zeng/Guanlan/releases) 下载适合设备的包。分发包不含预设账户、行情登录或 AI 密钥。第一次启动设置自己的用户名、密码，并保存恢复文件。

macOS 包分别提供 Apple Silicon 和 Intel 版本；Windows 提供安装版、免安装版和 ZIP。Android 为签名 release APK。iOS IPA 未包含 Apple 分发签名，需要自行签名后安装；它不能直接安装到模拟器。macOS 未公证，Windows 未使用商业代码签名证书。

本地 Web：

```sh
npm ci
npm run build
npm start
# 浏览器打开 http://127.0.0.1:4173
```

需要 Node.js 24 或更新版本。个人服务器部署、账户同步、TV 二次验证和远程 AI 授权步骤见[使用说明](docs/MANUAL.zh-CN.md)及[部署与构建](docs/BUILD.md)。

## 数据与能力边界

免费数据不等于所有市场实时或无限历史。程序显示来源、延迟和错误，不用模拟数据补齐缺口。复权目前处理股本变化，不包含现金分红、配股或分拆。成交量分布和 TPO 使用可用 K 线估算，并标明估算口径。告警依赖执行端保持运行；移动系统挂起 App 后不保证持续监控。当前版本不提交实盘订单。

本地和同步数据使用 Argon2id 与 AES-256-GCM。未宣称实现 ML-KEM 等后量子公钥协议；个人服务器解锁运行期间能够处理解密后的账户资料。完整边界见[账户与隐私说明](docs/MANUAL.zh-CN.md#账户与数据保护)。

## 开发

```sh
npm run build
npm run check
npm test
```

[开发交接](docs/HANDOFF.md) · [交接 Prompt](docs/HANDOFF-PROMPT.md) · [第三方许可](THIRD_PARTY_NOTICES.md)

## 写在最后

虽然我开发了观澜，为一些初入市场，对其感兴趣的人提供一个免费的研究终端。
但我强烈建议，如果你的投资额度达到50000cny/8000美金以上，请直接花钱订阅tv等付费软件。
这些软件由大型平台维护，其有能力响应各大市场最新的数据处理方法，政策，作出快速更新。
而开源项目受制于维护资源，很有可能会有更新延迟，数据源的稳定性也得不到保障。
在一定的情况下可能会导致你发生市场误判，带来损失。
免费的东西，他的价格早在其他地方标好了。
对于任何你将要使用的开源项目，除非你本人也愿意加入对该项目进行长期维护，否则不要依赖于它。

## 许可

MIT，见 [LICENSE](LICENSE)。依赖及图表引擎保留各自版权、许可和署名；不包含 DMCharts、EzyView 或 OpenChart 的私有资源。
