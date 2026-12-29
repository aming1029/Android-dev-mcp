# Android Dev MCP

让 Agent 完成 Android 项目构建、安装、操作、调试和真机验收。电脑端通过 stdio 提供通用 MCP，scrcpy 使用独立窗口，手机端提供中文输入、Shizuku、Root、状态和暂停页面。

当前实现面向 Windows，Node.js 22 及以上。Android 辅助端最低 Android 8.0。MCP 接口适用于支持 stdio 与图片内容的 Agent 客户端。

当前源码提供 25 个工具，包含启动性能采样与比较、Perfetto 采集和 Debug SDK 状态读取。v0.2.0 运行包包含上述能力和局域网控制台。没有在线手机时可以先使用 `android_doctor` 检查电脑端环境并获取修复建议。包名、命令行入口和手机辅助端继续沿用 `android-dev-mcp`，方便已有配置继续使用。

## 下载发布版本

[v0.2.0](https://github.com/aming1029/Android-dev-mcp/releases/tag/v0.2.0) 提供 Windows x64 运行包、辅助 APK、示例 APK、版本清单和 SHA256 校验文件。辅助 APK 独立版本为 0.1.3，Android versionCode 为 4，协议为 3。首版 v0.1.0 保留供历史下载。

安装 Node.js 22+，解压运行包后，在解压目录执行下面的命令，生成包含实际路径的 MCP 客户端配置。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/export-mcp-config.ps1
```

运行包包含编译后的服务和生产依赖，可直接启动，无需安装 npm 依赖或编译 Android。Node.js 需要单独安装，ADB 工具和独立投屏还需准备 ADB 与 scrcpy。使用辅助 APK 局域网直连时，可侧载 APK 并在手机完成系统授权，MCP 设置 `ANDROID_MCP_AUTO_SETUP=0` 后无需 ADB。可运行 `npm.cmd run setup:scrcpy` 下载并校验官方 scrcpy，然后重新导出配置。首次通过 ADB 连接选中的设备会安装辅助 APK。Root 与 Shizuku 仍需在手机端授权。更多安装说明见运行包中的 `README-RELEASE.md`。

从源码生成发布产物时，先完成服务、辅助端和示例 APK 构建，再运行 `npm.cmd run package:release`。解压生成的 ZIP 后，可用 `npm.cmd run verify:release -- "解压后的运行目录"` 验证实际运行包。`package:release -- -Offline` 使用本机 npm 缓存。

## 从源码开始使用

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
| `android_wireless` | 辅助 APK 局域网直连、状态、截图、控件树、无障碍或高权限操作和浏览器控制台 |
| `android_lease` | 在多个工具调用之间预留设备，支持释放和到期 |
| `android_screen` | 精简控件树、截图、裁剪和图像缩放 |
| `android_observe` | 截图、控件树、实际焦点和观察标识 |
| `android_ui` | 点击、长按、滑动、有限次数滚动查找、Unicode 输入和操作前后检查 |
| `android_batch` | 单个设备锁内的连续步骤、检查点和失败证据 |
| `android_app` | 安装、启动、重启、停止、查询、卸载和清除数据 |
| `android_logs` | 有限条数 Logcat、崩溃缓冲区和保存日志 |
| `android_shell` | ADB、Shizuku、Root 和自动权限增强 |
| `android_files` | 文件上传和下载 |
| `android_build` | Gradle wrapper、APK 候选与 SHA256，支持后台执行 |
| `android_deploy` | 构建后向指定设备部署并启动 |
| `android_performance` | PSS、CPU 滚动统计、HWUI 渲染帧和卡顿计数 |
| `android_startup_profile` | 多次启动采样、冷启动与恢复启动统计、p50/p90 和原始记录 |
| `android_startup_compare` | 对齐设备与采样条件后比较两份启动报告 |
| `android_trace` | 采集限时 Perfetto 原始系统 trace，可同步启动应用 |
| `android_debug_read` | 从显式集成的 Debug SDK 读取应用状态、事件或 SDK 状态 |
| `android_test` | 多设备回归、截图区域与遮罩、失败诊断、环境恢复，支持后台执行 |
| `android_job` | 查询后台进度、取消本进程任务、重连后读取保存的结果 |
| `android_mirror` | 独立 scrcpy 投屏、手动控制和 MKV 录屏 |

`android_doctor` 返回 `hostReady`、`deviceReady` 和逐项检查结果。缺少手机会作为警告报告，不影响电脑端就绪状态。可传 `projectDir` 检查 Gradle wrapper 文件是否存在，不执行项目脚本，不安装或操作手机，也不创建手机连接凭据。ADB 查询可能按其自身行为启动电脑端 ADB 服务。

投屏启动需要在线设备。查询与停止已归本进程管理的投屏支持设备离线状态，避免断线后无法关闭录屏进程。有多个投屏时指定 `serial`。

Windows 停止投屏时优先请求窗口正常关闭，让 scrcpy 完成录屏收尾，等待超时才强制结束。返回的 `forcedStop` 指明是否使用强制终止。`exitCode` 是投屏进程的退出状态，查询该状态本身不会被视为命令执行失败。

## 辅助 APK 局域网直连

辅助 APK 0.1.3 和协议 3 加入 `android_wireless`。电脑与手机在可互通的局域网中时，可直接读取设备状态、屏幕画面和控件树，并执行点击、长按、滑动、按键与中文输入。设备装好辅助 APK 后，这条连接的运行不依赖 ADB、开发者选项或 scrcpy。可以侧载 APK，也可以使用现有 ADB 安装流程。首次安装和系统授权仍在手机上完成。

在辅助 APK 的「无线连接与权限」中开启局域网连接，再点击「复制连接配置」获得 `host`、`port` 和独立访问令牌。监听默认关闭，端口固定为 `37891`。地址优先显示 Wi-Fi IPv4，同时列出其他私有地址。电脑需使用实际可达的地址，路由器的客户端隔离会影响连接。

在 APK 中可独立开关读取、UI 控制和高权限命令。连接通过令牌认证后，每次请求直接执行，不再弹出应用确认框。手机上的总暂停开关阻止截图、控件读取和输入操作，状态查询保留用于检查暂停原因。读取关闭时，状态仅返回权限握手信息，单独获准的控制与命令仍可执行。关闭局域网会关闭监听及已连接的 TCP 客户端，重置令牌后旧令牌立即失效。正在执行的命令可能已产生影响。

| 功能 | 手机端准备 |
| --- | --- |
| 型号、系统、分辨率、亮屏、锁屏和权限状态 | 开启局域网读取权限 |
| 屏幕画面 | 点击「启动屏幕共享」，在系统授权页选择整个屏幕 |
| 控件树、普通点击、长按、滑动、返回、主页和最近任务 | 在系统设置中启用「Android Dev MCP 控制」无障碍服务 |
| 无障碍文字输入 | 聚焦可编辑框，输入会替换该框原有内容 |
| 任意 shell、更多按键、高权限输入 | 已启动并授权的 Shizuku，或已授权的 Root |

`mode=auto` 优先使用已启用的无障碍服务进行 UI 操作，否则选择已授权的 Shizuku 或 Root。命令调用仅使用 Shizuku 或 Root。执行发生错误时不会自动换通道重放操作。高权限文字输入由手机端临时切换辅助输入法，并在成功、失败或控制权限被关闭后尝试恢复原输入法。高权限控制动作同样受无线 UI 控制开关约束。

Android 的屏幕共享授权按采集会话生效。停止共享、系统撤销或进程结束后，需要重新启动共享。安全窗口可能显示为黑色。当前画面编码为 JPEG，长边最多 1440 像素，返回 `displayWidth`、`displayHeight`、`coordinateScaleX`、`coordinateScaleY` 与 `capturedAt`。点击参数采用完整屏幕像素坐标，图像坐标需分别乘以两个缩放系数。控件树坐标已经是完整屏幕坐标。

让 Agent 获取状态或启动电脑控制台时，可使用下面的参数。令牌请替换为手机复制的真实值，不要放入 Git 或共享日志。

```json
{"tool":"android_wireless","arguments":{"host":"192.168.1.213","token":"手机复制的64位十六进制令牌","action":"status"}}
```

```json
{"tool":"android_wireless","arguments":{"host":"192.168.1.213","token":"手机复制的64位十六进制令牌","action":"viewer_start","mode":"auto"}}
```

`viewer_start` 返回电脑本机浏览器地址。打开完整地址后，可以查看连续画面，用鼠标点击、长按或拖动屏幕，使用返回、主页、最近任务按钮，以及发送文字和读取控件。控制台沿用奶白色玻璃风格，只监听 `127.0.0.1`。地址片段包含独立的临时控制台凭据，手机令牌保留在 MCP 进程内。画面约每 500 毫秒请求一次，也可暂停画面刷新。暂停刷新时画面手势不可用，连接或共享失效时会清除旧画面。它适合开发操作与验收，流畅度受截图和局域网速度影响。

同一目标的 `viewer_stop` 会关闭本进程控制台，即使手机离线也可执行。MCP 正常退出时自动关闭控制台。局域网操作按 `host:port` 互斥，使用相同地址的控制台与 MCP 请求会串行执行。同一设备若同时通过不同地址或 ADB 接入，尚未自动合并互斥状态，测试时应保持一个控制来源。

```json
{"tool":"android_wireless","arguments":{"host":"192.168.1.213","token":"手机复制的64位十六进制令牌","action":"screenshot"}}
```

```json
{"tool":"android_wireless","arguments":{"host":"192.168.1.213","token":"手机复制的64位十六进制令牌","action":"tap","x":540,"y":1200}}
```

```json
{"tool":"android_wireless","arguments":{"host":"192.168.1.213","token":"手机复制的64位十六进制令牌","action":"shell","mode":"root","command":"id"}}
```

无线 TCP 当前没有 TLS，仅在可信局域网中使用，避免转发到公网。保留 APK 与 MCP 的协议版本一致。原有 `android_screen`、构建部署、文件传输、回归和 scrcpy 工具继续通过 ADB 工作，当前新增的局域网通道通过 `android_wireless` 使用。

源码可运行 `npm.cmd run verify:wireless` 验证真实 Wi-Fi 连接。脚本需要一台已连接 ADB 的手机来准备辅助端，随后通过真实 Wi-Fi 地址测试认证、截图、UI 操作和控制台。它临时调整辅助端无障碍设置并在结束时恢复原值，保留局域网开启和用户启动的屏幕共享。运行期间保持辅助 APK 在前台，并按顺序运行其他设备验证脚本。

`android_development_loop` 提示词可以提供开发闭环指引。它接收 `projectDir`、`packageName` 和可选的 `serial`。

## 启动性能与应用诊断

`android_startup_profile` 默认先强制停止应用，再运行一次预热和五次采样。它保存每次 `am start -W` 原始输出，并计算有数据字段的 p50、p90、平均值和标准差。设置 `forceStop=false` 可测恢复启动。强制停止不会清除应用数据，采样会切换前台应用。

`android_startup_compare` 比较两份成功的 JSON 报告，并验证设备序列号、应用入口、系统指纹与采样设置一致。默认只有 p50 回退超过 10% 且超过 10 毫秒才判为回退。设备温度、编译状态、缓存和后台负载仍会影响结果。

`android_trace` 最长采集 60 秒 Perfetto 原始系统 trace，可先强制停止应用并在 trace 开始后启动它。设备不支持所需的 Perfetto 后台参数时不会启动采集。报告会记录 trace 哈希和清理结果。无法下载时，手机上的 trace 会保留供后续处理。

示例

```json
{"tool":"android_startup_profile","arguments":{"serial":"bc77823f","packageName":"dev.example.app","iterations":8,"warmup":2}}
```

```json
{"tool":"android_trace","arguments":{"serial":"bc77823f","packageName":"dev.example.app","launch":true,"durationMs":15000}}
```

## Debug SDK 与回归报告

`android_debug_read` 只读取应用明确提供的数据。样例应用已集成 SDK，可返回 route、state、有限事件列表和 SDK 状态。SDK 只在 debuggable 构建中启动，通过 `run-as` 读取应用私有令牌并使用本机 ADB 转发。它不会扫描控件、文件、偏好设置或网络内容。发行构建中 SDK 拒绝启动。

回归步骤可插入 `performance`，在每个选定设备上同步采样 PSS、CPU 和 HWUI 帧计数。该步骤占用设备锁并按指定时间运行，方便把性能数据和同一轮 UI 结果放进一个多设备报告。

独立回归命令可把同一份执行结果写成私有 JSON、脱敏 HTML 和 JUnit XML

```powershell
npm.cmd run regression -- --spec examples/sample-regression.json --output artifacts/regression-reports
```

命令运行设备操作前会打印设备状态提示。JSON 留存完整错误与输入，仅用于本机。HTML、JUnit 和附件会做脱敏处理。分享前仍应检查截图中的个人信息。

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

## 可靠操作与后台任务

先调用 `android_observe` 获取当前焦点、控件树和可选截图，再将其 `observationId` 与 `guard.expectedPackage` 传给 `android_ui`。目标应用不在前台或控件树已经变化时，调用在发送输入前失败。`guard.verify` 在操作后等待指定控件出现。操作后断言失败时，先重新观察页面并判断实际结果，避免重复提交。

```json
{"tool":"android_ui","arguments":{"serial":"bc77823f","input":{"action":"tap","selector":{"text":"保存"}},"guard":{"expectedPackage":"dev.example.app","observationId":"REPLACE_WITH_OBSERVATION_ID","verify":{"text":"保存成功"},"timeoutMs":10000}}}
```

`observationId` 应替换为实际返回的 64 位十六进制值。标识包含设备、窗口焦点和完整控件树，不包含截图像素。截图和控件树按顺序采集，焦点前后相同仍不能保证中间页面完全静止。Canvas 变化、动画或外部人工输入可能超出检查范围。多个显示器焦点不明确时拒绝前台断言。`scroll_to` 的 `maxSwipes` 限制滚动次数，范围为 0 至 12。

`android_batch` 接收 `serial`、`packageName` 和 `steps`，在同一个设备锁内运行，默认检查目标应用实际窗口焦点。单独的 `android_ui` 调用需要明确传入 `guard` 才启用这些检查。

```json
{"tool":"android_build","arguments":{"projectDir":"D:/path/to/project","tasks":[":app:assembleDebug"],"background":true}}
```

```json
{"tool":"android_job","arguments":{"action":"status","jobId":"REPLACE_WITH_JOB_ID"}}
```

`android_build` 和 `android_test` 的 `background=true` 立即返回任务 ID。使用 `android_job` 的 `list`、`status` 和 `cancel` 管理任务，同一 MCP 进程最多运行 8 项。报告保存在 `artifacts/jobs/`。客户端重连后可读取已保存的进度和结果，服务重启不会恢复或重放设备操作。原进程已退出的未完成任务标记为 `interrupted`。

只有创建任务的 MCP 进程可以取消它。构建取消会终止本次启动的构建进程树并保存已有输出，Gradle 后台 daemon 可能继续存在。回归在步骤间检查取消，显式 `wait` 可中断，已经发出的设备操作等待结束或超时后完成清理。取消可能需要等待设备锁或当前命令，不保证立即返回。手机离线、进程强制退出或断电可能妨碍环境恢复，结果会在可报告时记录恢复失败。

## 手机端与权限

辅助端页面显示连接状态、Shizuku 状态、Root 状态和最近操作。暂停开关阻止后续 MCP 设备操作。已开始的操作会完成或超时。`android_setup` 仍可查询状态和打开管理页。

普通操作由 ADB 执行。`android_shell` 默认 `mode=auto`，只在命令退出码非零且输出表明权限拒绝时，依次尝试已授权的 Shizuku 和 Root。成功命令的输出即使包含“Permission denied”等日志内容，也不会重复执行。连接异常和超时会直接报告，避免在命令可能已经完成的情况下重放。普通命令失败不会无条件升级权限。非幂等命令可以指定 `mode=adb`、`shizuku` 或 `root`，避免自动重试可能重复先前已完成的部分操作。

Shizuku 需要设备上安装并启动官方管理器，然后在辅助端点击“授权 Shizuku”。辅助端使用官方 API 13.1.5 的 UserService 执行命令。Shizuku 的运行身份可能是 shell，也可能是 root，状态中的 `shizukuUid` 会返回实际 UID。

Root 需要设备已有 `su`，再点击“授权并检测 Root”，在设备权限管理器确认。确认 `id` 返回 `uid=0` 后才记录已授权。权限撤销、服务停止或设备差异会通过实际执行结果报告。

辅助服务使用 Android 本地 Unix socket `android_dev_mcp_helper`，通过 ADB 的动态本机端口转发连接，手机端无需网络权限。每台设备使用独立的随机凭据。配置凭据的服务入口受 Android 的 `DUMP` 权限保护。MCP 不向局域网开放监听端口。

中文输入临时启用并切换辅助输入法，完成或异常后恢复原输入法。请先聚焦编辑框。界面密码框、应用自行处理输入、定制 ROM 或安全页面可能限制自动化。

等待控件仅在目标节点尚未出现时重试。手机暂停、设备断线、无效控件树或 selector 歧义会立即报告，不会持续重试直至等待超时。操作审计写入失败会在 stderr 提示，同时保留实际设备操作的结果或原始错误。

辅助端 Root／Shizuku 命令分别保留最多 32 KiB 的 stdout 和 stderr，避免大输出超过 Binder 事务容量。输出达到上限时 `truncated=true`。大量日志或文件内容应使用 Logcat 保存或文件下载。

辅助端将高权限命令放在独立的两个工作槽位中，连接线程池与队列也有容量上限。命令响应超时会明确提示执行结果未知，调用方不能据此自动重试。状态返回 `activeCommands`、`activeConnections` 和 `queuedConnections`。这些措施已有 JVM 并发测试，但此前真机服务偶发无响应的原始诱因仍未确认。辅助端页面在前台时保持屏幕亮起，离开页面后恢复系统原有行为。

## 回归与证据

`examples/sample-app` 是独立的计数器和中文输入测试应用，包名为 `dev.androidmcp.sample`。它使用 Gradle 6.5、Android Gradle Plugin 4.0.1、SDK 30 和 build-tools 29.0.2，便于复用本机已存在的工具链。新项目可以使用自己的 Gradle 和 JDK。

`examples/sample-regression.json` 包含停止、启动、前台断言、点击计数、中文输入和截图步骤。回归支持 `tap`、`long_press`、`swipe`、`scroll_to`、`key`、`text`、`wait_for`、`assert`、`launch`、`stop`、`install`、`wait`、`screenshot`、`assert_image` 和 `assert_foreground`。

指定 `serials` 可测试多台设备，`parallel` 为 1 至 4。同一设备上的一整条回归持有互斥锁，不同设备可并行执行。没有 `serials` 时使用已选择的单台设备。相对 APK 与基线图片路径相对 spec 文件目录解析。回归默认 `guardForeground=true`，检查真实窗口焦点，后台仍 resumed 的 Activity 不满足断言。需要跨应用场景时可明确关闭此检查，并自行安排断言。

每次回归生成独立 session ID。第一次失败后分别采集截图、UI 树、焦点、有限崩溃缓冲区和目标进程退出历史，一项采集失败不阻断其他证据。报告记录错误分类和每项可用性，其他设备继续运行。历史崩溃和退出条目标记为 `attribution=unconfirmed`，需要结合时间与进程进一步判断。

截图断言要求基线与实际图像尺寸一致。每个像素任意 RGB 通道相差超过 16 计为不同，`tolerance` 是允许不同像素的比例，默认 0.01。状态栏时间、动态内容和动画会影响比较。基线由调用方提供。

`assert_image` 的 `region` 指定比较矩形，`ignoreRegions` 排除最多 50 个动态区域，矩形均使用原始截图坐标。被忽略像素不计入比较分母。结果附带差异 PNG，失败步骤也保留 `comparison.diffPath`。区域越界、尺寸不同或没有剩余像素时明确报错。

回归顶层 `environment` 可指定 `fontScale`、`rotation` 和 `screenOffTimeoutMs`。执行前读取原设置，结束、失败或取消后按逆序恢复，原来缺省的设置通过删除恢复。字体和旋转可能触发 Activity 重建，需要在步骤中考虑状态重置。

```json
{"tool":"android_test","arguments":{"background":true,"spec":{"packageName":"dev.example.app","serials":["bc77823f"],"environment":{"fontScale":1.2,"rotation":0,"screenOffTimeoutMs":600000},"steps":[{"action":"launch"},{"action":"assert_foreground"},{"action":"assert_image","baselinePath":"D:/baselines/home.png","ignoreRegions":[{"left":0,"top":0,"width":1080,"height":120}]}]}}}
```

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
npm.cmd run verify:workflow
npm.cmd run verify:mirror
$env:ANDROID_MCP_SMOKE_MIRROR = '1'
npm.cmd run smoke
```

smoke 会在选中的设备安装或更新辅助端、打开页面、测试中文输入并检查原输入法恢复、截图、采样和回归。可选投屏测试会打开并关闭 scrcpy。输出在 `artifacts/smoke-report.json`。其他证据保存在 `artifacts/`，设备连接凭据和锁保存在 `.state/`。这些目录与签名密钥均在忽略列表中。

`verify:host` 完成电脑端类型检查、测试、服务端和 APK 构建、依赖审计、可执行文件检查，并通过编译后的真实 MCP 调用环境诊断和构建示例项目。它关闭启动自动安装，仅列举设备，不安装或操作手机。辅助 APK 和示例 Gradle 构建均使用本机缓存离线执行，首次运行应先完成 `setup`。npm 审计仍需要网络。结果保存在 `artifacts/host-verification.json`。

本机实际验证范围与尚需真机的项目记录在 `VERIFICATION.md`，旧版协议的 smoke 记录不能替代当前协议真机验收。

`verify:development` 使用独立示例应用完成离线 Gradle 构建、安装、点击、中文输入和回归，验证失败截图与日志，以及手机端暂停和未授权的高权限调用。它会安装测试应用 `dev.androidmcp.sample`，证据保存在 `artifacts/development-verification.json`。离线构建要求 Gradle 和旧版插件依赖已缓存，首次在其他电脑运行可以去掉脚本中的 `--offline`。

`verify:workflow` 验证后台构建、观察标识、前台拒绝、过期页面拒绝、批量操作、失败诊断、取消与设置恢复、遮罩截图和任务结果持久化。它操作示例应用，并临时调整休眠时间后恢复，证据在 `artifacts/workflow-verification.json`。`verify:mirror` 验证真实 scrcpy 窗口与完整收尾的 MKV。真机脚本应顺序运行，期间保持设备输入独占。

后续功能与硬件验证缺口见 `ROADMAP.md`。Root 已在 K70 实际执行，Shizuku 授权后执行和多台实体设备同时回归仍待补验。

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
