/**
 * Loopback-only interop fixture for the Android JVM suite. Start with --memory-link-stdio
 * and read the one-time invitation from the child process' private pipe, never print it in CI.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createLinkedMemory } from '../../src/memory-link-data.js';
import { createMemoryLink } from '../../src/memory-link.js';
import { createSettingsBridge } from '../../src/linked-settings.js';
import { createPersonaBridge } from '../../src/linked-persona.js';
import { createPersonas } from '../../src/personas.js';
import { createMemory } from '../../src/memory.js';
import { createPayloadBuilder } from '../../src/roost-payload.js';
import { chatOf } from '../../src/inbound.js';

export async function testPeer() {
  const dir = mkdtempSync(join(tmpdir(), 'roost-interop-'));
  process.env.DSH_ROOST_DATA = dir;
  const memory = createMemory();
  const people = [
    { chatId: 'open_a', senderId: 'open_a', kind: 'c2c' },
    { chatId: 'room_a', senderId: 'open_a', kind: 'group' },
  ];
  memory.add('', '桌面通用事实 🍵', 'global');
  memory.add('open_a', '桌面私聊事实', 'chat');
  memory.add('room_a', '群共享事实', 'chat');
  const personas = createPersonas({ dataDir: dir, log() {} });
  let id = 'test-pc';
  personas.save(id, '---\nlabel: 测试小茶\nselfName: 茶\ntools: [admin]\n---\n桌面设定 🍵\n## 说话示例\n今天喝茶吗？');
  const persona = createPersonaBridge({ personas, current: () => ({ id }), activate(next) { id = next; } });
  let preferences = { group: { replyPrivate: true, responseDefault: 'off' } };
  const settings = createSettingsBridge({ botOf: () => '123456789', profileOf: () => id,
    config: () => preferences, patch: value => { preferences = { ...preferences, ...value }; },
    sessions: () => people, personas });
  const desktop = createMemoryLink({
    settings,
    dataDir: dir, botOf: () => '123456789', profileOf: () => id, scopeOf: () => 'scope', persona,
    memory: createLinkedMemory({ memory, sessions: () => people }),
    adapters: () => [{ name: 'test', ip: '127.0.0.1', mask: '255.0.0.0' }],
    local: (_, remote) => remote === '127.0.0.1',
  });
  const payload = await createPayloadBuilder({})({
    eventId: 'evt-desktop', msgId: 'desktop-id', chat: people[0], sender: { openid: 'open_a' }, content: '电脑上的上一句',
  });
  const chat = chatOf(payload);
  const original = (await desktop.panel('start', '127.0.0.1')).invitation;
  const invitation = original.replace('127.0.0.1', '10.0.2.2');
  async function command(action) {
    switch (action) {
      case 'desktop':
        desktop.record(chat, payload, '电脑上的回复', Date.now() - 10);
        break;
      case 'edit':
        memory.add('', '电脑新增事实', 'global');
        break;
      case 'persona-edit':
        personas.save(id, '---\nlabel: 电脑修改\n---\n电脑第二份设定');
        desktop.personaChanged();
        break;
      case 'persona-on': case 'persona-off':
      case 'sync': case 'pause': case 'resume': case 'unpair':
        await desktop.panel(action);
        break;
      case 'send-rules': case 'receive-rules':
        await desktop.panel('settings-offer', '', { kind: 'rules', direction: action === 'send-rules' ? 'pc' : 'phone' });
        break;
      case 'apply-rules':
        await desktop.panel('settings-apply', '', { id: settings.status().id });
        break;
      case 'clear': desktop.clear(chat.chatId); break;
      case 'status': break;
      default: throw new Error('Unknown test action');
    }
    const s = await desktop.panel();
    return { paired: s.paired, received: s.received, pending: s.pending, enabled: s.enabled,
      persona: persona.read().card.text, tools: personas.read(id).tools, active: s.personaActive, conflict: s.personaConflict,
      privateEnabled: preferences.group.replyPrivate, groupDefault: preferences.group.responseDefault,
      hasPhoneTurn: desktop.context(chat, payload).includes('手机上的回复'),
      facts: memory.listFull('').global.filter(f => !f.archivedAt).map(f => f.text),
      archived: memory.listFull('').global.filter(f => f.archivedAt).map(f => f.text) };
  }
  function close() {
    desktop.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return { invitation, command, close };
}

if (process.argv[2] === '--memory-link-stdio') {
  const peer = await testPeer();
  const input = createInterface({ input: process.stdin, terminal: false });
  try {
    process.stdout.write(peer.invitation + '\n');
    for await (const line of input) {
      if (line === 'quit') break;
      process.stdout.write(JSON.stringify(await peer.command(line)) + '\n');
    }
  } finally { input.close(); peer.close(); }
}
