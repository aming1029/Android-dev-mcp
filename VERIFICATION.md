# 验证记录

验证记录覆盖 2026 年 12 月 27 日至 29 日，项目目录为 `D:/project/android-dev-mcp`。各项完成时间以对应 JSON 报告中的 `at` 为准，该字段采用 UTC。

按照用户先完成其他代码的要求，先进行了电脑端修复和验收。随后诊断发现原 K70 `bc77823f` 重新上线，因此继续在这台设备进行已授权的开发验证。新版辅助端已安装并握手成功。电脑端验收进程始终关闭启动自动安装，现有 Agent 的全局 MCP 配置没有改动。

## 当前结果

以下 v0.1.0 发布数据保留为历史记录。最新源码主机验收结果见下方“最新源码主机验收”。本轮主机检查没有安装或操作手机。

仓库最终名称按用户确认保留为 `aming1029/Android-dev-mcp`，已按用户要求公开，尚未选择许可证。源码上传不含签名密钥、设备凭据、截图、日志或编译产物。首版 GitHub Release 单独分发运行包、辅助 APK 和示例 APK。

## v0.2.0 发布准备验收

2026-12-29 重新执行 `npm.cmd run verify:host`，11 项检查全部通过。该轮覆盖类型检查、80 项自动化测试、MCP 编译、辅助 APK 离线构建、依赖审计、辅助 APK 校验值、ADB 与 scrcpy 可执行文件、25 个工具的编译后 MCP 协议、主机诊断和示例项目离线构建。结构化报告位于 `artifacts/host-verification.json`。此次发布阶段没有安装或操作手机，真机证据沿用下方 2026-12-28 的独立记录。

本版 MCP 为 0.2.0，辅助 APK 为 0.1.3、versionCode 4、协议 3。Android 安装版本号与通信协议号已拆分，测试覆盖旧版安装触发升级以及拒绝更新的已安装版本。辅助 APK 与示例 APK 均通过 SDK apksigner 检查。下载 v0.1.0 公开辅助 APK 后对比证书，新旧 APK 的 SHA256 证书指纹一致，保留已有签名私钥。

发布流程使用 `package:release` 组装运行包，然后在独立目录实际解压 ZIP 并执行 `verify:release`。该脚本检查版本和 APK 哈希、私有状态与密钥排除、原生图像依赖、MCP 版本与 25 个工具、辅助 APK 路径和配置导出。上传后还需将公开附件下载到独立目录，逐项核对 SHA256SUMS、Release 标签和来源提交。证据保存在本机 artifacts，不上传设备日志或凭据。

## v0.1.0 发布验收

发布阶段重新执行类型检查、58 项自动测试与服务构建，全部通过。使用 SDK apksigner 验证辅助 APK 和示例 APK，均通过签名检查。辅助 APK 继续使用既有 0.1.1 版本与签名，未重新生成私钥。

运行包通过明确文件列表组装，仅安装锁定的生产依赖，并关闭 npm 生命周期脚本。实际解压 ZIP 后执行 `verify:release`，6 项检查覆盖版本与辅助 APK SHA256、私有状态和密钥排除、生产依赖解析与 sharp 原生图像编解码、编译后 MCP 握手及 20 个工具、辅助 APK 实际路径和配置导出。最终上传包还需核对清单中的来源提交与 Release 标签，以及匿名下载附件的 SHA256。发布检查不重复操作手机。

## 最新源码主机验收

2026-12-27 最新源码执行主机验收，11 项检查全部通过，75 项自动测试通过。该轮检查不包含在线设备、真实 Shizuku 授权或多台实体设备验收。结构化结果为 artifacts/host-verification.json。

## 此前电脑端与真机验证记录

以下内容记录首版发布及前序开发阶段的主机和真机证据，不代表本轮设备在线或重新执行。真机当时在线并完成相关项目，具体时间和原始报告见各条记录。

`npm.cmd run verify:host` 已实际运行成功，11 项检查全部通过。结构化报告位于 `artifacts/host-verification.json`，日志文件路径保存在报告各项结果中。

