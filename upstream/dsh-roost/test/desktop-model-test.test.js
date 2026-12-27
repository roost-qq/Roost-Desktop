import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createDesktopModelTest } from '../src/desktop-model-test.js';

const a = { provider: 'deepseek-official', model: 'model-a' };
const b = { provider: a.provider, model: 'model-b' };
function fixture(t) {
    const home = mkdtempSync(join(tmpdir(), 'desktop-model-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const file = join(home, 'desktop/model-test.json');
    const profile = { apiKeyEnv: 'PRIVATE_REFERENCE', baseURL: 'https://internal.invalid/path' };
    const source = { configured: true, source: 'file', masked: 'never-export-this' };
    const events = new EventEmitter();
    const calls = [];
    const services = {
        credentials: {
            describe: async () => source,
            resolve() { calls.push('resolve'); },
        },
        settings: {
            describe(options) {
                assert.deepEqual(options, { redactSecrets: true });
                return [{ ns: 'custom', value: { providers: { [a.provider]: profile } } }];
            },
        },
        llm: {
            listConfigurableProviders: () => [
                { provider: a.provider, settingsNs: 'custom', settingsPath: ['providers', a.provider] },
            ],
            async *stream({ model }) {
                calls.push(model);
                if (source.fail) throw new Error('private-error');
                if (source.empty) return;
                yield { type: 'text-delta', text: 'ok' };
            },
        },
        agentDefaultModel: { currentSelection: () => a },
    };
    const ctx = { get: key => services[key], on: events.on.bind(events) };
    const start = () => createDesktopModelTest({ ctx, dataDir: home, home });
    return { home, ctx, file, start, profile, source, events, calls };
}

test('separate results for drafts and saved models, restored after restart without secrets or requests', async t => {
    const { file, start, calls } = fixture(t);
    const { inspect, begin } = start();
    const first = await inspect(a);
    assert.equal(first.test, 'untested');
    assert.match(first.revision, /^[a-f0-9]{64}$/);
    await (await begin(b))(true);
    assert.deepEqual(await inspect(a), first);
    await (await begin(a))(false);
    const after = start();
    assert.equal((await after.inspect(b)).test, 'passed');
    assert.deepEqual(await after.inspect(a), { ...first, test: 'failed' });
    await (await after.begin(a))(true);
    assert.equal((await start().inspect(a)).test, 'passed');
    assert.doesNotMatch(readFileSync(file, 'utf8'), /PRIVATE|never-export|internal|model-a|deepseek/);
    assert.deepEqual(calls, []);
});

test('credential replacement, offline replacement, changed endpoint and in-flight edits invalidate the result', async t => {
    const { home, start, events, profile } = fixture(t);
    writeFileSync(join(home, '.credentials.yaml'), 'fixture');
    const { inspect, begin } = start();
    const revision = (await inspect(a)).revision;
    await (await begin(a))(true);
    events.emit('credentials/reference-updated', profile.apiKeyEnv);
    assert.notEqual((await inspect(a)).revision, revision);
    assert.equal((await inspect(a)).test, 'untested');
    const complete = await begin(a);
    profile.baseURL += '/v2';
    events.emit('settings/document-updated', 'custom');
    await complete(true);
    assert.equal((await inspect(a)).test, 'untested');
    await (await begin(a))(true);
    assert.equal((await start().inspect(a)).test, 'passed');
    writeFileSync(join(home, 'new.yaml'), 'fixture');
    renameSync(join(home, 'new.yaml'), join(home, '.credentials.yaml'));
    assert.equal((await start().inspect(a)).test, 'untested');
    events.emit('credentials/record-updated', 'llm-pi-ai/custom');
    assert.equal((await inspect(a)).test, 'untested');
});

test('ambient credentials are session-local and malformed records do not grant a pass', async t => {
    const { source, start, file } = fixture(t);
    source.source = 'env';
    const current = start();
    await (await current.begin(a))(true);
    assert.equal((await current.inspect(a)).test, 'passed');
    assert.equal((await start().inspect(a)).test, 'untested');
    writeFileSync(file, '{invalid');
    assert.equal((await start().inspect(a)).test, 'untested');
});

test('desktop /quick records actual stream success and failure for the selected route only', async t => {
    const { home, ctx, calls, file, source } = fixture(t);
    const vars = { DSH_HOME: home, DSH_ROOST_DATA: home, ROOST_HOME: join(home, 'qq'), ROOST_DESKTOP_MANAGED: '1' };
    const old = Object.keys(vars).map(k => [k, process.env[k]]);
    const originalFetch = globalThis.fetch;
    t.after(() => {
        for (const [k, v] of old) if (v === undefined) delete process.env[k]; else process.env[k] = v;
        globalThis.fetch = originalFetch;
    });
    Object.assign(process.env, vars);
    globalThis.fetch = async () => { throw new Error('offline'); };
    mkdirSync(vars.ROOST_HOME);
    const routes = new Map();
    const noop = () => {};
    const { apply } = await import('../src/host.js');
    const off = apply({
        ...ctx, config: {},
        agents: { get: () => null, list: () => [] },
        sessions: { get: () => null, list: () => [] },
        systemPrompt: { context: () => noop },
        logger: { info: noop, warn: noop, error: noop, debug: noop },
        webServer: { register: r => { routes.set(r.path, r.handler); return noop; } },
        effect: (cb, label) => String(label).includes('收消息服务') ? noop : cb() || noop,
    });
    t.after(() => off?.());
    const quick = async (op, arg = {}) => {
        const body = { viaExt: '@panel', op, arg, chatId: '' };
        const req = {
            method: 'POST', url: '/quick', body,
            headers: { host: '127.0.0.1:17321', 'sec-fetch-site': 'same-origin' },
            async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); },
        };
        let result;
        await routes.get('/roost/api/quick')(req, {
            setHeader: noop, writeHead: noop, end: s => { result = JSON.parse(s); },
        });
        return result;
    };
    const status = async () => (await quick('model.get')).wizardModel;
    assert.equal((await status()).test, 'untested');
    assert.deepEqual(calls, []);
    assert.equal((await quick('model.ping', b)).ok, true);
    assert.equal((await status()).test, 'untested');
    assert.equal((await quick('model.set', { default: b })).ok, true);
    assert.equal((await status()).test, 'passed');
    source.empty = true;
    assert.equal((await quick('model.ping', b)).code, 'MODEL_EMPTY_REPLY');
    assert.equal((await status()).test, 'failed');
    source.empty = false;
    source.fail = true;
    assert.equal((await quick('model.ping', b)).ok, false);
    assert.equal((await status()).test, 'failed');
    assert.deepEqual(calls, ['model-b', 'model-b', 'model-b']);
    assert.doesNotMatch(readFileSync(file, 'utf8'), /private-error/);
});
