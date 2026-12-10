# Guanlan 1.0.1 开发交接（基线 1.0.1，历史段落沿用 1.0.0 记录）

正式仓库：`Felix-Theodore-Zeng/Guanlan`。根包和 mobile 包版本均为 1.0.0；MIT。此文描述当前结构及后续维护约束，不包含个人账户、密钥、机器地址或开发历史资料。

## 产品边界

个人多市场看盘与研究，非公共交易平台；不提交实盘订单。桌面最多四图，普通手机单图，平板/展开折叠屏最多双图并支持叠加。移动本地运行不依赖 Node/桌面服务。AI 使用官方 ChatGPT 授权或 API，不调用本机 Codex/Antigravity CLI。语言为简体中文、English、默认系统。所有用户数据按账户隔离。

正式版不读取开发版数据，也没有旧版导入/自动迁移入口。不要为方便调试恢复全局明文账户存储或静默回填旧配置。当前格式的加密绘图导入是正常功能，应保留。

## 模块图

```text
prototype/account-bootstrap.js / mobile-entry.js
    ├── account-crypto + registry + vault-session + account-storage
    ├── app.js / Vela ChartSurface / mobile-policy
    ├── shared UI settings + localization
    ├── personal-sync + sync-state-engine + encrypted local/native store
    ├── market clients → Node account worker OR mobile-market
    └── AI client → Node adapter OR mobile-ai (same engine)

server.mjs → account-manager.mjs → isolated account-worker.mjs
    ├── account-runtime.mjs → market-data.mjs → providers + corporate-actions
    ├── ai-service.mjs → mobile-ai / mobile-chatgpt + Node loopback
    ├── server-alerts.mjs → shared alert-engine
    └── sync-service.mjs → local / WebDAV / S3 encrypted workspace

desktop/main.cjs → Electron utilityProcess → server/account workers
mobile native hosts → device, network, OAuth/TV, persistence, notifications, sharing
```

| 领域 | 主要入口 |
| --- | --- |
| 主界面、工作区、图表生命周期 | `prototype/app.js`, `vela-adapter.js` |
| 原生引擎补丁 | `build/vela-patches.mjs`，版本固定 Vela 0.11.0，不能直接改 min.js |
| 额外绘图 | `vela-extra-tools.js`, `vela-content-tools.js`, `vela-analysis-tools.js`, `vela-range-ai.js`, `vela-alert-tool.js` |
| 移动布局与原生桥接 | `mobile-policy.js`, `mobile-runtime.js`, `mobile-select.js`, `menu-position.js`, `mobile/ios`, `mobile/android` |
| 账户、密码、加密 | `account-crypto.js`, `account-registry.js`, `vault-session.js`, `vault-files.mjs`, `account-manager.mjs` |
| 存储与同步 | `local-store.js`, `native-store.js`, `personal-sync.js`, `sync-state-engine.js`, `sync-protocol.js`, `sync-*.mjs` |
| 行情、搜索与复权 | `market-data.mjs`, `market-data/`, `mobile-market.js`, `price-basis.js`, `quote-change.js`, `quote-display.js` |
| AI | `ai-service.mjs`, `mobile-ai.js`, `mobile-chatgpt.js`, `chatgpt-loopback.mjs`, `news-analysis.mjs`, `range-analysis.mjs`, `article-core.mjs` |
| 告警 | `prototype/alert-engine.js`（全部版本共享），`server-alerts.mjs`, `mobile-alerts.js` |
| 语言 | `i18n.js`, `locale-dom.js`, `locales/en.js`；`scripts/extract-messages.mjs` 辅助提取 |
| 构建 | `build-prototype.mjs`, `scripts/stage-desktop.mjs`, `electron-builder.config.cjs`, `mobile/scripts/` |

路径无前缀时一般位于 prototype。后续重构应以实际依赖图为准，不据此表猜文件。

## 必须保持的行为

