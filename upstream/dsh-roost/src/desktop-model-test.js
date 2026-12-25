import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from './atomic.js';

const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const testResult = value => value === 'passed' || value === 'failed';

// Never resolve credentials or use an API key as a fingerprint. The local
// provider atomically replaces this file. Stat also detects a replacement
// while Desktop was closed, when there were no credential events to observe.
function storeVersion(home) {
    if (!home) return '';
    try {
        const s = statSync(join(home, '.credentials.yaml'), { bigint: true });
        return [s.ino, s.mtimeNs, s.ctimeNs].map(String);
    } catch (error) {
        if (error.code === 'ENOENT') return '';
        throw error;
    }
}

function readState(file) {
    try {
        const { generation, results } = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof generation === 'string' && Array.isArray(results)) {
            return {
                generation,
                results: results.filter(r => /^[a-f0-9]{64}$/.test(r?.key)
                    && /^[a-f0-9]{64}$/.test(r?.revision) && testResult(r?.test))
                    .slice(0, 16).map(({ key, revision, test }) => ({ key, revision, test })),
            };
        }
    } catch { /* Unreadable or absent evidence never counts as a successful test. */ }
    return { generation: '', results: [] };
}

/** Desktop-only evidence of an explicit model.ping. No inference on read or startup. */
export function createDesktopModelTest({ ctx, dataDir, home = process.env.DSH_HOME, candidate }) {
    const file = join(dataDir, 'desktop', 'model-test.json');
    const state = readState(file);
    const session = randomUUID();
    let routes;
    function save() {
        try { writeJsonAtomic(file, state, { mode: 0o600 }); }
        catch { /* A failed metadata write must not turn a successful paid request into an error. */ }
    }

    // The provider's events also cover in-memory replacements. Since the
    // credential store is shared, conservatively invalidate all routes.
    const invalidate = () => {
        state.generation = randomUUID();
        state.results = [];
        save();
    };
    ctx.on?.('credentials/reference-updated', invalidate);
    ctx.on?.('credentials/record-updated', invalidate);
    ctx.on?.('settings/document-updated', () => { routes = undefined; });
    ctx.on?.('llm/adapters-updated', () => { routes = undefined; });

    // Cache only route metadata. settings.describe traverses the entire
    // profile and would otherwise run on every status refresh.
    function routeOf(provider) {
        if (!routes) {
            const directory = ctx.get?.('llm')?.listConfigurableProviders?.() ?? [];
            const sections = directory.length ? ctx.get?.('settings')?.describe?.({ redactSecrets: true }) : [];
            routes = new Map(directory.map(route => {
                const section = sections?.find(s => s.ns === route.settingsNs);
                const profile = (route.settingsPath ?? []).reduce((o, k) => o?.[k], section?.value);
                return [route.provider, {
                    endpoint: profile?.baseURL ?? route.defaultBaseURL,
                    protocol: profile?.api,
                    reference: profile?.apiKeyEnv,
                }];
            }));
        }
        return routes.get(provider);
    }

    async function inspect(selection) {
        const provider = selection?.provider;
        const model = selection?.model;
        if (!provider || !model) return { revision: '', test: 'untested' };
        try {
            const route = routeOf(provider);
            const auth = candidate?.(provider);
            const ref = auth?.reference ?? route?.reference;
            const info = ref ? await ctx.get?.('credentials')?.describe?.(ref) : undefined;
            // Environment-only credentials have no durable provider revision.
            // Never reuse a previous process's result for such a credential.
            const transient = info?.configured && info.source !== 'file' ? session : '';
            const key = digest([provider, model]);
            const revision = digest([key, route, auth?.endpoint, ref, info?.configured,
                info?.source, transient, state.generation, storeVersion(home)]);
            const previous = state.results.find(row => row.key === key && row.revision === revision);
            return { revision, test: previous?.test ?? 'untested' };
        } catch {
            return { revision: '', test: 'untested' };
        }
    }

    async function begin(selection) {
        const { revision } = await inspect(selection);
        return async passed => {
            // A changed route or key during an in-flight request must not
            // validate the replacement, even if the previous request succeeded.
            if (!revision || revision !== (await inspect(selection)).revision) return;
            const key = digest([selection.provider, selection.model]);
            const result = { key, revision, test: passed ? 'passed' : 'failed' };
            state.results = [result, ...state.results.filter(r => r.key !== key)].slice(0, 16);
            save();
        };
    }
    return { inspect, begin };
}