| 检查 | 结果与证据 |
| --- | --- |
| 类型检查 | `src`、`scripts`、`tests` 全部通过，日志为 `artifacts/host-typecheck.log` |
| 自动测试 | 首版 58 项通过，0 失败，0 跳过，日志为 `artifacts/host-tests.log` |
| 服务端构建 | `dist/server.js` 已重新生成 |
| 辅助 APK 构建 | 使用经过 SHA256 校验的缓存离线构建，Java 编译、D8、打包、对齐、签名与 apksigner 验证成功 |
| 依赖审计 | `npm audit --audit-level=high` 成功，实际输出为 `found 0 vulnerabilities` |
| APK 文件检查 | 文件存在，记录了大小与 SHA256 |
| ADB 检查 | 本机 ADB 可执行文件版本命令成功 |
| scrcpy 检查 | 已安装的 scrcpy 版本命令成功 |
| 编译后 MCP 协议 | 实际 stdio 客户端成功握手，列出 20 个工具，读取开发提示词，拒绝无效参数，支持离线停止投屏和释放设备预留 |
| MCP 环境诊断 | 实际调用 `android_doctor` 检查电脑工具、APK、设备和示例项目 wrapper，不执行项目脚本 |
| MCP 构建示例 | 实际调用 `android_build`，使用本机缓存离线构建计数器示例，生成单一 APK |

当前辅助 APK 位于 `android/build/android-dev-helper.apk`，版本为 `0.1.1`，versionCode 为 2，协议版本为 2，最低 API 为 26，target API 为 30。APK SHA256 如下。

```text
3f205ad0aca521622015a906b202f9f24a4efccb5ead1fffe4d7aec45a21a213
```

示例产物位于 `examples/sample-app/app/build/outputs/apk/debug/app-debug.apk`。示例使用本机已有的 Gradle 6.5、AGP 4.0.1、SDK 30 和 build-tools 29.0.2。实际业务项目沿用自己的 Gradle wrapper 和 JDK。辅助端目前使用较旧 target API，尚未进行新版 target API 的适配与分发商店验证。

## 测试覆盖

- 设备列表解析、单设备选择、多设备歧义、未授权与离线状态。
- 仅针对明确无线地址重连，保持 USB 和未授权设备的错误处理，不重启 ADB 服务。
- Android shell 参数转义。
- UI 层级解析、精确 selector、歧义拒绝和 bounds。
- 内存与渲染计数解析，缺失数据保留 null。
- RPC 认证失败、连接关闭、首次仅安装选中的设备，以及安装复用。
- 缓存和新连接的协议版本、权限布尔字段校验，协议失败立即结束并清理转发。
- PNG 像素比较与尺寸不匹配。
- 二进制进程输出、非零退出、超时、输出上限与后台子进程继承管道。
- 设备互斥、异常后释放、跨会话 lease。
- 源码和编译后服务的 MCP stdio、参数校验和开发提示词。
- 投屏进程的参数、日志、重复启动、启动失败、离线停止、多投屏选择与退出清理。此项使用真实子进程作为测试替身，不包含实际视频或编码验证。
- ADB、Shizuku、Root 权限自动选择和未授权拒绝。此项模拟权限及命令结果。
- 多设备并行上限、单设备失败隔离、失败截图与日志，以及重复 serial 拒绝。此项使用模拟设备。
- 成功命令包含权限错误字样时不重复执行，连接异常和超时不重放可能已完成的命令。
- 中文输入失败后恢复原输入法，不关闭用户原本已启用的辅助输入法。
- 控件尚未出现时继续等待，手机暂停时立即停止等待，审计目录异常不覆盖操作结果。
- 环境诊断在没有手机时仍可用，收集独立失败并提供修复建议，不安装应用或创建手机凭据。
- Windows PowerShell 的依赖缓存、离线缺失输入、损坏缓存拒绝，以及本机 HTTP 下载的校验和发布。
- 真实 MCP 客户端关闭标准输入后，服务端在退出前撤销自身的 ADB forward。该测试保留真实 MCP、Helper RPC、本地 socket 与设备锁，只替换外部 ADB 调用。
- 显式重启辅助端只针对选定设备，复用已安装 APK，普通握手失败不自动停止应用。
- 实际窗口焦点与后台 resumed 区分，未知或多显示器歧义焦点拒绝，观察标识对设备、焦点和控件变化敏感。
- 点击前再次检查焦点、有限滚动查找、操作后控件断言及过期观察拒绝。
- 后台任务进度、重连读取、取消 owned 进程、取消与完成竞态、终态写盘失败后的错误报告与恢复。
- 失败证据逐项采集，一项不可用不阻断其余证据，历史崩溃保持未归因。
- 截图区域、动态区域遮罩、有效比较分母、差异图、越界拒绝及失败报告中的差异图路径。
- 场景设置成功后恢复、执行失败后恢复、部分配置失败后恢复，以及等待设备锁期间取消不再修改设置。
- 在真实 JVM 中验证命令槽位饱和拒绝、不可中断工作超时后继续占用槽位，以及释放后恢复执行。本机未跳过此测试。

