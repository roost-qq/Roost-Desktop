import { compareVersion } from '../semver.js';
import { isExtensionEntry } from '../plugin/market.js';
// The framework comparator accepts version prefixes, and treats invalid input
// as equal. A notification must distinguish that case from a confirmed match.
function releaseVersion(input) {
    if (typeof input !== 'string' || input.length > 128)
        return '';
    const value = input.trim().replace(/^v/i, '');
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
    if (!match || /^0\.0\.0(?:[+-]|$)/.test(value))
        return '';
    const parts = [...match.slice(1, 4), ...(match[4]?.split('.') ?? [])];
    if (parts.some(p => /^\d+$/.test(p) && (/^0\d/.test(p) || !Number.isSafeInteger(Number(p)))))
        return '';
    if (/(?:^|[-+.])(?:dev|local|custom|snapshot|unreleased|dirty)(?:[-+.]|$)/i.test(value))
        return '';
    return value;
}
function installedPlugins(list) {
    const installed = new Map();
    for (const item of list) {
        if (isExtensionEntry(item) || !item || typeof item.id !== 'string' || !item.id)
            continue;
        const previous = installed.get(item.id);
        const version = releaseVersion(item.version);
        // Several bots may share the same plugin. An unloaded copy without
        // metadata should not mask a loaded one. Conflicting versions are unknown.
        if (previous && version && previous !== version)
            installed.set(item.id, '?');
        else if (!previous)
            installed.set(item.id, version);
    }
    return installed;
}
/** Inspect the loader's inventory only. Reading a disabled plugin by importing
 * its entry point would execute user code during a background check. */
export function pluginUpdateSummary(list, index) {
    const local = installedPlugins(list);
    const available = !index?.stale && Array.isArray(index?.plugins);
    const versions = new Map();
    if (available) {
        for (const item of index.plugins) {
            if (!item || isExtensionEntry(item) || !local.has(item.id))
                continue;
            // An ambiguous market ID cannot identify a unique installation target.
            versions.set(item.id, versions.has(item.id) ? '' : releaseVersion(item.version));
        }
    }
    const updates = [];
    let compared = 0;
    for (const [id, current] of local) {
        const latest = versions.get(id);
        if (!latest || !current || current === '?' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(id))
            continue;
        compared++;
        if (compareVersion(current, latest) < 0) {
            const label = list.find(entry => entry?.id === id)?.name;
            const name = typeof label === 'string' && /^[\p{L}\p{N} ._·()（）-]{1,80}$/u.test(label) ? label : id;
            updates.push({ id, name, current, latest });
        }
    }
    const unknown = local.size - compared;
    const state = !local.size ? 'empty' : !compared ? 'unavailable' : updates.length ? 'update'
        : unknown ? 'partial' : 'current';
    return { state, installed: local.size, compared, unknown, updates };
}
// At most one lookup per source. After a slow lookup the UI gets a bounded
// "unavailable" result; the existing network request may fill the next read.
function versionCache(read, now, timeoutMs) {
    let cache = null;
    return async (key, force) => {
        if (!cache || key !== cache.key || (!cache.pending && (force || now() >= cache.expires))) {
            const entry = { key, pending: true, expires: 0, result: null };
            entry.result = Promise.resolve().then(() => read(force)).catch(() => null).then(value => {
                const checkedAt = now();
                entry.pending = false;
                entry.expires = checkedAt + (value ? 60 * 60_000 : 60_000);
                return { value, checkedAt };
            });
            cache = entry;
        }
        let timer;
        try {
            return await Promise.race([
                cache.result,
                new Promise(resolve => {
                    timer = setTimeout(() => resolve({ value: null, checkedAt: now() }), timeoutMs);
                }),
            ]);
        }
        finally {
            clearTimeout(timer);
        }
    };
}
export function createDesktopUpdateReader({ currentVersion, readRelease, fetchIndex, listPlugins, config, now = Date.now, timeoutMs = 9_000, }) {
    const framework = versionCache(async () => releaseVersion(await readRelease()), now, timeoutMs);
    const market = versionCache(async (force) => {
        const index = await fetchIndex(config.plugins?.marketUrl || undefined, force ? { maxAge: 0 } : {});
        if (index?.stale || !Array.isArray(index?.plugins) || !index.plugins.length)
            return null;
        return index;
    }, now, timeoutMs);
    return async ({ force = false } = {}) => {
        const current = releaseVersion(currentVersion());
        const enabled = config.update?.autoCheck !== false || force;
        let inventory = null;
        try {
            inventory = listPlugins();
        }
        catch { /* Keep the framework result available even when the inventory is unavailable. */ }
        const [release, index] = await Promise.all([
            current && enabled ? framework(config.update?.channel || 'stable', force) : null,
            inventory?.length ? market(config.plugins?.marketUrl || '', force) : null,
        ]);
        const latest = release?.value || '';
        const comparison = current && latest ? compareVersion(current, latest) : null;
        const state = comparison === null ? 'unavailable' : comparison < 0 ? 'update' : comparison > 0 ? 'ahead' : 'current';
        return {
            framework: { state, current, latest, checkedAt: release?.checkedAt || 0, disabled: !enabled },
            plugins: inventory
                ? { ...pluginUpdateSummary(inventory, index?.value), checkedAt: index?.checkedAt || now() }
                : { state: 'unavailable', installed: 0, compared: 0, unknown: 0, updates: [], checkedAt: 0 },
        };
    };
}
