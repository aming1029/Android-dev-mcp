import path from 'node:path';
import {mkdir, mkdtemp, readFile, writeFile, lstat, realpath} from 'node:fs/promises';
import {config} from './config.js';

type RecordValue = Record<string, unknown>;
type Status = 'passed' | 'failed' | 'cancelled';
interface ReportCase {name: string; status: Status; durationMs: number; detail: string; links: Link[]}
interface Suite {name: string; durationMs: number; cases: ReportCase[]}
interface Link {label: string; href?: string}

const record = (value: unknown): RecordValue => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown, fallback = ''): string => typeof value === 'string' ? value : fallback;
const milliseconds = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
const hasError = (value: unknown): boolean => value !== undefined && value !== null && value !== false && value !== '';

// XML 1.0 permits paired supplementary characters, but no lone surrogates.
function clean(value: string): string {
    return Array.from(value).filter(character => {
        const point = character.codePointAt(0)!;
        return point === 9 || point === 10 || point === 13 || point >= 0x20 && point <= 0xd7ff || point >= 0xe000 && point <= 0xfffd || point >= 0x10000 && point <= 0x10ffff;
    }).join('');
}
function escape(value: string): string {
    return clean(value).replace(/[&<>"']/g, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}[character]!));
}

function redactor(report: unknown): (value: string) => string {
    const secrets = new Set<string>();
    const sensitive = /^(?:text|description|token|.*token|password|.*password|secret|.*secret|authorization|api[_-]?key|command|shell|args|argv|input|pairingCode)$/i;
    function collect(value: unknown, privateValue = false): void {
        if(typeof value === 'string') {if(privateValue && value)secrets.add(value);return;}
        if(Array.isArray(value)) {for(const item of value)collect(item, privateValue);return;}
        for(const [key, item] of Object.entries(record(value)))collect(item, privateValue || sensitive.test(key));
    }
    collect(report);
    const values = [...secrets].sort((a, b) => b.length - a.length);
    return value => {
        let safe = clean(value);
        for(const secret of values)safe = safe.split(clean(secret)).join('[redacted]');
        return safe
            .replace(/(?:Bearer\s+)[^\s"'<>]+/gi, '[redacted]')
            .replace(/(?:token|password|secret|api[_-]?key|authorization)\s*[=:]\s*[^\s,;]+/gi, '[redacted]')
            .replace(/\b[a-f0-9]{32,}\b/gi, '[redacted]')
            .replace(/\b(?:sk-|ghp_|github_pat_)[a-z0-9_-]+/gi, '[redacted]')
            .split(/\r?\n/).map(line => /(?:\b(?:adb|shell|sh|bash|powershell|cmd(?:\.exe)?)\b|\$\(|`)/i.test(line) ? '[command details redacted]' : line).join('\n');
    };
}

// Raw exceptions can contain shell commands, input echoes and opaque tokens.
// Shared formats use a fixed vocabulary. Full details stay in the private JSON.
function errorSummary(value: unknown): string {
    const message = value instanceof Error ? value.message : typeof value === 'string' ? value : '';
    const labels: string[] = [];
    if(/restor|cleanup|clean-up/i.test(message))labels.push('Restoration or cleanup failed');
    if(/environment|setting|font_scale|rotation/i.test(message))labels.push('Environment operation failed');
    if(/offline|disconnect|device.*not found/i.test(message))labels.push('Device unavailable');
    if(/permission|denied|unauthoriz/i.test(message))labels.push('Permission or authorization failed');
    if(/time.?out|timed out/i.test(message))labels.push('Operation timed out');
    if(/image mismatch|assert|foreground mismatch|UI node not found/i.test(message))labels.push('Assertion failed');
    if(/abort|cancel/i.test(message))labels.push('Operation cancelled');
    return (labels.join('. ') || 'Operation failed') + '. Raw details withheld from shared reports.';
}

function errors(value: unknown, excluded: string[] = []): Array<{name: string; detail: string}> {
    const found: Array<{name: string; detail: string}> = [];
    function visit(item: unknown, location: string, isError = false): void {
        if(!hasError(item))return;
        if(isError && (typeof item !== 'object' || item instanceof Error)) {found.push({name: location, detail: errorSummary(item)});return;}
        if(Array.isArray(item)) {item.forEach((entry, index) => visit(entry, `${location}[${index}]`, isError));return;}
        const entries = Object.entries(record(item));
        if(isError && !entries.length)found.push({name: location, detail: errorSummary(item)});
        for(const [key, entry] of entries) {
            if(!location && excluded.includes(key))continue;
            // Diagnosis.error repeats the step error, rather than a capture failure.
            if(location === 'diagnosis' && key === 'error')continue;
            const errorKey = /(?:error|errors|failure|failures)$/i.test(key);
            if(isError && key === 'message') {found.push({name: location, detail: errorSummary(entry)});continue;}
            visit(entry, location ? `${location}.${key}` : key, errorKey);
        }
    }
    visit(value, '');
    return found;
}

/** Complete JSON is private. HTML/JUnit and text attachments use a redacted projection. */
export async function writeRegressionReports(report: unknown, outputDir: string, artifactsDir = config.artifactsDir): Promise<{jsonPath: string; htmlPath: string; junitPath: string}> {
    if(report === null || typeof report !== 'object' || Array.isArray(report))throw new TypeError('Regression report must be an object');
    // Snapshot once so concurrent callers or mutations cannot mix output versions.
    const json = JSON.stringify(report, null, 2);
    const source = record(JSON.parse(json));
    const redact = redactor(source);
    const display = (value: unknown, fallback = '') => redact(text(value, fallback));
    await mkdir(path.resolve(outputDir), {recursive: true});
    const directory = await mkdtemp(path.join(path.resolve(outputDir), 'regression-'));
    const jsonPath = path.join(directory, 'report.json');
    const htmlPath = path.join(directory, 'report.html');
    const junitPath = path.join(directory, 'junit.xml');
    await writeFile(jsonPath, json + '\n', {encoding: 'utf8', mode: 0o600, flag: 'wx'});
    const attachments = new Map<string, Link>();
    let artifactIndex = 0;
    async function attach(value: unknown, label: string, kind: 'image' | 'log'): Promise<Link> {
        const filename = text(value);
        const unavailable = {label: `${label} unavailable`};
        // Accept local files only. Never turn a report string into a browser URL.
        if(!filename || /[\x00-\x1f]|^[a-z][a-z0-9+.-]*:/i.test(filename) && !/^[a-z]:[\\/]/i.test(filename) || /^(?:\\\\|\/\/)/.test(filename))return unavailable;
        const resolved = path.resolve(filename);
        const root = path.resolve(artifactsDir);
        const relative = path.relative(root, resolved);
        if(!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))return unavailable;
        const key = `${kind}:${resolved}`;
        const prior = attachments.get(key);
        if(prior)return {...prior, label: prior.href ? label : unavailable.label};
        try {
            const [rootReal, fileReal, info] = await Promise.all([realpath(root), realpath(resolved), lstat(resolved)]);
            const realRelative = path.relative(rootReal, fileReal);
            if(!realRelative || realRelative === '..' || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative) ||
                !info.isFile() || info.isSymbolicLink() || info.size > (kind === 'image' ? 32 : 8) * 1024 * 1024)throw new Error('Unavailable artifact');
            const data = await readFile(resolved);
            if(kind === 'image' && !data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))throw new Error('PNG evidence required');
            const href = `artifacts/artifact-${++artifactIndex}.${kind === 'image' ? 'png' : 'log'}`;
            await mkdir(path.join(directory, 'artifacts'), {recursive: true});
            await writeFile(path.join(directory, href), kind === 'image' ? data : redact(data.toString('utf8')), {flag: 'wx', mode: 0o600});
            const link = {label, href};
            attachments.set(key, link);
            return link;
        } catch {attachments.set(key, unavailable);return unavailable;}
    }
    async function links(step: RecordValue): Promise<Link[]> {
        const result = record(step.result), comparison = record(step.comparison);
        const diagnosis = record(step.diagnosis), evidence = record(diagnosis.evidence);
        const screenshot = record(record(evidence.screenshot).value);
        const crash = record(step.crashLog), capturedLog = record(record(evidence.crashLog).value);
        const output: Link[] = [];
        const screenshotPath = step.screenshotPath ?? screenshot.path ?? (step.action === 'screenshot' ? result.path : undefined);
        if(screenshotPath !== undefined)output.push(await attach(screenshotPath, 'Screenshot', 'image'));
        const diffPath = comparison.diffPath ?? result.diffPath;
        if(diffPath !== undefined)output.push(await attach(diffPath, 'Difference image', 'image'));
        const logPath = crash.path ?? capturedLog.path;
        if(logPath !== undefined)output.push(await attach(logPath, 'Crash log (redacted)', 'log'));
        return output;
    }
    const suites: Suite[] = [];
    const devices = list(source.devices);
    for(const [deviceIndex, value] of devices.entries()) {
        const device = record(value);
        const suite: Suite = {name: display(device.serial, `device-${deviceIndex + 1}`), durationMs: milliseconds(device.elapsedMs), cases: []};
        for(const [stepIndex, stepValue] of list(device.steps).entries()) {
            const step = record(stepValue);
            const index = typeof step.index === 'number' && Number.isInteger(step.index) && step.index >= 0 ? step.index : stepIndex;
            const name = `Step ${index + 1} ${display(step.action, 'unknown')}`;
            const cancelled = step.cancelled === true || device.cancelled === true && step.passed !== true;
            const status: Status = cancelled ? 'cancelled' : step.passed === true && !hasError(step.error) ? 'passed' : 'failed';
            const comparison = record(step.comparison ?? step.result);
            const metric = typeof comparison.differentFraction === 'number' && Number.isFinite(comparison.differentFraction) ? `Changed pixels ${(comparison.differentFraction * 100).toFixed(2)}%. ` : '';
            suite.cases.push({name, status, durationMs: milliseconds(step.durationMs), detail: metric + (hasError(step.error) ? errorSummary(step.error) : status === 'failed' ? 'Step failed.' : ''), links: await links(step)});
            for(const issue of errors(step, ['error', 'result']))suite.cases.push({name: `${name} / ${display(issue.name)}`, status: 'failed', durationMs: 0, detail: issue.detail, links: []});
        }
        for(const issue of errors(device, ['steps']))suite.cases.push({name: display(issue.name), status: 'failed', durationMs: 0, detail: issue.detail, links: []});
        if(device.cancelled === true && !suite.cases.some(entry => entry.status === 'cancelled'))suite.cases.push({name: 'Remaining device steps', status: 'cancelled', durationMs: 0, detail: 'Cancelled before remaining steps completed.', links: []});
        if(!suite.cases.length || device.passed !== true && device.cancelled !== true && !suite.cases.some(entry => entry.status === 'failed'))suite.cases.push({name: 'Device outcome', status: device.passed === true ? 'passed' : 'failed', durationMs: 0, detail: 'Device preparation, environment or execution outcome.', links: []});
        suites.push(suite);
    }
    const runCases: ReportCase[] = errors(source, ['devices']).map(issue => ({name: display(issue.name), status: 'failed', durationMs: 0, detail: issue.detail, links: []}));
    if(source.cancelled === true)runCases.push({name: 'Regression cancelled', status: 'cancelled', durationMs: 0, detail: 'Cancellation requested. Completed device steps retain their outcomes.', links: []});
    if(source.passed !== true && source.cancelled !== true && ![...suites.flatMap(suite => suite.cases), ...runCases].some(entry => entry.status === 'failed'))runCases.push({name: 'Regression outcome', status: 'failed', durationMs: 0, detail: 'Regression did not complete successfully.', links: []});
    if(!devices.length && !runCases.length)runCases.push({name: 'No devices reported', status: 'failed', durationMs: 0, detail: 'No device results were available.', links: []});
    if(runCases.length)suites.push({name: 'Regression lifecycle', durationMs: 0, cases: runCases});
    const allCases = suites.flatMap(suite => suite.cases);
    const failures = allCases.filter(entry => entry.status === 'failed').length;
    const skipped = allCases.filter(entry => entry.status === 'cancelled').length;
    const status: Status = source.cancelled === true ? 'cancelled' : failures ? 'failed' : 'passed';
    const name = display(source.name, 'regression');
    const linkHtml = (link: Link) => link.href ? `<a href="${escape(link.href)}">${escape(link.label)}</a>` : `<span>${escape(link.label)}</span>`;
    const environment = record(source.environment);
    const environmentText = ['fontScale', 'rotation', 'screenOffTimeoutMs'].filter(key => typeof environment[key] === 'number' && Number.isFinite(environment[key])).map(key => `${key} ${environment[key]}`).join(', ') || 'Default';
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'">
<title>${escape(name)} regression report</title><style>
body{font:16px system-ui,sans-serif;line-height:1.5;max-width:1200px;margin:2rem auto;padding:0 1rem;color:#172033;background:#f7f9fc}h1,h2{overflow-wrap:anywhere}section{background:white;border:1px solid #d8dfeb;border-radius:12px;margin:1.5rem 0;padding:1rem}table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{text-align:left;vertical-align:top;border-bottom:1px solid #d8dfeb;padding:.65rem;overflow-wrap:anywhere}th:first-child{width:30%}.passed{color:#146432}.failed{color:#a12323}.cancelled{color:#795000}a{color:#154bad;margin-right:1rem}.notice{padding:1rem;background:#fff4d6;border-radius:8px}.scroll{overflow-x:auto}small{display:block}dt{font-weight:bold}dd{margin:0 0 .5rem;overflow-wrap:anywhere}@media(max-width:600px){body{margin:1rem auto}td,th{padding:.35rem;font-size:.9rem}}
</style></head><body><h1>${escape(name)}</h1><p class="${status}">${status.toUpperCase()} · ${devices.length} devices · ${allCases.length} cases · ${failures} failed · ${skipped} skipped</p>
<p class="notice">HTML and JUnit use a redacted summary. Input, commands, raw error details and arbitrary result payloads are withheld. Private report.json retains the complete original report. Screenshots may show personal information. Review attachments before sharing. Keep the artifacts folder beside this HTML.</p>
<dl><dt>Package</dt><dd>${escape(display(source.packageName))}</dd><dt>Started</dt><dd>${escape(display(source.startedAt))}</dd><dt>Finished</dt><dd>${escape(display(source.at))}</dd><dt>Environment</dt><dd>${escape(environmentText)}</dd></dl>
${suites.map(suite => `<section><h2>${escape(suite.name)}</h2><p>Device duration ${suite.durationMs} ms</p><div class="scroll"><table><thead><tr><th>Step or lifecycle event</th><th>Outcome and evidence</th></tr></thead><tbody>${suite.cases.map(entry => `<tr><td>${escape(entry.name)}<small>${entry.durationMs} ms</small></td><td><strong class="${entry.status}">${entry.status.toUpperCase()}</strong><p>${escape(entry.detail)}</p>${entry.links.map(linkHtml).join(' ')}</td></tr>`).join('')}</tbody></table></div></section>`).join('')}
</body></html>
`;
    const seconds = (duration: number) => (duration / 1000).toFixed(3);
    const counts = (cases: ReportCase[]) => `tests="${cases.length}" failures="${cases.filter(entry => entry.status === 'failed').length}" errors="0" skipped="${cases.filter(entry => entry.status === 'cancelled').length}"`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="${escape(name)}" ${counts(allCases)} time="${seconds(suites.reduce((sum, suite) => sum + suite.durationMs, 0))}">
${suites.map(suite => `  <testsuite name="${escape(suite.name)}" ${counts(suite.cases)} time="${seconds(suite.durationMs)}">
${suite.cases.map(entry => `    <testcase classname="${escape(suite.name)}" name="${escape(entry.name)}" time="${seconds(entry.durationMs)}">${entry.status === 'cancelled' ? `<skipped message="Cancelled">${escape(entry.detail)}</skipped>` : entry.status === 'failed' ? `<failure message="${escape(entry.detail || 'Operation failed.')}" type="RegressionFailure">${escape(entry.detail)}</failure>` : ''}${entry.links.length ? `<system-out>${escape(entry.links.map(link => link.href ? `${link.label} ${link.href}` : link.label).join('\n'))}</system-out>` : ''}</testcase>`).join('\n')}
  </testsuite>`).join('\n')}
</testsuites>
`;
    await writeFile(htmlPath, html, {encoding: 'utf8', flag: 'wx', mode: 0o600});
    await writeFile(junitPath, xml, {encoding: 'utf8', flag: 'wx', mode: 0o600});
    return {jsonPath, htmlPath, junitPath};
}