## 本轮完成的可靠性修复

无线重连只处理调用方明确指定或配置的 `host:port`，重新读取设备状态确认结果。缓存的辅助端连接会再次校验协议及权限字段。握手不兼容时停止重试并撤销本进程持有的 ADB forward。会修改设备状态的 RPC 不会自动重放。

Root 与 Shizuku 命令的 stdout 和 stderr 各保留最多 32 KiB，降低通过 Binder 返回大段 JSON 的容量风险，达到上限时返回 `truncated=true`。

手机离线时仍可查询和停止本 MCP 持有的投屏。投屏停止和服务退出仅处理自身启动的进程。锁文件所有者元数据采用临时文件加重命名发布，避免其他会话读到部分内容。

Windows 投屏停止会优先请求本进程启动的窗口正常关闭，等待录屏收尾，超时才强制结束。状态中的 `forcedStop` 指明是否使用强制终止。scrcpy 路径失效会作为工具错误报告，MCP 不再因未处理的进程错误退出。

辅助端依赖锁定在 `android/dependencies.lock.json`。缓存文件逐次核对 SHA256，缺失依赖下载到独立临时文件，校验通过后才发布到缓存。`build:helper:offline` 不查询远程校验值，普通构建也不再对有效缓存重复联网。依赖锁中的哈希来自开发时取得的固定版本文件，Shizuku AAR 在此前已核对 Maven 校验值。

发现并修复 MCP 客户端关闭标准输入时未触发清理的问题，投屏与转发清理并行执行。此前已确认由本项目留下、且没有活动 MCP 进程持有的 6 条专用辅助 socket 转发已按具体端口清理，没有执行全局 `--remove-all`。

真机曾出现一次辅助服务仍在运行、但 RPC 响应超时的情况，具体诱因尚未确定。新增 `android_setup` 的显式 `restartHelper=true` 恢复入口，实际重启后服务恢复，Root 授权和暂停设置保留，记录在 `artifacts/helper-recovery.json`。普通工具不会自动重放未确认结果的命令，也不会因超时自动停止辅助端。

## 既有真机证据

此前已在 K70 安装辅助端和示例应用。旧协议通过的 smoke 记录已保存在 `artifacts/history/20261227-155640/smoke-report.json`，其中包含首次安装、中文输入、恢复原输入法、截图、UI 树、日志、性能采样和辅助端页面回归，时间为当日 14 时 26 分，北京时间。

切换至本地 Unix socket 和协议 2 后，旧开发验证记录了示例的构建、安装和启动成功。严格计数回归在断言“计数 1”时失败，截图显示“计数 4”和额外输入。该记录已保存在 `artifacts/history/20261227-155640/development-verification.json`，断言没有被放宽。崩溃缓冲区包含其他进程的历史信息，不代表示例或辅助端发生崩溃。

最新 `artifacts/smoke-report.json` 已整体通过。辅助端安装、启动、有限滚动查找、中文输入精确断言、恢复原输入法、截图、日志、性能采样，以及最后的页面标题和前台断言均成功。本轮发现增长的操作记录会把输入框挤出可见区域，已将输入框移到记录上方，并让辅助页面在前台保持亮屏。更早的前台切换失败记录保存在 `artifacts/history/before-github-*/`，原有断言没有放宽。

`artifacts/development-verification.json` 的 17 项检查已在本轮重新运行并全部通过。真实示例回归严格验证计数 0 到 1、中文输入和截图，随后验证性能采样、预期失败时的截图与日志、Root 实际执行、Shizuku 未授权拒绝、手机端暂停后阻止操作，以及恢复后继续执行。

