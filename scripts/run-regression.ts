import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import type {Android} from '../src/android.js';
import type {runRegression} from '../src/regression.js';
import {regressionSchema} from '../src/schema.js';
import {writeRegressionReports} from '../src/reports.js';

const usage = 'Usage: npx tsx scripts/run-regression.ts --spec <path> --output <dir>';
const deviceNotice = 'Running a scenario may install or update the helper, start its service, install scenario APKs, change device settings, and execute device steps. Startup auto-setup is disabled. Ctrl-C requests cancellation and waits for restoration.';

// Dependency injection keeps host tests entirely independent of ADB and devices.
export interface RegressionCliDependencies {
    createAndroid?: () => Promise<Android>;
    run?: typeof runRegression;
    write?: typeof writeRegressionReports;
    stderr?: (message: string) => void;
    onInterrupt?: (listener: () => void) => () => void;
}

function argumentsFor(argv: string[]): {specPath: string; outputDir: string} | 'help' {
    if(argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h'))return 'help';
    const values = new Map<string, string>();
    for(let index = 0; index < argv.length; index += 2) {
        const key = argv[index]!, value = argv[index + 1];
        if(!['--spec', '--output'].includes(key) || values.has(key) || !value || value.startsWith('--'))throw new Error('Invalid arguments');
        values.set(key, value);
    }
    if(values.size !== 2)throw new Error('Both --spec and --output are required');
    return {specPath: path.resolve(values.get('--spec')!), outputDir: path.resolve(values.get('--output')!)};
}

/** Importing this module never creates an Android instance or installs signal handlers. */
export async function runRegressionCli(argv: string[] = process.argv.slice(2), dependencies: RegressionCliDependencies = {}): Promise<number> {
    const log = dependencies.stderr ?? (message => console.error(message));
    let args: ReturnType<typeof argumentsFor>;
    try {args = argumentsFor(argv);} catch {log(usage);return 2;}
    if(args === 'help') {log(usage);log(deviceNotice);return 0;}
    log(deviceNotice);
    const controller = new AbortController();
    const onInterrupt = () => {
        if(!controller.signal.aborted) {
            controller.abort();
            log('Cancellation requested. Waiting for the current operation and IME/environment restoration.');
        }
    };
    const unsubscribe = dependencies.onInterrupt ? dependencies.onInterrupt(onInterrupt) : (() => {
        process.on('SIGINT', onInterrupt);
        return () => {process.off('SIGINT', onInterrupt);};
    })();
    const startedAt = new Date().toISOString();
    let android: Android | undefined;
    let report: Record<string, unknown> = {name: 'Regression CLI', startedAt, passed: false, devices: []};
    let code = 1;
    try {
        try {
            const spec = regressionSchema.parse(JSON.parse(await readFile(args.specPath, 'utf8')));
            report.name = spec.name;
            report.packageName = spec.packageName;
            report.environment = spec.environment;
            if(!controller.signal.aborted) {
                android = await (dependencies.createAndroid ?? (async () => {
                    // Must precede dynamic Android/config imports. Do not call bootstrap().
                    process.env.ANDROID_MCP_AUTO_SETUP = '0';
                    const {Android} = await import('../src/android.js');
                    return new Android();
                }))();
                if(!controller.signal.aborted) {
                    const run = dependencies.run ?? (await import('../src/regression.js')).runRegression;
                    const result = await run(android, spec, path.dirname(args.specPath), {signal: controller.signal});
                    report = {...result};
                }
            }
        } catch(error) {
            // Errors may contain input or shell output, so only the private JSON gets details.
            report.error = error instanceof Error ? error.message : String(error);
            report.passed = false;
            log('Regression failed. Details will be saved in the private JSON report.');
        } finally {
            // runRegression owns restoration. Wait for it before removing helper forwards.
            if(android) {
                try {await android.helper.close();}
                catch(error) {
                    report.cleanupError = error instanceof Error ? error.message : String(error);
                    report.passed = false;
                    log('Helper cleanup failed. Details will be saved in the private JSON report.');
                }
            }
        }
        report.cancelled = controller.signal.aborted || report.cancelled === true;
        if(report.cancelled)report.passed = false;
        report.at ??= new Date().toISOString();
        code = report.cancelled ? 130 : report.passed === true ? 0 : 1;
        try {
            const files = await (dependencies.write ?? writeRegressionReports)(report, args.outputDir);
            log(`Regression reports saved in ${path.dirname(files.htmlPath)}`);
        } catch {
            log('Could not write regression reports. Check output directory permissions and available storage.');
            code = report.cancelled ? 130 : 1;
        }
        // A signal can arrive while report files are being written. Re-export the terminal state.
        if(controller.signal.aborted && report.cancelled !== true) {
            report.cancelled = true;
            report.passed = false;
            report.at = new Date().toISOString();
            code = 130;
            try {await (dependencies.write ?? writeRegressionReports)(report, args.outputDir);}
            catch {log('Could not save the final cancellation report.');}
        }
        return code;
    } finally {unsubscribe();}
}

if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    runRegressionCli().then(code => {process.exitCode = code;}, () => {
        console.error('Regression CLI failed before completion.');
        process.exitCode = 1;
    });
}
