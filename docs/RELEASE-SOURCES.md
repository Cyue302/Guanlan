# 1.0.1（2026-12-10，图表指标同步）：取代下方 1.0.0 旧对应表

本次所有安装包（macOS arm64/x64、Windows、Android、iOS IPA 与模拟器）均由同一份整合源码重新构建，即 `Guanlan-1.0.0-web-source.zip` 里的 `Guanlan/`。新增“同步图表指标”（`indicators` 同步类型，设置 > 同步中可关闭）。源码包不再附带历史 `published-sources/` 快照；旧快照与旧安装包保留在交付文件夹的 `_previous-2026-12-09-before-indicator-sync/`。

- Android APK 使用 2026-12-10 新生成的发布密钥签名（证书 SHA-256 `cdf54bc40558d7ef44ebf423fa436ba760c64f48e941935b0868b7ecd959da4c`），与此前 APK 不同，旧版需先卸载才能安装。密钥不在源码或安装包内。
- 云端同步/Web 已更新到包含该类型的整合源码；旧版客户端不同步指标但不受影响。
- 完整测试 553 项（552 通过、0 失败、1 项公网综合测试跳过）；移动公开资源隐私审计通过。macOS 包通过隔离目录自检；Windows、Android、iOS 包未在真机执行；指标同步的真实多设备界面交互待用户验收。

---

# Guanlan 1.0.0：发布包与源码对应关系

核对日期：2026-12-09。本次沿用 1.0.0，整合已发布的桌面 TradingView 登录修复、Android 行情请求与复权错误说明修复、iOS SideStore 注册名称修复，以及相关测试和文档。

## 获取源码

仓库 `main` 和修订后的 `v1.0.0` 指向本次整合源码。Release 的 `Guanlan-1.0.0-web-source.zip` 包含 Web 及各平台完整源码、浏览器构建资源，以及 `published-sources/` 中的历史构建快照。ZIP 不包含 Git 仓库、依赖目录、账户、TV 会话、AI 配置或签名私钥。

已发布的各平台安装包不是在同一时刻构建：桌面仅更新过 TV 登录；iOS 设备包仅修改过注册名称；Android 后续更新了网络请求与复权错误提示。因此，当前整合源码用于继续开发和部署 Web；精确核对已发布安装包时，使用下面指定的源码，而不是把整合源码重建结果声称为全部旧安装包的逐字节复现。

| 发布附件 | 对应源码 | 具体修订 |
| --- | --- | --- |
| macOS arm64/x64、Windows x64 所有安装/便携附件 | `published-sources/desktop-source.zip`，基于 `384134f16f18e2601aae8b97cff3dc52d794d108` | 桌面状态 RPC 在读取 cookies 前获取最新验证事件，修复 2FA 完成后仍未登录 |
| Android APK | 外层 `Guanlan/` 整合源码 | 公开 HTTP 请求头与桌面一致；明确区分 TV 行情和 Yahoo 复权事件失败；保留来源、复权及限流规则 |
| iOS unsigned IPA | `published-sources/ios-device-source.zip`，基于 `390d36b70866cfbd67476b787c5de81068fa42c5`，覆盖 `mobile/ios/App/App/Info.plist` | `CFBundleName`、`CFBundleDisplayName` 使用 Guanlan；中文本地化及 Bundle ID 保持原状 |
| iOS Simulator ZIP | `published-sources/ios-simulator-source.zip`，基于 `390d36b70866cfbd67476b787c5de81068fa42c5` | 沿用原模拟器构建，不包含仅针对设备 IPA 的名称修订 |
| Web | 外层 `Guanlan/` 整合源码 | 共用最新认证逻辑及复权错误提示；刷新生成的 Service Worker 缓存版本 |

`published-sources/manifest.json` 记录整合提交、快照 SHA-256、各二进制附件 SHA-256 与所选源码路径。快照属于源码附件的内容，不额外创建 Release 或顶层下载附件。GitHub 自动生成的 Source code ZIP/TAR 指向整合源码；需要历史构建快照时请下载项目提供的 `web-source.zip`。

## 本次一致性核验

- 从桌面固定提交重新构建公开资源与后端，109 个打包文件全部与发布桌面 ASAR 逐字节相同。归档中 macOS 两架构和 Windows ZIP 的 ASAR 均为 `8b54789257ee58dce9a84284c616534809e109026c15d7156a54dc90b2ad0b98`。
- Android 从当前共享源码重新生成的 99 个移动公开资源文件，全部与修订 APK 逐字节相同。
- iOS 从原始快照重新生成的 99 个移动公开资源文件，全部与 SideStore 修订 IPA 逐字节相同。该 IPA 相对原始包只改变主 App 的 Info.plist；原生实现源码没有其他变动。检查确认注册名称、版本号和应用标识对应当前修订。
- 两项新增 Web 回归直接使用实际 Chromium CDP 桥接和认证状态机，注入固定协议响应，分别验证网络验证完成和顶层页面跳转能使未变的 cookies 重新进入账户核验；完成后关闭验证子进程、清除临时目录，不向客户端返回令牌。
- Web 不使用 Electron 的状态 RPC 缓存，没有发现桌面原来的循环等待问题，不添加重复补丁。测试不等于使用真实账户再次完成官方 2FA，也不代表本次已部署线上 Web。
- `npm run build`、`npm run check` 通过；完整测试 550 项，549 通过、0 失败、1 项公网综合测试按设计跳过。

这里的逐字节比较针对应用代码/公开资源，不承诺用不同 Xcode、SDK、JDK、签名证书和构建环境能得到 SHA-256 完全相同的 IPA/APK/DMG/EXE。最终下载文件仍以同一 Release 的 `SHA256SUMS.txt` 为准。

## 重建对应安装包

1. 下载并校验 `web-source.zip`，解压到新目录。
2. Android 或 Web 使用外层 `Guanlan/`；桌面、iOS 设备或模拟器使用表格中对应的内层 ZIP，解压到另一个空目录。
3. 在选定源码根目录运行 `npm ci`；移动构建另运行 `npm --prefix mobile ci`。使用快照锁定的依赖，不用其他源码树的 node_modules 符号链接替代，避免构建器生成路径发生变化。
4. 按该快照的 `docs/BUILD.md` 构建。移动资源通过 `npm --prefix mobile run sync` 生成，确保构建工作目录与脚本约定一致；桌面使用 `npm run desktop:stage` 或对应打包命令。
5. Android 更新需要原发布者签名密钥；源码不提供它。iOS unsigned IPA 需要用户自己的 Apple 签名；见最新的 [SideStore 指南](IOS-SIDESTORE.zh-CN.md)。

历史源码快照保留当时的说明文档。最新安装、续签、验证边界和本次发布关系，以外层源码的文档为准。后续修改应在整合源码上进行，不要把历史快照当作新的主分支。
