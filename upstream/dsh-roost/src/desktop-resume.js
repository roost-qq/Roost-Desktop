import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from './atomic.js';

// A one-use receipt of an orderly shutdown. A stale online flag must not
// reclaim a bot from a phone after a crash, a manual stop or an account change.
export function createDesktopResume({ dataDir, setup, botOf, paired, log = () => {} }) {
  const file = join(dataDir, 'desktop', 'qq-resume.json');
  const fingerprint = id => createHash('sha256').update(String(id)).digest('hex');
  const save = account => {
    try {
      writeJsonAtomic(file, { version: 1, account }, { mode: 0o600 });
      return true;
    } catch {
      log('无法记录 QQ 在线状态，下次启动请在工作台检查连接。');
      return false;
    }
  };
  function consume(legacyAutoStart = false) {
    let previous;
    try {
      previous = JSON.parse(readFileSync(file, 'utf8'));
      if (previous?.version !== 1 || typeof previous.account !== 'string') return false;
    } catch (e) {
      if (e.code !== 'ENOENT') return false;
      // Respect an explicitly enabled older setting only before the first
      // shutdown receipt. No proof of a prior login means no new login.
      if (!legacyAutoStart) return false;
      previous = null;
    }
    const id = botOf();
    if (previous && !previous.account) return false;
    if (!save('') || !id || !paired()) return false;
    return previous === null ? legacyAutoStart === true
      : previous.version === 1 && previous.account === fingerprint(id);
  }
  async function remember() {
    const generation = setup.desktopChildGeneration();
    const id = botOf();
    let account = '';
    if (generation != null && id && paired()) {
      let timer;
      try {
        const response = await Promise.race([
          setup.api('/api/bots', { signal: AbortSignal.timeout(1000) }),
          new Promise(resolve => { timer = setTimeout(resolve, 1000); }),
        ]);
        const enabled = response?.bots?.filter(b => b.enabled !== false);
        const bot = enabled?.length === 1 ? enabled[0] : null;
        if (bot?.online === true && !bot.takenOver && !bot.retrying && !bot.quotaWaiting
          && (!bot.state || bot.state === 'online') && String(bot.appId) === id
          && generation === setup.desktopChildGeneration() && id === botOf() && paired()) {
          account = fingerprint(id);
        }
      } catch { /* Unknown ownership must never trigger an automatic login. */ }
      finally { clearTimeout(timer); }
    }
    save(account);
  }
  return { consume, remember };
}
