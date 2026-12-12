import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from './atomic.js';

function validateId(id) {
  // Keep existing Unicode names and internal spaces. The ID is also a Windows directory name.
  if (typeof id !== 'string' || !id || id.length > 250 || id !== id.trim() ||
      /[<>:"/\\|?*\u0000-\u001f]/u.test(id) || id.startsWith('.') || id.endsWith('.') ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?:\s*\.|$)/iu.test(id)) {
    throw new Error('机器人 ID 不能用作配置文件名');
  }
}

function checkedDirectory(parent, name) {
  const directory = join(parent, name);
  try { mkdirSync(directory); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if (!lstatSync(directory).isDirectory() || realpathSync.native(directory) !== directory) {
    throw new Error('机器人配置目录必须位于所选实例内');
  }
  return directory;
}

function readSettings(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return {};
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== file) {
    throw new Error('配置目标不是独立的普通文件');
  }
  const value = JSON.parse(readFileSync(file, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('已有配置格式有误');
  return value;
}

export async function saveSetupBot(root, id, appId, appSecret, pickPort) {
  validateId(id);
  const credentials = { appId: String(appId ?? '').trim(), appSecret: String(appSecret ?? '').trim() };
  if (!credentials.appId || !credentials.appSecret) throw new Error('AppID 和 AppSecret 都要填');
  mkdirSync(root, { recursive: true });
  const home = realpathSync.native(root);
  const config = checkedDirectory(home, 'config');
  const globalFile = join(config, 'bot.json');
  const availablePort = readSettings(globalFile).webui?.port || await pickPort();

  // Port selection yields. Resolve and re-read both files before changing either of them.
  checkedDirectory(home, 'config');
  const bots = checkedDirectory(config, 'bots');
  const filename = id + '.json';
  const file = join(bots, filename);
  if (lstatSync(file, { throwIfNoEntry: false }) && !readdirSync(bots).includes(filename)) {
    throw new Error('机器人 ID 与已有文件名不一致');
  }
  const bot = readSettings(file);
  if (bot.id !== undefined && bot.id !== id) throw new Error('机器人 ID 与已有配置不一致');
  const global = readSettings(globalFile);
  if (global.webui != null && (typeof global.webui !== 'object' || Array.isArray(global.webui))) {
    throw new Error('已有面板配置格式有误');
  }
  if (!global.webui?.port || global.webui.openBrowser === undefined) {
    global.webui = { openBrowser: false, ...global.webui, port: global.webui?.port || availablePort };
    writeJsonAtomic(globalFile, global, { mode: 0o600, mkdir: false });
  }
  writeJsonAtomic(file, { ...bot, id, name: bot.name ?? id, ...credentials, enabled: true }, { mode: 0o600, mkdir: false });
  return file;
}
