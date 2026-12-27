# Android Dev MCP

There are 20 MCP tools. Run device verifiers sequentially. `verify:workflow` checks guarded observations, background jobs, cancellation, restored settings and visual masks on the sample app. Keep its evidence separate from host tests. Observation IDs cover focus and UI nodes, exclude screenshot pixels, and do not make sequential captures atomic. Preserve terminal job states when cancellation races completion. Regression cancellation must allow IME and environment restoration to finish.

This is a standalone TypeScript MCP server and a Java Android companion. Keep protocol output on stdout clean. Diagnostics go to stderr.

Release packaging uses `npm.cmd run package:release` after building the MCP and both APKs. Extract the ZIP and run `npm.cmd run verify:release -- "<runtime-directory>"`. The Windows x64 runtime includes production dependencies and the helper APK. Keep Node, ADB, scrcpy, device state and signing keys outside the release. Record the final source commit in the release manifest.

Run `npm.cmd run check`, `npm.cmd test`, and `npm.cmd run build` after server changes. Run `npm.cmd run build:helper` after Android changes. `npm.cmd run smoke` operates the connected device and installs or updates the companion. Set `ANDROID_MCP_SERIAL` if needed. `ANDROID_MCP_SMOKE_MIRROR=1` adds a visible scrcpy and MKV recording check.

`npm.cmd run verify:host` performs checks, builds and compiled MCP verification without installing or operating a device. npm audit uses the network. Helper and sample builds require cached dependencies. `npm.cmd run build:helper:offline` verifies the pinned hashes in `android/dependencies.lock.json` without accessing repositories. Keep physical-device validation results separate from mock or host results in `VERIFICATION.md`.

Use `Android.use` to acquire device exclusion before interacting with a device. Keep phone-side pause checks. Multi-call sequences should acquire a device lease. Keep setup scoped to the selected device. ADB, Shizuku and root authorization are distinct. Root availability alone never means authorization.

Do not log authentication tokens, text input, pairing codes or raw shell arguments. Keep state and generated APK signing keys out of source control. Preserve the development signing key when rebuilding an installed companion.

Artifacts and state under this project belong to local development. Other projects and connected applications should only be changed when a task calls for it.
