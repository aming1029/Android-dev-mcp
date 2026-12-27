import {XMLParser, XMLValidator} from 'fast-xml-parser';
export interface Device { serial: string; state: string; model?: string; product?: string }
export function parseDevices(output: string): Device[] {
  return output.split(/\r?\n/).filter(line => /^\S+\s+(device|offline|unauthorized|recovery|sideload|no permissions)\b/.test(line)).map(line => {
    const [serial, state] = line.trim().split(/\s+/);
    const device: Device = {serial:serial!,state:state!};
    for (const key of ['product','model'] as const) {
      const value = line.match(new RegExp(`(?:^|\\s)${key}:(\\S+)`))?.[1];
      if (value) device[key] = value;
    }
    return device;
  });
}
export function selectDevice(devices: Device[], serial?: string): Device {
  if (serial) {
    const device = devices.find(d => d.serial === serial);
    if (!device) throw new Error(`Device ${serial} not found`);
    if (device.state !== 'device') throw new Error(`Device ${serial} is ${device.state}`);
    return device;
  }
  const online = devices.filter(d => d.state === 'device');
  if (online.length > 1) throw new Error('Multiple devices online. Specify serial.');
  if (!online.length) throw new Error('No authorized online device. Check USB authorization or android_connect.');
  return online[0]!;
}
export function shellQuote(value: string): string { return "'" + value.replace(/'/g, "'\\''") + "'"; }
export interface UiNode { index: number; text: string; description: string; resourceId: string; className: string; bounds: [number, number, number, number]; clickable: boolean; enabled: boolean }
export type Selector = {text?: string; resourceId?: string; description?: string; index?: number};
export class UiNodeNotFoundError extends Error {}
export function parseUi(xml: string): UiNode[] {
  const start = xml.indexOf('<');
  const end = xml.lastIndexOf('>');
  xml = xml.slice(start, end + 1);
  if (start < 0 || XMLValidator.validate(xml) !== true) throw new Error('Invalid UI hierarchy XML');
  const parsed = new XMLParser({ignoreAttributes:false, attributeNamePrefix:'', parseAttributeValue:false}).parse(xml);
  const result: UiNode[] = [];
  function visit(value: any): void {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (typeof value.bounds === 'string') {
      const bounds = value.bounds.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/);
      if (bounds) result.push({index:result.length,text:value.text ?? '',description:value['content-desc'] ?? '',resourceId:value['resource-id'] ?? '',className:value.class ?? '',bounds:bounds.slice(1).map(Number) as UiNode['bounds'],clickable:value.clickable === 'true',enabled:value.enabled !== 'false'});
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'bounds' && typeof child === 'object') visit(child);
  }
  visit(parsed);
  return result;
}
export function findNode(nodes: UiNode[], selector: Selector): UiNode {
  if (!Object.values(selector).some(v => v !== undefined)) throw new Error('Provide a non-empty UI selector');
  const matches = nodes.filter(node => Object.entries(selector).every(([key,value]) => value === undefined || node[key as keyof UiNode] === value));
  if (!matches.length) throw new UiNodeNotFoundError(`UI node not found: ${JSON.stringify(selector)}`);
  if (matches.length > 1) throw new Error(`Ambiguous UI selector matched ${matches.length} nodes. Use resourceId or index.`);
  return matches[0]!;
}
export function parseMemory(output: string): {totalPssKb: number | null} {
  const value = output.match(/TOTAL PSS:\s*(\d+)/)?.[1] ?? output.match(/^\s*TOTAL\s+(\d+)/m)?.[1];
  return {totalPssKb:value === undefined ? null : Number(value)};
}
export function parseGfx(output: string): {totalFrames: number | null; jankyFrames: number | null; jankPercent: number | null} {
  const total = output.match(/Total frames rendered:\s*(\d+)/)?.[1];
  const jank = output.match(/Janky frames:\s*(\d+)\s*\(([\d.]+)%\)/);
  return {totalFrames:total === undefined ? null : Number(total),jankyFrames:jank ? Number(jank[1]) : null,jankPercent:jank ? Number(jank[2]) : null};
}
