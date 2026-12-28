import {createHash} from 'node:crypto';
export interface Foreground {packageName:string|null;component:string|null;focusedWindows:string[];resumedActivities:string[];source:'window-focus';}
export function parseForeground(windows:string,activities:string):Foreground {
  // A MediaProjection virtual display has no focused window. Input and screencap
  // target display 0, so auxiliary display state must not make its focus ambiguous.
  const sections=windows.split(/(?=Display:\s*mDisplayId=\d+)/);
  const scoped=/Display:\s*mDisplayId=\d+/.test(windows)?sections.filter(section=>/^Display:\s*mDisplayId=0\b/.test(section)).join('\n'):windows;
  const focusedWindows=scoped.split(/\r?\n/).filter(line=>/\bmCurrentFocus=/.test(line)).map(line=>line.trim());
  const components=focusedWindows.map(line=>line.match(/\bu\d+\s+([a-zA-Z][\w.]*)\/([\w.$]+)/)?.slice(1).join('/') ?? null);
  const unique=[...new Set(components)];
  const component=unique.length===1 && !components.includes(null)?unique[0]!:null;
  return {packageName:component?.split('/')[0] ?? null,component,focusedWindows,resumedActivities:activities.split(/\r?\n/).filter(line=>/\b(?:topResumedActivity|mResumedActivity)[=:]/.test(line)).map(line=>line.trim()),source:'window-focus'};
}
export function assertForeground(state:Foreground,expected:string):void {
  if(state.packageName!==expected)throw new Error(`Foreground mismatch. Expected ${expected}. Focused ${state.packageName ?? 'unknown or ambiguous'}.`);
}
export function observationFingerprint(value:unknown):string {return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
