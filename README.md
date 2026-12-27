# Android Dev MCP

让 Agent 完成 Android 项目构建、安装、操作、调试和真机验收。电脑端通过 stdio 提供通用 MCP，scrcpy 使用独立窗口，手机端提供中文输入、Shizuku、Root、状态和暂停页面。

当前实现面向 Windows，Node.js 22 及以上。Android 辅助端最低 Android 8.0。MCP 接口适用于支持 stdio 与图片内容的 Agent 客户端。

目前提供 17 个工具。没有在线手机时可以先使用 `android_doctor` 检查电脑端环境并获取修复建议。

## 开始使用

本机项目位于 `D:\project\android-dev-mcp`，ADB 位于 `D:\SDK\platform-tools\adb.exe`。源码包含已锁定依赖的 `package-lock.json`。

```powershell
Set-Location D:\project\android-dev-mcp
npm.cmd run setup
npm.cmd test
```

安装脚本会安装 Node 依赖、编译 MCP、构建辅助 APK、下载官方 scrcpy 并校验 SHA256。辅助 APK 的构建需要 Android SDK platform、build-tools 和 JDK 11 及以上。本机使用 `D:\SDK` 与 `D:\SDK\java-11`，可通过 `ANDROID_HOME` 和 `JAVA_HOME` 指定位置。MCP 使用的 SDK、JDK 应符合目标项目的要求，现代 Gradle 项目通常需要比本机辅助端构建更高版本的 JDK。

辅助 APK 的依赖版本及 SHA256 固定在 `android/dependencies.lock.json`。构建会先校验缓存，仅在缺失时下载，并在校验成功后发布到缓存。哈希不匹配会保留原有缓存并明确报错。缓存齐全后可运行 `npm.cmd run build:helper:offline`，不访问依赖仓库。首次准备依赖使用普通 `build:helper` 或 `setup`。

把 `examples/codex.toml` 的配置合入 Codex，或把 `examples/mcp.json` 的对应条目合入其他客户端配置。路径按实际位置修改。长时间构建应设置客户端工具超时，例如示例 Codex 配置中的 1200 秒。本项目没有自动改写已有 Agent 配置。

MCP 启动后，若只有一台在线设备，会自动安装或更新辅助 APK 并建立连接。设置 `ANDROID_MCP_SERIAL` 可以指定启动设备。多台设备在线且未指定目标时，等待工具调用指定 `serial`。所有设备操作都针对明确选中的设备。

指定无线 `host:port` 设备地址时，目标缺失或离线会尝试针对该地址重连，随后重新检查设备状态。USB 设备和未授权设备会直接报告状态，不自动重启 ADB 服务。辅助端每次连接都校验协议与权限字段，协议不兼容立即报错并清理端口转发。

第一次安装会打开辅助端页面。更新通过 `adb install -r` 保留应用数据，签名不匹配时报告失败。构建目录中的 `development.keystore` 是本机开发签名，应保留以便继续覆盖安装。已安装版本高于当前 MCP 时报告不兼容。

辅助服务无响应时，可以显式调用 `android_setup` 并设置 `restartHelper=true`。该操作只停止并重启辅助应用，保留数据、手机端授权和暂停设置。重启仍需通过设备互斥和 lease 所有权检查，普通连接失败不会自动重启应用。

你可以对 Agent 说

> 用 Android MCP 构建这个项目，安装到我的 K70，打开应用，逐个测试页面，检查布局和崩溃日志，修复代码后重新验证。打开 scrcpy 让我看到操作过程。

## 工具

| 工具 | 能力 |
| --- | --- |
| `android_doctor` | 检查 Node、ADB、scrcpy、辅助 APK、设备可见性与可选的 Gradle wrapper |
| `android_devices` | 在线、未授权、离线设备列表 |
| `android_setup` | 指定设备首次安装、升级、启动辅助端和显示授权页 |
| `android_status` | 型号、系统、屏幕、前台应用和辅助端权限 |
| `android_connect` | 无线配对、连接、mDNS 发现、USB/TCP 模式、端口转发 |
| `android_lease` | 在多个工具调用之间预留设备，支持释放和到期 |
| `android_screen` | 精简控件树、截图、裁剪和图像缩放 |
| `android_ui` | 点击、长按、滑动、按键、Unicode 输入和控件断言 |
| `android_app` | 安装、启动、重启、停止、查询、卸载和清除数据 |
| `android_logs` | 有限条数 Logcat、崩溃缓冲区和保存日志 |
| `android_shell` | ADB、Shizuku、Root 和自动权限增强 |
| `android_files` | 文件上传和下载 |
| `android_build` | 调用项目 Gradle wrapper 并列出 APK 候选 |
| `android_deploy` | 构建后向指定设备部署并启动 |
| `android_performance` | PSS、CPU 滚动统计、HWUI 渲染帧和卡顿计数 |
| `android_test` | JSON 多设备回归、控件和截图断言、失败证据 |
| `android_mirror` | 独立 scrcpy 投屏、手动控制和 MKV 录屏 |