- 修改一个图表只更新必要实例。隐藏/重新显示或单双图切换保留时间范围、手动坐标、指标、叠加和第二张图状态。
- 销毁时取消 RAF、定时器、订阅、ResizeObserver、事件监听、网络请求、加载动画及浮层。关闭搜索/AI/设置不得留下对旧 DOM 的强引用。
- Android 绘图采用仅离屏覆盖画布的 CPU backing 处理纹理上传兼容；主行情 WebGL 保留。不要为一个模拟器症状全局禁用硬件加速。
- 价格、昨收、K 线、历史、缓存、绘图与告警携带明确来源/证券/口径。不能因为缺数据就改用其他来源同名价格，或用模拟值补齐。
- 告警阈值是实际价格，固定供应商和证券。前/后复权图表先换算；监测读取来源原口径的实际 quote，不强制第三方提供 raw K 线。事件变化同时换算阈值和上次观察；临时元数据缺失可重试恢复，历史事件修订需明确确认。
- 缓存除了 TTL，也检查交易所日期；跨日不能继续沿用旧核验时间。后复权基准日和事件版本参与隔离。
- Web 账户工作进程与本机原生账户生命周期一致；锁定排空已接受写入后清除密钥、停止任务，不让上一账户迟到请求写入下一账户。
- 同步采用逐记录版本与冲突分支；离线写入先落地。不得用整文件盲覆盖“解决”冲突。
- 英文只改变界面，不改用户笔记、绘图文字、新闻原文、模型输出、表单值。翻译观察器使用 WeakMap，关闭时释放；图表原生语言在实例创建时指定。
- 语言和外观等偏好保存在加密账户存储，不放全局 localStorage。语言切换先 flush 再 reload。
- 发布只能复制白名单程序文件；分发包从空账户开始。测试账号由隔离测试生成，不硬编码为可登录产品账号。

## 测试和证据

构建先于测试：`npm run build && npm run check && npm test`。浏览器无界面自动化覆盖语言、移动布局、单双图视图与纹理资源释放；账户自动化需要隔离服务目录。具体命令见 [BUILD](BUILD.md)。

`tests/alert-basis-pipeline.test.mjs` 覆盖仅复权第三方源实际触发、元数据短暂缺失后的恢复、交易所跨日缓存。`tests/alerts-ui.test.mjs` 覆盖后复权画线目标价、拖动编辑与反馈循环。不能仅断言“异常时不做事”，还要断言恢复和正确触发路径。

最终验证范围和限制见 [VALIDATION](VALIDATION.md)。当前用户已完成各端交互验收；代码改动后应根据影响范围补测。自动测试通过不是所有真实设备、第三方 API 和未来行情永不出错的保证。不要未经用户要求进行长时间 CUA 点击测试；优先代码检查、确定性自动化、日志与资源释放证据。

## 构建和发布

[BUILD](BUILD.md) 列出根目录、desktop 和 mobile 的命令。继续开发使用整合源码；当前 1.0.0 各附件修订时间不同，必须按 [RELEASE-SOURCES](RELEASE-SOURCES.md) 与源码包内 manifest 选择对应快照，不声称所有旧安装包都包含最新共享修改。Vela bundle、移动 www、桌面 stage 是生成物，不应独立打补丁。升级依赖时检查补丁匹配和第三方许可。

Android release key 是发布者的独立私有文件，**不在仓库或分发目录**；后续更新必须沿用同一签名。获取密钥路径/凭据应由发布者在本机配置环境变量。iOS 未提供 Apple 分发证书，发布 IPA 标记 unsigned；macOS ad-hoc 未公证；Windows 无商业签名。不得把构建成功写成已经通过应用商店审核。

GitHub 仓库与版本发布是对外操作；后续新需求未授权发布时仅本地修改。原个人服务器上线与更新需要单独明确任务，不能因为 GitHub Release 发布就顺带更新线上。

## 数据和密码边界

Argon2id + AES-256-GCM。稳定用户名派生用于独立终端识别同一凭据，随机数据密钥与 IV 分离；这不是后量子公钥协议。服务器运行并解锁时能处理账户明文。恢复材料需要单独保管。勿把日志、heapsnapshot、用户目录、真实 Token 或开发者 HOME 路径加入仓库。

正式版本的账户和同步格式以后若要变更，应先设计版本契约、备份与显式升级方案；不恢复已移除的开发版迁移代码。

## 1.0.0 桌面 TradingView 验证状态修复

