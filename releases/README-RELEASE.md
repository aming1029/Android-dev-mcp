# Android Dev MCP 运行包

此运行包面向 Windows x64，已包含编译后的 MCP、生产依赖和辅助 APK。

1. 安装 Node.js 22 或更高版本，并准备 Android SDK platform-tools 中的 ADB。
2. 在手机启用 USB 调试并确认电脑授权，用 adb devices 确认连接。
3. 在解压目录运行下面的命令，输出适合当前位置的 MCP JSON 配置。

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/export-mcp-config.ps1

4. 将输出配置加入 Agent 客户端。首次连接选中的设备时会安装辅助 APK。
5. 需要独立投屏时运行下面的命令下载并校验官方 scrcpy，随后重新导出配置。

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/setup-scrcpy.ps1

Node 和 ADB 应在 PATH 中，也可通过 ANDROID_HOME 或 ANDROID_MCP_ADB 指定 SDK 或 ADB 路径。
支持 ANDROID_MCP_SCRCPY 指定已有的 scrcpy。运行包使用自己的 .state 与 artifacts 目录，请保留对解压目录的写权限。
项目构建功能还需要目标项目相应的 JDK、Android SDK 和 Gradle wrapper。

辅助 APK 在 android/build/android-dev-helper.apk，也有单独的下载附件。Root 和 Shizuku 由用户在手机端授权。
同一发布渠道的 APK 使用相同签名以支持覆盖安装。自行编译时请保留自己的签名密钥，签名不同时无法直接覆盖。

Release 使用 MCP 版本命名，辅助 APK 有独立版本。具体版本、协议、来源提交和文件校验值记录在 release-manifest.json 与 SHA256SUMS.txt。
任务跨进程保存报告，服务重启不会继续执行旧操作。首次启动前可先设置 ANDROID_MCP_AUTO_SETUP=0，由 android_doctor 检查环境。
已验证范围和限制见 VERIFICATION.md，后续功能见 ROADMAP.md。此包无需 npm install 或 Android 构建工具即可启动 MCP。