`artifacts/workflow-verification.json` 的 12 项真机检查全部通过，覆盖如下范围。

| 检查 | 验收结果 |
| --- | --- |
| 后台构建与 APK 哈希 | 立即返回任务 ID，后台构建完成，产物包含 SHA256 |
| 页面观察 | 返回截图、实际焦点、稳定焦点标记和观察标识 |
| 错误前台拒绝 | 未向错误的目标应用发送输入，计数保持不变 |
| 点击与后置条件 | 携带观察标识点击后精确断言计数 1 |
| 过期观察拒绝 | 复用旧观察标识被拒绝，计数保持 1 |
| 批量检查点 | 单个设备锁内完成焦点、点击和计数 2 断言 |
| 失败证据 | 预期断言失败后返回分类、证据与诊断文件，历史日志保持未归因 |
| 后台回归取消 | 字体和旋转场景进入等待后取消，未执行后续点击 |
| 取消后恢复 | 字体、自动旋转和旋转角度恢复原值，示例保持重建后的计数 0 |
| 截图遮罩 | 排除状态栏后按零比例容差比较，生成差异图 |
| 健康字段与 Root | 健康字段存在，已授权 Root 实际返回 uid=0 |
| 重连读取任务 | 客户端与服务重启后保存的任务结果仍可读取 |

字体或旋转设置可导致 Activity 重建。首次新增验证脚本误将先前计数 2 作为恢复后的预期，已改为显式停止再启动示例，并验证取消后的计数 0。生产回归没有改写断言或自动重放。

`artifacts/mirror-verification.json` 已多次通过真实投屏与录屏验收。最新录屏路径、文件大小和日志保存在该报告中。验收要求 EBML 文件头正确、文件大小大于 10000 字节、日志包含 `Recording complete`，并且停止时 `forcedStop=false`。此前无设备的失败报告保存在历史目录中。

`artifacts/noninteractive-verification.json` 的 6 项检查全部通过。手机端已授权 Root，实际 `id` 返回 `uid=0(root)`；普通 ADB 的同一命令返回 shell 身份。Shizuku 当前未运行且未授权，调用被拒绝。辅助端进程的 Logcat 和性能采样也通过。测试没有自动授权 Root 或 Shizuku。

## 尚需真机验证

| 项目 | 当前边界 |
| --- | --- |
| Shizuku | 代码、未授权拒绝及模拟权限选择已验证，实际授权后的 UserService 执行尚未验证 |
| 多台实体设备 | 并发与失败隔离已用模拟设备验证，尚未同时接入多台真机 |
| 辅助服务长期稳定性 | 有命令线程隔离、容量上限、超时和健康字段，原始偶发无响应诱因尚未确认 |

性能接口还提供启动耗时统计与 Perfetto 原始 trace。通用实时 FPS 尚未实现，`fps` 明确返回 null。Perfetto trace 事件的解析和实际设备兼容性仍需验证。

## 文件入口

| 文件或目录 | 作用 |
| --- | --- |
| `src/server.ts` | MCP 注册、24 个工具、开发提示词与退出清理 |
| `src/doctor.ts` | 不操作设备的电脑端诊断与项目 wrapper 检查 |
| `src/adb.ts`、`src/helper.ts` | 设备连接、辅助 APK 安装与认证通道 |
| `src/android.ts`、`src/privilege.ts` | UI、截图、中文输入、应用操作、日志、采样与权限选择 |
| `src/locks.ts`、`src/mirror.ts` | 跨进程设备协调和独立投屏进程管理 |
| `src/build.ts`、`src/regression.ts` | 项目构建、APK 发现与回归执行 |
| `src/observation.ts`、`src/diagnostics.ts` | 焦点检查、观察标识与独立失败证据 |
| `src/jobs.ts`、`src/environment.ts` | 后台任务、保存进度、取消和场景设置恢复 |
| `android/src/` | 原生管理页面、BridgeService、输入法和 Shizuku UserService |
| `scripts/setup.ps1` | 本机依赖、服务端、辅助 APK 和 scrcpy 安装入口 |
| `scripts/android-dependencies.ps1`、`android/dependencies.lock.json` | 辅助端依赖哈希、缓存校验和离线构建 |
| `scripts/verify-host.ts` | 无手机操作的电脑端验收入口 |
| `scripts/smoke.ts`、`scripts/verify-development.ts`、`scripts/verify-mirror.ts` | 需要设备的专项验收 |
| `scripts/verify-workflow.ts` | 新增观察、后台任务、取消、环境恢复和截图遮罩的真机验收 |
| `examples/codex.toml`、`examples/mcp.json` | 客户端接入示例，尚未写入全局配置 |