原生验证窗口在 Electron 主进程中，账户工作进程必须通过 `status` RPC 获取最新完成版本。不能在读取 cookies 前用本地缓存版本作门槛，否则初始版本一直为 0，官方验证完成后也不会登录。`tradingview-auth.mjs` 兼容同步/异步 `verificationVersion()`，查询前加忙锁，查询后复核尝试是否仍有效；窗口关闭时释放监听器。不要以频繁请求官方个人页代替本地状态查询。

`tests/desktop-verification-lifecycle.test.mjs` 覆盖实际 IPC 客户端和窗口管理器的联动：验证前不查询 cookies/个人页、完成后可在 cookies 不轮换时认证一次、关闭窗口后清理。Windows 与 macOS 使用相同逻辑。

## 2026-12-09 当前交接状态

- 版本保持 1.0.0。Android 公开 HTTP 请求头已与桌面一致；TV 股票行情和 Yahoo 复权事件是不同请求，不因事件核验失败静默切换供价来源或复权口径。新增回归覆盖搜索后恢复、历史补载和前后复权。
- iOS SideStore 修订仅将主 App 注册名称改为 Guanlan，保留中文本地化、Bundle ID 和用户数据关联。安装/续签风险及过期恢复见 [IOS-SIDESTORE](IOS-SIDESTORE.zh-CN.md)。不要把每天快捷指令已配置写成持续无人值守验收通过。
- Web CDP 完成事件回归通过，没有桌面 RPC 缓存循环；云端已部署包含这些修复的整合运行代码。实际验证已有账户登录、真实 Binance K 线、Web 页面、根路径和 `/sync/` 同步状态接口。真实用户的 TV 二次验证仍需用户操作。
- 发现并修复部署环境问题：服务用户默认 HOME 不可写/不存在时 Chromium crashpad 退出。systemd 模板新增独立 CacheDirectory 和 HOME，不使用 `--no-sandbox`；在同等加固限制下实际启动官方验证页并取得 480 像素截图，随后关闭浏览器。
- 最新完整代码测试为 550 项，549 通过、0 失败、1 项公网综合测试跳过。后续部署模板/交接文档修改未改产品运行逻辑。
- 更新云端只操作观澜服务，持久数据目录不变；切换前后的持久文件哈希一致。其他业务主进程及 Nginx 配置保持不变。服务器路径、回滚配置、私有备份位置在发布者本机的私有交接记录中，不写进公共仓库。
- 保留当前 Git 工作树、正式分发归档和私有签名密钥。用户曾因过度清理丢失工作树；“整理/归档”不授权删除仓库、旧数据或他人业务。只清理明确的临时测试资源。

## 2026-12-10 图表指标同步

- 新增同步记录类型 `indicators`（每个“品种:数据源”一条，`indicators:<编码后的key>`）。内容只含技术指标列表（类型、参数、隐藏状态）；面板高度、缩放、对比品种仍是各设备本地状态。共享逻辑在 `prototype/indicator-sync.js`，各端（Web/桌面/移动）共用。
- 设置 > 同步新增“同步图表指标”开关，默认开启，保存在加密账户存储，每设备独立。关闭后既不上传也不应用远端指标；重新开启会先应用服务器已有指标，再补传本机尚无云端记录的指标。
- 接收远端指标时通过 `ChartSurface.applySyncedIndicators` 复用现有图表句柄，不重建图表、不重置视口和绘图。发布以顺序无关的指纹去重，避免设备间回弹。冲突只能选本机或服务器版本，不提供“另存副本”。
- 旧服务器不支持该类型时，客户端按 `supportedKinds` 保留待传队列，升级服务器后自动补传；线上服务器需单独授权更新后才会同步该类型。
- 测试：`tests/indicator-sync.test.mjs`（开关、合并、跨设备编辑/清空、离线重试、冲突）。
- 2026-12-10 交付：新包已由整合源码重建；Android 使用新生成的发布密钥（存放于项目 `private-signing/`，已被 `.gitignore` 忽略，不得入库、入包或入源码 ZIP）。云端同步与 Web 已更新到 `v1.0.0-indicators` 发布目录，回滚为把 systemd 服务文件中的发布目录改回 `v1.0.0-73bd2d3`。