`android_doctor` 返回 `hostReady`、`deviceReady` 和逐项检查结果。缺少手机会作为警告报告，不影响电脑端就绪状态。可传 `projectDir` 检查 Gradle wrapper 文件是否存在，不执行项目脚本，不安装或操作手机，也不创建手机连接凭据。ADB 查询可能按其自身行为启动电脑端 ADB 服务。

投屏启动需要在线设备。查询与停止已归本进程管理的投屏支持设备离线状态，避免断线后无法关闭录屏进程。有多个投屏时指定 `serial`。

Windows 停止投屏时优先请求窗口正常关闭，让 scrcpy 完成录屏收尾，等待超时才强制结束。返回的 `forcedStop` 指明是否使用强制终止。`exitCode` 是投屏进程的退出状态，查询该状态本身不会被视为命令执行失败。

`android_development_loop` 提示词可以提供开发闭环指引。它接收 `projectDir`、`packageName` 和可选的 `serial`。

示例工具参数

```json
{"tool":"android_doctor","arguments":{"projectDir":"D:/path/to/project"}}
```

```json
{"tool":"android_setup","arguments":{"serial":"bc77823f","restartHelper":true,"showApp":true}}
```

```json
{"tool":"android_mirror","arguments":{"serial":"bc77823f","action":"start","record":true}}
```

```json
{"tool":"android_ui","arguments":{"serial":"bc77823f","input":{"action":"tap","selector":{"text":"保存"}}}}
```

```json
{"tool":"android_deploy","arguments":{"projectDir":"D:/path/to/project","tasks":[":app:assembleDebug"],"serials":["bc77823f"],"packageName":"dev.example.app"}}
```

```json
{"tool":"android_test","arguments":{"specPath":"D:/project/android-dev-mcp/examples/sample-regression.json"}}
```

构建产物超过一个时需要指定 `apkPath`，避免选择错误的 variant。显式 `apkPath` 相对 `projectDir` 解析。构建日志完整保存在 artifacts，工具只返回末尾部分。

## 手机端与权限

辅助端页面显示连接状态、Shizuku 状态、Root 状态和最近操作。暂停开关阻止后续 MCP 设备操作。已开始的操作会完成或超时。`android_setup` 仍可查询状态和打开管理页。

普通操作由 ADB 执行。`android_shell` 默认 `mode=auto`，只在命令退出码非零且输出表明权限拒绝时，依次尝试已授权的 Shizuku 和 Root。成功命令的输出即使包含“Permission denied”等日志内容，也不会重复执行。连接异常和超时会直接报告，避免在命令可能已经完成的情况下重放。普通命令失败不会无条件升级权限。非幂等命令可以指定 `mode=adb`、`shizuku` 或 `root`，避免自动重试可能重复先前已完成的部分操作。

Shizuku 需要设备上安装并启动官方管理器，然后在辅助端点击“授权 Shizuku”。辅助端使用官方 API 13.1.5 的 UserService 执行命令。Shizuku 的运行身份可能是 shell，也可能是 root，状态中的 `shizukuUid` 会返回实际 UID。

Root 需要设备已有 `su`，再点击“授权并检测 Root”，在设备权限管理器确认。确认 `id` 返回 `uid=0` 后才记录已授权。权限撤销、服务停止或设备差异会通过实际执行结果报告。

辅助服务使用 Android 本地 Unix socket `android_dev_mcp_helper`，通过 ADB 的动态本机端口转发连接，手机端无需网络权限。每台设备使用独立的随机凭据。配置凭据的服务入口受 Android 的 `DUMP` 权限保护。MCP 不向局域网开放监听端口。

中文输入临时启用并切换辅助输入法，完成或异常后恢复原输入法。请先聚焦编辑框。界面密码框、应用自行处理输入、定制 ROM 或安全页面可能限制自动化。

等待控件仅在目标节点尚未出现时重试。手机暂停、设备断线、无效控件树或 selector 歧义会立即报告，不会持续重试直至等待超时。操作审计写入失败会在 stderr 提示，同时保留实际设备操作的结果或原始错误。

辅助端 Root／Shizuku 命令分别保留最多 32 KiB 的 stdout 和 stderr，避免大输出超过 Binder 事务容量。输出达到上限时 `truncated=true`。大量日志或文件内容应使用 Logcat 保存或文件下载。

## 回归与证据

`examples/sample-app` 是独立的计数器和中文输入测试应用，包名为 `dev.androidmcp.sample`。它使用 Gradle 6.5、Android Gradle Plugin 4.0.1、SDK 30 和 build-tools 29.0.2，便于复用本机已存在的工具链。新项目可以使用自己的 Gradle 和 JDK。

`examples/sample-regression.json` 包含停止、启动、前台断言、点击计数、中文输入和截图步骤。回归支持 `tap`、`long_press`、`swipe`、`key`、`text`、`wait_for`、`assert`、`launch`、`stop`、`install`、`wait`、`screenshot`、`assert_image` 和 `assert_foreground`。

