import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function executable(env: string, candidates: string[], fallback: string): string {
  return process.env[env] || candidates.find(p => existsSync(p)) || fallback;
}
export const config = {
  adb: executable('ANDROID_MCP_ADB', [path.join(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || 'D:/SDK','platform-tools',process.platform === 'win32' ? 'adb.exe' : 'adb')], 'adb'),
  scrcpy: executable('ANDROID_MCP_SCRCPY', [path.join(root,'tools/scrcpy/scrcpy.exe')], 'scrcpy'),
  stateDir: path.resolve(process.env.ANDROID_MCP_STATE_DIR || path.join(root,'.state')),
  artifactsDir: path.resolve(process.env.ANDROID_MCP_ARTIFACTS_DIR || path.join(root,'artifacts')),
  helperApk: path.resolve(process.env.ANDROID_MCP_HELPER_APK || path.join(root,'android/build/android-dev-helper.apk')),
  serial: process.env.ANDROID_MCP_SERIAL || undefined,
  autoSetup: process.env.ANDROID_MCP_AUTO_SETUP !== '0',
  helperPackage: 'dev.androidmcp.helper',
  helperVersion: 3,
  helperVersionCode: 4,
  helperSocket: 'android_dev_mcp_helper',
};
