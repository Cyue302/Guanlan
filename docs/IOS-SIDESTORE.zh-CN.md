# iPhone / iPad 安装观澜：SideStore 签名与自动续签指南

核对日期：2026-12-09。适用于观澜 / Guanlan 1.0.0 的设备 IPA，以及使用 Mac、iloader、SideStore 和 LocalDevVPN 的个人测试流程。系统和工具更新后，按钮位置、签名限制及登录修复方法可能改变，请结合文中的官方链接核对。

这是一条用自己 Apple 账户签名的安装路径，不需要购买 Apple Developer Program 会员，也不是免签或永久签名。免费账户的开发签名通常只有 7 天有效期，需要持续刷新；自动化只是代替手动刷新，不会取消有效期。[SideStore 官方 FAQ](https://docs.sidestore.io/docs/faq)

本次实际记录：iPhone 和 iPad 均已完成 SideStore 登录、自身刷新和观澜安装；两台设备的通知权限问题及旧 IPA 注册名称问题已排除。定时自动化已配置，但尚未完成连续多日、锁屏无人值守续签验收，不应据此承诺长期自动成功。

## 一、开始前了解风险

| 操作 | 潜在风险和使用边界 | 建议 |
| --- | --- | --- |
| 开启开发者模式 | Apple 明确提示会降低设备安全性，允许运行开发签名应用及使用开发功能；这不是越狱，也不代表所有系统保护消失。 | 只用于自己信任的设备和应用；不再需要测试时可关闭并重启，届时开发签名应用可能无法运行。 |
| 信任电脑、保存配对文件 | 配对关系涉及设备管理权限。配对文件不应公开、发到群聊或提交 GitHub。 | 仅信任自己的电脑；每台设备使用自己的配对文件，妥善保管。 |
| Apple 账户交给签名工具登录 | iloader、SideStore 及其依赖都是需要信任的软件；可能遇到登录风控、账户锁定或证书变化。 | 从官方渠道下载，保留双重认证；不要把密码、验证码或登录日志中的令牌发给他人。可用自己专门用于测试的 Apple 账户，但后续保持同一账户。 |
| Anisette 登录服务 | 服务故障或配置变化可能导致登录失败；旧服务曾被官方列为账户锁定原因之一。 | 优先使用 SideStore 当前推荐配置，不使用来源不明的服务器，不反复快速重试。 |
| LocalDevVPN | 它为设备内部通信建立本地隧道，不是上网代理或匿名工具；可能与其他 VPN、网络过滤配置冲突。签名、登录仍需要外网。 | 安装、更新和续签时确认连接；不要为了排错长期关闭自己的必要安全配置。 |
| 每天自动续签 | 系统后台调度、关机、网络、登录状态、配对失效或工具更新都可能使任务失败。长期后台任务也可能增加唤醒和耗电。 | 每隔几天检查真实到期时间，保留手动续签途径，不等最后一天才处理。 |
| 更新、重签或更换签名账户 | 撤销证书可能影响同一账户签名的其他设备或应用；更换团队或 Bundle ID 可能装出另一份应用。 | 覆盖更新前备份，使用相同账户和应用标识；不要把删除应用当作第一步。 |
| 安装外部 IPA | 未经 App Store 审核，签名成功不等于内容安全；从他人处获取的修改包可能包含恶意代码。 | 使用本仓库 Release 附件并核对 SHA-256；校验只能验证文件一致性，不能代替源码与发布者可信度判断。 |

以上开发者模式说明来自 [Apple 官方文档](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)；账户限制和 Anisette 风险见 [SideStore FAQ](https://docs.sidestore.io/docs/faq)。LocalDevVPN 的本地隧道用途见其 [App Store 说明](https://apps.apple.com/app/localdevvpn/id6755608044)。其他建议是本项目对个人测试和数据保全的操作建议。

## 二、准备文件和设备

1. 准备 Mac、可传输数据的 USB 线，以及设置了解锁密码的 iPhone / iPad。观澜 1.0.0 设备包声明最低 iOS / iPadOS 15.0；这不表示每一种系统版本都已真机验证。
2. 在 Mac 下载 [iloader 官方发行包](https://github.com/nab138/iloader/releases)，选择与 Mac 芯片匹配的版本；按官方安装方式打开，不要全局关闭 macOS 安全检查。
3. 在每台 iPhone / iPad 从 [App Store 安装 LocalDevVPN](https://apps.apple.com/app/localdevvpn/id6755608044)。打开并允许添加 VPN 配置，按提示输入设备密码。
4. 准备自己的 Apple 账户，确保能完成双重认证。Apple 签名账户与观澜内部账户是两套独立账户；不要求它们的用户名或密码相同。
5. 连接可访问 Apple 服务的 Wi-Fi。按当前 SideStore 官方要求，不要把仅有蜂窝数据连接视为足够的续签环境。[官方准备步骤](https://docs.sidestore.io/docs/installation/prerequisites.html)
6. 从 [Guanlan 1.0.0 Release](https://github.com/Felix-Theodore-Zeng/Guanlan/releases/tag/v1.0.0) 下载 `Guanlan-1.0.0-ios-unsigned.ipa` 和 `SHA256SUMS.txt`。不要下载 `ios-simulator.zip` 来安装到真机。

在 Mac 终端中进入下载目录，执行以下命令，把结果与同一 Release 的校验文件中 IPA 那一行比较：

```sh
shasum -a 256 Guanlan-1.0.0-ios-unsigned.ipa
```

2026-12-09 SideStore 注册名称修订包的 SHA-256 为：

```text
bf2cd79645b2cd12b645fd69a68ee0b18897889527dff9a46a6ad443a3c23761
```

将 IPA 用 AirDrop、文件共享或直接下载保存到设备的“文件”App，记住保存位置。无需解压 IPA。上传到公共网盘的只能是公开分发包，不要连同设备配对文件、签名证书或个人数据上传。

## 三、安装 SideStore，开启开发者模式并完成信任

下面步骤须在 iPhone、iPad 上分别完成；不要把一台设备的配对文件复制给另一台。

1. 用 USB 连接并解锁设备，在设备上选择“信任此电脑”。
2. 在 Mac 打开 iloader，登录自己的 Apple 账户，完成验证码，选择正确的设备，再选择 `Install SideStore (Stable)`。优先使用稳定版，不为了绕过未知错误直接更换测试版。
3. 等待安装和配对完成。如果工具要求处理配对文件，按当前版本提示操作；普通安装无需手动寻找或修改文件内容。
4. 在设备打开“设置 → 通用 → VPN 与设备管理”，找到自己 Apple 账户对应的开发者 App，确认后信任。部分系统显示“允许并重新启动”，按提示完成。
5. iOS / iPadOS 16 及以上，在“设置 → 隐私与安全性 → 开发者模式”开启开关，重启后再次确认启用并输入设备密码。若找不到开关，先完成设备与 Mac 的配对及安装尝试；必要时按 Apple 文档通过 Xcode 配对。iOS 15 没有同样的开发者模式开关。
6. 打开 LocalDevVPN，选择 `Connect`。然后打开 SideStore，登录与 iloader **相同**的 Apple 账户；遇到通知授权提示时允许通知。
7. 进入 SideStore 的 `My Apps`，先点击 **SideStore 自身**旁边的剩余天数进行刷新，等待它退出并恢复可打开。确认到期时间已延长，再安装观澜。

安装、信任、首次刷新和配对有效性说明见 [SideStore 官方安装指南](https://docs.sidestore.io/docs/installation/install.html)；开发者模式开关及重启确认见 [Apple 官方指南](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)。

首次刷新可能出现创建或撤销签名证书提示。先阅读提示：如果同一 Apple 账户还给其他设备或 App 签名，撤销可能使它们也需要重新签名；不要无条件连续确认。

## 四、签名并安装观澜

1. 保持 Wi-Fi 和 LocalDevVPN 已连接，SideStore 可以正常刷新。
2. 在 SideStore → `My Apps` 点击左上角 `＋`，在文件选择器中找到 `Guanlan-1.0.0-ios-unsigned.ipa`。
3. 等待签名、安装完成。SideStore 会使用当前 Apple 账户的开发证书和描述文件进行签名，不需要预先把 IPA 签好。
4. 在主屏幕打开“观澜 / Guanlan”，确认看到账户创建或登录页面。首次安装没有预设账户；创建自己的观澜账户并保存恢复文件。
5. 返回 SideStore，确认 SideStore 和观澜都列在 `My Apps` 中，均有有效的到期时间。再手动运行一次 `Refresh All Apps`，核对两项结果。

免费账户通常同时允许三个侧载 App，**SideStore 自身也占一个名额**；每周 App ID 额度也有限制，扩展可能另外占用 App ID。以 SideStore 当前显示和 Apple 实际返回为准，不要靠不断更换应用标识解决安装失败。[SideStore 限制说明](https://docs.sidestore.io/docs/faq)

观澜的注册名称已改为英文 `Guanlan`，中文本地化仍可显示“观澜”。如果看到 `appIdName` 中的“观澜”无效错误，重新下载修订 IPA；不要修改 Bundle ID，否则可能破坏覆盖更新与原数据关联。

## 五、配置每日自动续签

本节是本次采用的快捷指令配置，动作名称可能随系统和 SideStore 版本改变。每台设备都要独立设置，iPhone 的自动化不会替 iPad 执行。

1. 在设备的“快捷指令”App 新建快捷指令，例如“观澜续签”。
2. 添加“设置 VPN / Set VPN”动作，选中 LocalDevVPN，设为**连接**；也可使用 LocalDevVPN 提供的启用动作。不要用“切换”动作，以免已连接时反而断开。
3. 添加“等待”，设为 5 秒。这只是给隧道建立留时间，不代表 5 秒后一定就绪。
4. 搜索并添加 SideStore 的 `Refresh All Apps` 动作。若找不到，先正常打开并登录 SideStore，再重新打开快捷指令。不要用单纯“打开 SideStore”代替真正的刷新动作。
5. 手动运行快捷指令，完成首次权限授权。随后回到 SideStore 检查 SideStore 和观澜的到期时间都确实延长。
6. 打开“自动化 → 新建个人自动化 → 特定时间”，选择每天一个设备通常开机且有 Wi-Fi 的时间，调用刚才的快捷指令，并选择“立即运行”；旧系统如显示“运行前询问”，按自己的无人值守需求关闭。
7. 保留运行通知或错误通知。到点后检查实际刷新结果；再在锁屏状态做一次独立验证。首次解锁后能运行，不代表重启后未解锁或长期锁屏时一定能运行。

LocalDevVPN 的应用说明列有快捷指令启用动作。[LocalDevVPN 官方应用页](https://apps.apple.com/app/localdevvpn/id6755608044)

如果某一系统版本的后台动作失败，可改在每天通常正在使用手机的时段运行，或在到期前手动刷新；不要为了自动续签关闭设备锁屏密码。系统更新后重新检查动作是否有效。

### 到点时哪些设备必须开着？

| 条件 | 要求 |
| --- | --- |
| Mac | 正常日常续签不需要 Mac 开机，也不需要 USB 连线；重新配对或恢复失效的 SideStore 时可能再次需要。 |
| 执行续签的 iPhone / iPad | 必须开机、能够联网、连接所需 Wi-Fi 和 LocalDevVPN，且登录与配对仍有效。系统还必须允许该动作执行。 |
| 另一台移动设备 | 不需要同时开机；它按自己的自动化续签。 |
| 屏幕 | 不应把“必须一直亮屏”作为正常设计，但锁屏成功与否需要按实际系统版本验证；可能需要人工解锁。 |

初始安装后可脱离电脑的工作方式见 [SideStore FAQ](https://docs.sidestore.io/docs/faq)。每天执行只是预留失败后的重试余量，不能保证永久续签。应用有效期从最近一次**成功**签名计算，不是每周固定某一天到期。

## 六、常见错误与本次处理记录

### Apple 登录失败，错误码 45063 / -45063

本次两台设备曾遇到这一错误，调整 Anisette 配置后登录成功。它不必然表示密码错误，也不能用同一个办法解释所有登录失败。

截至核对日期，SideStore 官方排错步骤为：关闭 `On-Device Anisette`；在 `Anisette Servers` 选择 `SideStore (new)` 并关闭自动轮换；在 `Anisette Client Config` 执行 `Remote Server Sync`、保存 overrides；执行 `Reset adi.pb (keep headers)`，然后重试登录。菜单不可见或版本不同，请以 [SideStore 登录错误说明](https://docs.sidestore.io/docs/troubleshooting/common-issues#login-errors-503--22441--45063) 为准，不手工删除设备文件，也不要反复请求验证码。

### 刷新时出现通知授权错误

本次错误为 `Repository could not save notification. Source is not authorized.`。两台设备在“设置 → 通知 → SideStore”启用“允许通知”后，自身刷新成功。这是本次实测解决方法，不是对所有刷新失败的通用判断。

### 安装提示 Bundle identifier unavailable / appIdName 无效

本次旧包将中文名称用于 Apple 注册，出现 `An invalid value '观澜' was provided for the parameter 'appIdName'`。使用当前 Release 的修订 IPA 即可；它只修改注册相关名称，保持原应用标识。用户已在 iPhone、iPad 成功安装。

### 没有 Wi-Fi、VPN 或配对文件错误

确认 Wi-Fi 与 LocalDevVPN 连接，关闭并重开相关 App，再检查是否与另一 VPN 冲突。配对失效时，重新连接自己的 Mac，用 iloader 按官方流程更新该设备的配对文件。系统升级或恢复设备后可能需要重新配对。[官方连接与配对排错](https://docs.sidestore.io/docs/troubleshooting/common-issues)

### 快捷指令显示完成，但应用仍快到期

以 SideStore 中的真实到期时间为准，分别检查 SideStore 和观澜，不以快捷指令结束或弹通知作为续签证据。先在前台手动刷新；如果只有锁屏自动化失败，记录系统、SideStore 版本及错误，调整执行时段并保留人工检查。不要连续点击造成大量登录或签名请求。

## 七、超过七天打不开，如何恢复并保住数据

**先不要删除观澜，也不要重置账户。** 签名到期通常只是阻止启动，并不主动删除应用数据；删除 App 则可能一并删除仅存于本机的账户、绘图、笔记与配置。

- **SideStore 还能打开**：连接 Wi-Fi 和 LocalDevVPN，在 `My Apps` 刷新观澜；必要时导入相同标识的 IPA 覆盖安装。
- **SideStore 也打不开**：连接 Mac，用 iloader 和原 Apple 账户尝试覆盖安装 SideStore；必要时更新配对并重新完成信任。恢复 SideStore 后刷新观澜。若工具只允许卸载重装，先停下来确认备份，不能默认删除观澜。
- **签名账户或标识不一致**：不要继续尝试覆盖。确认使用原签名账户、团队及应用标识；观澜内部用户名相同并不能替代签名身份匹配。

官方对于 IPA 重装的建议同样强调保留原应用、不先删除，以便保存数据。[SideStore IPA 重装说明](https://docs.sidestore.io/docs/troubleshooting/common-issues#could-not-locate-signing-certificate-for-app--contexttargetappbundle-is-nil)

在应用仍可打开时，按[观澜使用说明](MANUAL.zh-CN.md)配置个人服务器或 WebDAV 同步，并核实绘图、笔记已同步。恢复文件用于账户密钥恢复，**不是绘图、笔记的完整备份**。新手机、不同签名团队或重装后的密钥存储能否延续不能一概保证；不要把覆盖安装当作备份的替代。

## 八、以后更新 IPA，以及停止使用

更新观澜时，先同步或备份，再下载可信的新 IPA，在 SideStore 用同一 Apple 账户和相同应用标识覆盖安装；检查原账户与绘图、笔记后再继续使用。**续签不等于更新应用代码**，`Refresh All Apps` 不会自动把仓库中的新 IPA 安装进去。

停止使用时，先保存需要的数据，再关闭续签自动化。确认不再依赖开发签名应用后，可断开并移除不用的 LocalDevVPN 配置，关闭开发者模式并按系统提示重启。若要撤销证书，先检查同一账户下其他设备和应用的影响；不要为清理一台设备而误使其他设备失效。

## 九、安装完成核对

- [ ] 两台设备分别完成信任与所需的开发者模式设置。
- [ ] SideStore 自身已成功刷新，观澜已打开到账户页面。
- [ ] 免费账户的应用名额足够，配对文件没有混用或外泄。
- [ ] 各设备独立配置自动化，手动触发后到期时间实际延长。
- [ ] 验证一次锁屏定时执行，并约定每隔几天检查到期时间。
- [ ] 已保存观澜恢复文件，并核实数据同步或备份。
- [ ] 知道过期时先恢复签名，不先删除观澜。

遇到新问题时，可在仓库反馈操作步骤、系统与工具版本、完整错误文字。截图或日志发布前请遮住 Apple 账户邮箱、设备标识、配对文件路径中的个人信息及所有验证码、令牌和密钥。
