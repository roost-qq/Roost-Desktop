import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { updatePlugins } from '../src/plugin/market.js';
import { hashDir } from '../src/hashdir.js';

async function withManagedMode(run) {
  const previous = process.env.ROOST_DESKTOP_MANAGED;
  process.env.ROOST_DESKTOP_MANAGED = '1';
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.ROOST_DESKTOP_MANAGED;
    else process.env.ROOST_DESKTOP_MANAGED = previous;
  }
}

async function makeTemp(tag) {
  return fs.mkdtemp(path.join(os.tmpdir(), `roost-desktop-managed-${tag}-`));
}

async function write(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
}

test('managed core mode does not block extension package updates', async () => {
  await withManagedMode(async () => {
    const root = await makeTemp('extensions');
    try {
      const pluginsDir = path.join(root, 'plugins');
      const staging = path.join(root, 'staging');
      await write(path.join(pluginsDir, 'demo', 'index.js'), '// extension v1\n');
      await write(path.join(pluginsDir, 'demo', 'data', 'state.json'), '{"kept":true}\n');
      await write(path.join(staging, 'plugins', 'demo', 'index.js'), '// extension v2\n');

      const result = await updatePlugins({
        tmp: staging,
        index: {
          plugins: [
            { id: 'demo', path: 'plugins/demo', version: '2.0.0', sha256: await hashDir(path.join(staging, 'plugins', 'demo')) },
          ],
        },
        pluginsDir,
        localVersions: { demo: '1.0.0' },
      });

      assert.deepEqual(result.failed, []);
      assert.equal(result.updated.length, 1);
      assert.equal(
        await fs.readFile(path.join(pluginsDir, 'demo', 'index.js'), 'utf8'),
        '// extension v2\n',
      );
      assert.equal(
        await fs.readFile(
          path.join(pluginsDir, 'demo', 'data', 'state.json'),
          'utf8',
        ),
        '{"kept":true}\n',
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