Context7 查询在开发期间不可用。Shizuku 接口依据官方源码核对，MCP 接口依据本机安装的 SDK、编译结果和实际 stdio 测试核对。Root 已通过真机执行验证，Shizuku 保留上述验收限制。

## 复验命令

电脑端验收不会安装或操作手机，npm 审计需要网络。辅助 APK 和示例的离线构建需要本机已缓存相关依赖。

```powershell
Set-Location D:/project/android-dev-mcp
npm.cmd run verify:host
```

可使用以下现成脚本复验。它们会安装或更新应用并执行设备操作，应顺序运行，回归期间保持设备输入独占。

```powershell
npm.cmd run smoke
npm.cmd run verify:development
npm.cmd run verify:workflow
npm.cmd run verify:mirror
```

## 局域网连接实现记录

2026-12-28 在 K70（23113RKC6C，Android 16 / API 36）安装辅助 APK 0.1.3、协议 3。`npm.cmd run verify:wireless` 的 14 项检查通过。ADB 用于安装、系统设置准备及对照，其后的状态、截图、无障碍操作和控制台请求通过手机真实 Wi-Fi 地址发送。

通过的设备检查包括协议握手、直接 LAN 状态、错误令牌拒绝、Root shell（uid=0）、无障碍控件树、主页按键、屏幕采集、滑动和点击、中文与符号输入、Root 输入后的原输入法恢复、控制台 HTTP 取屏、暂停拒绝以及读取、控制和命令权限拒绝。关闭读取权限后仍可执行单独获准的 Root 命令，状态仅返回受限的握手信息。截图从 1080×2400 映射到 648×1440，两个坐标缩放系数均为 1.6667。证据保存在 `artifacts/wireless-device-verification.json` 与 `artifacts/wireless-device-screen.jpg`，不包含令牌。

编译后的 MCP 在 `ANDROID_MCP_AUTO_SETUP=0` 且 `ANDROID_MCP_ADB` 指向不存在文件的条件下，成功调用 `android_wireless` 获得真实手机状态和 JPEG 图片内容。这项检查验证新增通道运行时不调用 ADB。

辅助 APK 的局域网开关默认关闭，读取、控制和命令权限可独立修改。连接通过独立 256-bit 随机令牌认证。服务端根据实际连接通道选择令牌，不信任请求中自称的通道。关闭局域网会关闭 TCP 监听与已连接客户端，令牌重置后旧值失效。手机总暂停同时阻止截图、控件读取和 UI 操作。

新增主机测试覆盖无线响应分片、错误信封、超时、响应大小、协议版本、暂停、操作失败不重放、控制台认证、跨站请求拒绝和浏览器目标约束。当前 79 项自动化测试全部通过，`verify:host` 的 11 项检查全部通过，原有 ADB `smoke` 的 19 次工具检查通过。记录分别保存在 `artifacts/host-verification.json` 和 `artifacts/smoke-report.json`。

浏览器控制台已在本机 Edge 中渲染并显示手机实际画面。已验证暂停与恢复画面按钮，以及通过控制台主页按钮使手机回到桌面。其样式沿用奶白色玻璃效果，画面使用连续 JPEG 截图，刷新周期约 500 毫秒。发现共享停止时旧画面仍可点击后，已改为请求失败立即清除画面并禁用该画面的手势，暂停刷新期间也禁用画面手势。

MediaProjection 增加虚拟显示后，旧前台检查会因辅助显示的空焦点而失败。已将前台检查限制为输入操作实际使用的主显示，保留主显示空焦点和多焦点拒绝，并增加测试。TCP 未加入 TLS，跨 AP 隔离、网络切换、其他系统版本、Shizuku 的真实授权执行和多台手机并发仍未覆盖。
