import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as permissions from '../src/permissions.js';
import { defaultStore, resolvePolicy } from '../src/capabilities.js';
import { forcedDenyTools } from '../src/features.js';
import { RAW_SUBAGENT_DENY } from '../src/subagent-bridge.js';
import { planForcedMainDeny } from '../src/delegation-tool.js';
import { TASK_TOOL_NAME } from '../src/delegation-model.js';

const host = readFileSync(new URL('../src/host.js', import.meta.url), 'utf8');
const source = host.slice(host.indexOf('function planByCapabilities('), host.indexOf('async function tightenForSteer('));
const mcp = 'mcp__demo__lookup';
const pool = ['qq_send', 'qq_close', 'read', 'write', mcp, TASK_TOOL_NAME, ...RAW_SUBAGENT_DENY];

// 运行 host 里的真实收权逻辑，只替换宿主和持久化边界。
function run(options = {}, { store, names = pool, failRestrict, failPolicy } = {}) {
  const deps = {
    ...permissions, RAW_SUBAGENT_DENY, TASK_TOOL_NAME, planForcedMainDeny, forcedDenyTools,
    resolvePolicy: failPolicy ? () => { throw Error('policy unavailable'); } : resolvePolicy,
    cfg: {}, capStore: { enabled: () => !!store, get: () => store ?? defaultStore(), observe() {} },
    SUBSCRIPTION_TOOLS: [], BG_TOOLS: [], log: { info() {}, warn() {} },
    qqToolRegistry: { setDenied() {}, wrapRestore: (_agent, off) => off },
    loaderPreknown: () => ['qq_deferred'],
  };
  const restrict = new Function(...Object.keys(deps), source + '\nreturn restrictTurnTools;')(...Object.values(deps));
  let reads = 0;
  const agent = { ctx: { tools: {
    getAll(scope) {
      assert.equal(scope, agent);
      reads++;
      if (!names) throw Error('missing');
      return names.map(name => ({ name }));
    },
    restrict({ deny }) {
      if (failRestrict) throw Error('restrict failed');
      return () => {};
    },
  } } };
  const cut = restrict(agent, { mode: 'all', bucket: 'owner', ...options });
  assert.equal(reads, 1);
  return cut;
}

for (const store of [undefined, defaultStore()]) {
  const mode = store ? '能力策略' : '旧档位';
  test(mode + '仅主会话按授权直接使用 MCP，强制委派和受限轮继续收走', () => {
    const owner = run({}, { store });
    assert.equal(owner.ok, true);
    assert.ok(!owner.names.includes(mcp));
    for (const name of RAW_SUBAGENT_DENY) assert.ok(owner.names.includes(name));
    for (const options of [
      { mode: 'chat', bucket: 'member' }, { personaTools: [] }, { forceMain: true },
      { forceMain: true, keepReadOnly: true }, { noTools: true }, { reviewOnly: true }, { denyAll: true },
    ]) {
      const cut = run(options, { store });
      assert.equal(cut.ok, true, cut.reason);
      assert.ok(cut.names.includes(mcp), JSON.stringify(options));
    }
  });
  test(mode + '工具读取失败、空清单和收权异常均不放行', () => {
    for (const params of [{ names: [] }, { names: null }, { failRestrict: true }]) {
      const cut = run({}, { store, ...params });
      assert.equal(cut.ok, false);
      assert.equal(cut.fatal, true);
      assert.ok(!cut.nothing);
    }
  });
}

test('能力策略禁止 MCP 或允许列表失配都不会退回主人全权', () => {
  const store = defaultStore();
  store.forceDeny = ['mcp__demo__*'];
  assert.ok(run({}, { store }).names.includes(mcp));
  store.forceDeny = [];
  store.defaults.owner.allow = ['missing_tool'];
  assert.ok(run({}, { store, names: [mcp] }).names.includes(mcp));
  assert.equal(run({}, { store, failPolicy: true }).fatal, true);
});