指定 `serials` 可测试多台设备，`parallel` 为 1 至 4。同一设备上的一整条回归持有互斥锁，不同设备可并行执行。没有 `serials` 时使用已选择的单台设备。相对 APK 与基线图片路径相对 spec 文件目录解析。第一次失败会保存截图和崩溃日志，其他设备继续运行。

截图断言要求基线与实际图像尺寸一致。每个像素任意 RGB 通道相差超过 16 计为不同，`tolerance` 是允许不同像素的比例，默认 0.01。状态栏时间、动态内容和动画会影响比较。基线由调用方提供。

原始截图保持完整分辨率，返回 Agent 的图片默认缩放至不超过 720 像素宽。`coordinateScale` 和 `crop` 指明图片坐标如何映射到设备坐标。控件 bounds 始终采用设备坐标。

性能数据保留不支持项目的 null 值。CPU 来自 Android 的 cpuinfo 滚动区间，可能覆盖采样开始之前的时间。HWUI 的渲染和卡顿计数不覆盖所有游戏或 Vulkan 界面。当前没有通用实时 FPS 测量，`fps` 返回 null。

```powershell
npm.cmd run check
npm.cmd test
npm.cmd run build
npm.cmd run build:helper
npm.cmd run build:helper:offline
npm.cmd run verify:host
npm.cmd run smoke
npm.cmd run verify:development
$env:ANDROID_MCP_SMOKE_MIRROR = '1'
npm.cmd run smoke
```

smoke 会在选中的设备安装或更新辅助端、打开页面、测试中文输入并检查原输入法恢复、截图、采样和回归。可选投屏测试会打开并关闭 scrcpy。输出在 `artifacts/smoke-report.json`。其他证据保存在 `artifacts/`，设备连接凭据和锁保存在 `.state/`。这些目录与签名密钥均在忽略列表中。

`verify:host` 完成电脑端类型检查、测试、服务端和 APK 构建、依赖审计、可执行文件检查，并通过编译后的真实 MCP 调用环境诊断和构建示例项目。它关闭启动自动安装，仅列举设备，不安装或操作手机。辅助 APK 和示例 Gradle 构建均使用本机缓存离线执行，首次运行应先完成 `setup`。npm 审计仍需要网络。结果保存在 `artifacts/host-verification.json`。

本机实际验证范围与尚需真机的项目记录在 `VERIFICATION.md`，旧版协议的 smoke 记录不能替代当前协议真机验收。

`verify:development` 使用独立示例应用完成离线 Gradle 构建、安装、点击、中文输入和回归，验证失败截图与日志，以及手机端暂停和未授权的高权限调用。它会安装测试应用 `dev.androidmcp.sample`，证据保存在 `artifacts/development-verification.json`。离线构建要求 Gradle 和旧版插件依赖已缓存，首次在其他电脑运行可以去掉脚本中的 `--offline`。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| `ANDROID_MCP_ADB` | adb 可执行文件绝对路径 |
| `ANDROID_MCP_SCRCPY` | scrcpy 可执行文件绝对路径 |
| `ANDROID_MCP_SERIAL` | 默认设备序列号 |
| `ANDROID_MCP_HELPER_APK` | 辅助 APK 路径 |
| `ANDROID_MCP_STATE_DIR` | 多个 MCP 进程共享的凭据和锁目录 |
| `ANDROID_MCP_ARTIFACTS_DIR` | 截图、日志、录屏与回归报告目录 |
| `ANDROID_MCP_AUTO_SETUP=0` | 关闭启动时自动安装，工具调用仍会按需建立连接 |

多个 Agent 必须共享同一个 state 目录才能共享设备锁。一次工具调用自动持有互斥锁，多次调用间需要 `android_lease` 预留。lease 默认 300 秒，最多 3600 秒，进程退出后失效。scrcpy 窗口的人工输入不会加入 MCP 的锁调度，自动化测试时应避免同时手动操作。

客户端关闭 MCP 标准输入时，服务端会清理本进程持有的 ADB 转发与投屏。直接强制结束服务端进程或系统断电无法保证运行退出清理。

手机离线时可以用明确的 `serial` 查询或释放 lease，也可以使用已配置的 `ANDROID_MCP_SERIAL`。申请新的 lease 仍需确认设备在线。已有 lease 的所有权检查保持生效，其他 MCP 会话不能释放你的设备预留。

连接无线 ADB 前在设备开发者选项启用无线调试。先用配对地址和配对码调用 `pair`，再用连接地址调用 `connect`，两者端口可能不同。MCP 不改变本机代理模式或全局 ADB 配置。

Windows 构建任务支持常规 Gradle task 与 `-Pkey=value` 参数，拒绝 Shell 元字符。当前使用 legacy `uiautomator dump` 读取控件树。WebView、Canvas、游戏、自绘 UI 或安全窗口可能需要 Agent 结合截图和坐标操作。
