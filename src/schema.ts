import {z} from 'zod';
export const serial=z.string().min(1).optional().describe('ADB serial. Required when multiple devices are online.');
export const packageName=z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/);
export const privilege=z.enum(['auto','adb','shizuku','root']).default('auto');
export const selector=z.object({text:z.string().optional(),resourceId:z.string().optional(),description:z.string().optional(),index:z.number().int().nonnegative().optional()}).refine(v=>Object.values(v).some(x=>x!==undefined),'Provide a selector field');
const coordinate=z.number().int().nonnegative();
export const uiAction=z.discriminatedUnion('action',[
  z.object({action:z.literal('tap'),x:coordinate.optional(),y:coordinate.optional(),selector:selector.optional()}),
  z.object({action:z.literal('long_press'),x:coordinate.optional(),y:coordinate.optional(),selector:selector.optional(),durationMs:z.number().int().min(300).max(10000).default(700)}),
  z.object({action:z.literal('swipe'),x:coordinate,y:coordinate,endX:coordinate,endY:coordinate,durationMs:z.number().int().min(50).max(10000).default(300)}),
  z.object({action:z.literal('key'),key:z.string().regex(/^(?:KEYCODE_)?[A-Z0-9_]+$/)}),
  z.object({action:z.literal('text'),text:z.string().max(200000)}),
  z.object({action:z.literal('wait_for'),selector,timeoutMs:z.number().int().min(0).max(60000).default(10000)}),
  z.object({action:z.literal('assert'),selector}),
  z.object({action:z.literal('scroll_to'),selector,direction:z.enum(['up','down']).default('down'),maxSwipes:z.number().int().min(0).max(12).default(6)}),
]);
export const uiGuard=z.object({expectedPackage:packageName.optional(),observationId:z.string().regex(/^[a-f0-9]{64}$/).optional(),verify:selector.optional(),timeoutMs:z.number().int().min(0).max(60000).default(10000)});
export const imageRegion=z.object({left:coordinate,top:coordinate,width:z.number().int().positive(),height:z.number().int().positive()});
export const testStep=z.union([
  uiAction,
  z.object({action:z.literal('launch'),activity:z.string().optional()}),
  z.object({action:z.literal('stop')}),
  z.object({action:z.literal('install'),apkPath:z.string()}),
  z.object({action:z.literal('wait'),durationMs:z.number().int().min(0).max(60000)}),
  z.object({action:z.literal('screenshot'),label:z.string().optional()}),
  z.object({action:z.literal('performance'),durationMs:z.number().int().min(0).max(60000).default(3000),intervalMs:z.number().int().min(500).max(10000).default(1000)}),
  z.object({action:z.literal('assert_image'),baselinePath:z.string(),tolerance:z.number().min(0).max(1).default(0.01),region:imageRegion.optional(),ignoreRegions:z.array(imageRegion).max(50).optional()}),
  z.object({action:z.literal('assert_foreground')}),
]);
export const scenarioEnvironment=z.object({fontScale:z.number().min(0.5).max(2).optional(),rotation:z.number().int().min(0).max(3).optional(),screenOffTimeoutMs:z.number().int().min(15000).max(1800000).optional()});
export const regressionSchema=z.object({name:z.string().min(1).default('regression'),packageName,guardForeground:z.boolean().default(true),environment:scenarioEnvironment.optional(),serials:z.array(z.string().min(1)).min(1).max(20).optional(),parallel:z.number().int().min(1).max(4).default(2),steps:z.array(testStep).min(1).max(200)});
export type Regression=z.infer<typeof regressionSchema>;
