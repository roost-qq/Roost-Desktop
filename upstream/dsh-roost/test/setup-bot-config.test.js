import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { saveSetupBot } from '../src/setup-bot-config.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'roost-setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'config', 'bots'), { recursive: true });
  return root;
}

test('saving credentials preserves legacy settings and display names', async (t) => {
  const root = fixture(t);
  const id = '旧 Bot_2';
  const file = join(root, 'config', 'bots', id + '.json');
  const globalFile = join(root, 'config', 'bot.json');
  const webui = { port: 8456, openBrowser: false, loginPassword: 'fixture' };
  writeFileSync(globalFile, JSON.stringify({ webui }));
  const before = readFileSync(globalFile);
  const bot = { name: '客服', owners: ['test-owner'], plugins: { mode: 'all' } };
  writeFileSync(file, JSON.stringify(bot));
  await saveSetupBot(root, id, '12345', 'new-secret', () => assert.fail('existing port'));
  assert.deepEqual(JSON.parse(readFileSync(file)), { ...bot, id, appId: '12345', appSecret: 'new-secret', enabled: true });
  assert.deepEqual(readFileSync(globalFile), before);
});

test('rejected ID or ambiguous existing config leaves stored files intact', async (t) => {
  const root = fixture(t);
  const bots = join(root, 'config', 'bots');
  const file = join(bots, 'main.json');
  const globalFile = join(root, 'config', 'bot.json');
  writeFileSync(globalFile, '{}');
  writeFileSync(file, '{"id":"other"}');
  for (const id of [null, '', 'CON', 'has:colon', 'name.', 'main']) {
    await assert.rejects(saveSetupBot(root, id, '1', 'test', () => 8080), /机器人 ID/);
  }
  assert.deepEqual(readdirSync(bots), ['main.json']);
  assert.equal(readFileSync(file, 'utf8'), '{"id":"other"}');
  assert.equal(readFileSync(globalFile, 'utf8'), '{}');
});
